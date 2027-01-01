# MySQL

Objection 3.1.5 treated a lot of features as postgres-only. On MySQL 8.0.17 or newer (tested on 8.0, 8.4, 9.7 and 26.10 with `mysql2`), the fork supports them too. MySQL 5.7 and older, which reached their end of life, aren't supported.

## JSON field expressions

[Field expressions](../api/types/#type-fieldexpression) (`'column:path'`) now work on MySQL `json` columns: in selects, wheres, joins and orderBys, and as keys in `patch()`, `update()` and `onConflict().merge()`.

```js
// `metadata` is a json column like { "budget": 40000000, "genres": ["drama", "thriller"] }.
await Movie.query()
  // castText() returns the string without its JSON quotes.
  .select(ref('metadata:genres[0]').castText().as('mainGenre'))
  // castInt() makes the comparison numeric.
  .where(ref('metadata:budget').castInt(), 40000000);

// Only changes the boxOffice key. The rest of the metadata is kept.
await Movie.query()
  .patch({ 'metadata:boxOffice': 95000000 })
  .where(ref('metadata:budget').castInt(), 40000000);
```

```sql
select JSON_UNQUOTE(JSON_EXTRACT(`metadata`, '$.genres[0]')) as `mainGenre`
from `movies`
where CAST(JSON_UNQUOTE(JSON_EXTRACT(`metadata`, '$.budget')) AS SIGNED) = 40000000

update `movies`
set `metadata` = JSON_SET(COALESCE(`metadata`, JSON_OBJECT()), '$.boxOffice', CAST('95000000' AS JSON))
where CAST(JSON_UNQUOTE(JSON_EXTRACT(`metadata`, '$.budget')) AS SIGNED) = 40000000
```

The values are bindings, shown inline here. A path of plain keys and indexes, like `'$.budget'` or `'$.genres[0]'`, is written into the SQL, so that an index on it matches (see [Indexes on JSON fields](#indexes-on-json-fields)). A path with a key that isn't a plain identifier of ASCII letters, digits and `_`, like `metadata:['release date']`, is quoted, `'$."release date"'`, and sent as a binding. So is every path that `patch()` and `update()` write.

A movie search on the `json` column `metadata`, whose objects can hold more than the budget and the genres, like `{ "budget": 40000000, "genres": ["drama", "thriller"], "language": "en", "streaming": true, "rating": { "imdb": 7.9 } }`:

```js
const movies = await Movie.query()
  .select(
    'id',
    'title',
    ref('metadata:language').castText().as('language'),
    ref('metadata:rating.imdb').castDecimal().as('imdbRating'),
  )
  .where(ref('metadata:language').castText(), 'en')
  // JSON true and the string 'true' both count as true.
  .where(ref('metadata:streaming').castBool(), true)
  // The genres array contains 'drama'.
  .whereJsonSupersetOf('metadata:genres', ['drama'])
  // The object has a sequelOf or a remakeOf key.
  .whereJsonHasAny('metadata', ['sequelOf', 'remakeOf'])
  // Sort as numbers, not as JSON text.
  .orderBy(ref('metadata:rating.imdb').castDecimal(), 'desc');
```

```sql
select `id`, `title`,
  JSON_UNQUOTE(JSON_EXTRACT(`metadata`, '$.language')) as `language`,
  CAST(JSON_UNQUOTE(JSON_EXTRACT(`metadata`, '$.rating.imdb')) AS DECIMAL(65,30)) as `imdbRating`
from `movies`
where JSON_UNQUOTE(JSON_EXTRACT(`metadata`, '$.language')) = 'en'
  and (JSON_UNQUOTE(JSON_EXTRACT(`metadata`, '$.streaming')) IN ('true', '1')) = true
  and JSON_CONTAINS(JSON_EXTRACT(`metadata`, '$.genres'), CAST('["drama"]' AS JSON))
  and (CASE JSON_TYPE(`metadata`)
    WHEN 'OBJECT' THEN JSON_CONTAINS_PATH(`metadata`, 'one', '$.sequelOf', '$.remakeOf')
    ELSE COALESCE(
      CAST('"sequelOf"' AS JSON) MEMBER OF(`metadata`) OR CAST('"remakeOf"' AS JSON) MEMBER OF(`metadata`),
      FALSE
    ) END)
order by CAST(JSON_UNQUOTE(JSON_EXTRACT(`metadata`, '$.rating.imdb')) AS DECIMAL(65,30)) desc
```

One patch can set several fields. Each one becomes a `JSON_SET()` around the previous one, so they are all written in one `UPDATE`:

```js
await Movie.query()
  .patch({
    'metadata:streaming': false,
    'metadata:rating.imdb': 7.9,
  })
  .findById(1);
```

```sql
update `movies`
set `metadata` = JSON_SET(
  JSON_SET(COALESCE(`metadata`, JSON_OBJECT()), '$.streaming', CAST('false' AS JSON)),
  '$.rating.imdb', CAST('7.9' AS JSON))
where `movies`.`id` = 1
```

| Expression          | postgres                                | MySQL                                              |
| ------------------- | --------------------------------------- | -------------------------------------------------- |
| `ref('payload:a')`  | `"payload"#>'{a}'`                      | `JSON_EXTRACT(payload, '$.a')`                   |
| `.castText()`       | `CAST("payload"#>>'{a}' AS text)`       | `JSON_UNQUOTE(JSON_EXTRACT(payload, '$.a'))`     |
| `.castInt()`        | `CAST("payload"#>>'{a}' AS integer)`    | `CAST(JSON_UNQUOTE(JSON_EXTRACT(…)) AS SIGNED)`    |
| `.castBool()`       | `CAST("payload"#>>'{a}' AS boolean)`    | `(JSON_UNQUOTE(JSON_EXTRACT(…)) IN ('true', '1'))` |
| patch `'payload:a'` | `jsonb_set(COALESCE(payload, '{}'), …)` | `JSON_SET(COALESCE(payload, JSON_OBJECT()), …)`    |

`castText()` of a JSON field only unquotes the value, so it keeps the same case-sensitive collation as MySQL's `->>` operator.

A JSON `null`, like `{ "budget": null }`, isn't `NULL` in a cast on MySQL and MariaDB, as it is on PostgreSQL and SQLite: their `->>` makes it the text `null`. So `castText()` gives `'null'`, the number casts give `0` and `castBool()` gives `false`, and `where(ref('metadata:budget').castInt(), 0)` finds that row too. A missing key is `NULL` on every database. objection leaves the SQL as it is, since an index on the field only matches that expression. Leave those rows out with [whereJsonPath()](../api/query-builder/find-methods.md#wherejsonpath), or make the value `NULL` with `JSON_TYPE()`:

```js
// The movies with a budget below a million, without the ones whose budget is a JSON null.
await Movie.query()
  .where(ref('metadata:budget').castInt(), '<', 1000000)
  .whereJsonPath('metadata', '$.budget', 'is not', null);

// The budget as a number, and NULL for a JSON null, also as a value of patch().
const budget = fn
  .case()
  .when(fn.jsonType(ref('metadata:budget')).ne('NULL'), ref('metadata:budget').castInt());
```


### Indexes on JSON fields

A functional index on a JSON field, and a multi-valued index on a JSON array, are used by the queries that name the same field. MySQL matches an index on an expression only to the same expression with the same path, so write the path in the index as objection writes it, with plain keys: `'$.year'`, not `'$."year"'`. `->>` is the same as `JSON_UNQUOTE(JSON_EXTRACT(...))`.

```sql
create index movies_year on movies ((cast(metadata->>'$.year' as signed)));
create index movies_tag_ids on movies ((cast(metadata->'$.tagIds' as unsigned array)));
```

```js
// Uses movies_year: the cast is the cast of the index.
await Movie.query().where(ref('metadata:year').castInt(), 1979);

// Uses movies_tag_ids.
await Movie.query().whereJsonSupersetOf('metadata:tagIds', [5]);
```

It works with [usePreparedStatements](../api/model/static-properties.md#static-usepreparedstatements) too, since the path isn't a parameter. On 50,000 rows with MySQL 8.4, the two queries above took 1.0 ms and 0.97 ms with the index, against 19.9 ms and 33.3 ms for a full scan, which is what objection 5.13 and older sent: they bound the path, so no index could match it. MariaDB has no index on an expression: index a generated column there, and query the column.

## Casts use MySQL types

The casts of `ref()` and `val()` now use types MySQL accepts. For example, `CAST(x AS integer)` is a syntax error on MySQL.

| Cast                        | MySQL type       |
| --------------------------- | ---------------- |
| `castInt()`, `castBigInt()` | `SIGNED`         |
| `castText()`                | `CHAR`           |
| `castDecimal()`             | `DECIMAL(65,30)` |
| `castReal()`                | `DOUBLE`         |
| `castJson()`                | `JSON`           |

## `val()` of objects and arrays

On MySQL, `val()` of an object or an array is cast to `JSON`. Without the cast, MySQL compares a JSON column with a string as two strings.

```js
// People whose awards are exactly ["Best Director"].
await Person.query().where('awards', val(['Best Director']));
// select `people`.* from `people` where `awards` = CAST('["Best Director"]' AS JSON)
```

## The `whereJson*` methods

`whereJsonSupersetOf()`, `whereJsonSubsetOf()`, `whereJsonIsArray()`, `whereJsonIsObject()`, `whereJsonHasAny()`, `whereJsonHasAll()` and their `or`/`not` variants work on MySQL. They compile to `JSON_CONTAINS()`, `JSON_TYPE()`, `JSON_CONTAINS_PATH()` and `MEMBER OF()`, and they find the same rows as on postgres, except below the top level and with `[0]`:

- At the top level, an object only contains an object, as on postgres: `whereJsonSupersetOf('arrayColumn', { a: 1 })` doesn't find `[{ "a": 1 }]`. To enforce this, MySQL gets an extra `JSON_TYPE()` check. Below the top level, MySQL's own rules apply, which also find objects inside arrays.
- `whereJsonHasAny()` and `whereJsonHasAll()` match object keys, the string items of an array, or a string. To match array items of other types, use `whereJsonSupersetOf('numbers', [1, 2])`.
- Since 5.24.0, they take a `ref()` too, like `whereJsonSupersetOf(Movie.ref('metadata:genres'), ['drama'])`, which uses the alias of the table. A field expression in a string needs the alias in it.
- In a JSON path, a value that isn't an array is its own item 0. So a field expression that ends with `[0]`, like `'metadata:genres[0]'`, also reads `"drama"` from `{ "genres": "drama" }`, where postgres finds nothing.

## `whereJsonOverlaps()` and `whereJsonNotOverlaps()`

These are new and MySQL-only. They use `JSON_OVERLAPS()`, which can use multi-valued indexes. Two values overlap when two arrays share an item, two objects share a key and value, or an array contains a scalar.

```js
// Movies that are dramas or thrillers (or both).
const movies = await Movie.query().whereJsonOverlaps('metadata:genres', [
  'drama',
  'thriller',
]);
// select `movies`.* from `movies`
// where JSON_OVERLAPS(JSON_EXTRACT(`metadata`, '$.genres'), CAST('["drama","thriller"]' AS JSON))

// A NULL or missing field doesn't overlap anything, so rows without the field are found.
const others = await Movie.query().whereJsonNotOverlaps(
  'metadata:genres',
  ['drama', 'thriller'],
);
// select `movies`.* from `movies`
// where NOT COALESCE(JSON_OVERLAPS(JSON_EXTRACT(`metadata`, '$.genres'), CAST('["drama","thriller"]' AS JSON)), FALSE)
```

On postgres, they throw `whereJsonOverlaps is only supported on mysql.`

`orWhereJsonOverlaps()` and `orWhereJsonNotOverlaps()` are also available. The second argument can be a value or another field expression.

## A limit in an `in` subquery

MySQL and MariaDB have no `limit` in the subquery of an `in`: they fail with "This version of MySQL doesn't yet support 'LIMIT & IN/ALL/ANY/SOME subquery'". Since 5.19.6, objection writes such a subquery as a derived table, where they have one:

```js
// The movies of the three youngest directors.
await Person.relatedQuery('directed').for(Person.query().orderBy('birthDate', 'desc').limit(3));
```

```sql
select `movies`.* from `movies` where `movies`.`directorId` in (
  select * from (
    select `people`.`id` from `people` order by `birthDate` desc limit 3
  ) as `objection_limited_ids`
)
```

This works for `whereIn()`, `whereInComposite()`, `havingIn()` and the like, for `ref('id').in()` and `notIn()`, and for the owners of [relatedQuery()](/api/model/static-methods.html#static-relatedquery), also in writes. A knex query builder or a callback as the subquery is compiled as knex does. On MariaDB, a derived table can't read the columns of the outer query, so there a subquery with a limit can't either.

## Writes that read their own table

MySQL rejects a subquery of the table that an `update` or a `delete` changes ("You can't specify target table 'people' for update in FROM clause"), unless it's in a derived table. If that one uses the columns of the changed row, MySQL reads it again for each row, when it has changed the rows before it already. A delete of the people without children then deletes a parent too, once their only child is gone.

Since 5.19.6, objection picks the rows before the write:

```js
await Person.query().delete().whereNotExists(Person.relatedQuery('children'));
```

```sql
delete from `people` where `people`.`id` in (
  select * from (
    select `people`.`id` from `people` where not exists (
      select `children`.* from `people` as `children` where `children`.`parentId` = `people`.`id`
    ) for update of `people`
  ) as `mysql_subquery_fix`
)
```

An update whose values read the table joins the picked rows, which have the values too:

```js
await Person.query().patch({ score: Person.relatedQuery('children').max('score') });
```

```sql
update `people` inner join (
  select `people`.`id` as `id0`, (
    select max(`score`) from `people` as `children` where `children`.`parentId` = `people`.`id`
  ) as `value0`
  from `people` limit 9007199254740991 for update of `people`
) as `objection_picked_rows` on `objection_picked_rows`.`id0` = `people`.`id`
set `people`.`score` = `objection_picked_rows`.`value0`
```

- The model needs an [idColumn](/api/model/static-properties.md#static-idcolumn). Without one, the write is as before: only use subqueries that don't read the columns of the changed row.
- The values of [patchMany()](/api/query-builder/mutate-methods.md#patchmany) are read before the write since 5.19.7. A long list is written in batches of 500 rows, each with a statement of its own, and a value reads the rows that the batches before its own have written.
- objection looks for query builders, also in the bindings of `raw()`. It doesn't read the SQL of a `raw()`: write the subquery as a query builder there, like `raw('coalesce(?, 0)', [Person.relatedQuery('children').max('score')])`.
- MariaDB takes these subqueries as they are, and reads the rows before it changes them, except, from 11.4 on, for the values of an update with an `orderBy()` and a `limit()`. An update with one of these joins the picked rows there too.
- SQLite reads the rows of the conditions first too, but not those of the values, like `max('score')` of related rows or the `ref('mentor.score')` of a joined row. An update with such a value is an `update ... from` there, which needs SQLite 3.33 or newer.

MySQL rejects such a subquery in the values of an `insert` too, unless it's in a derived table, which objection writes for one row since 5.19.7:

```js
await Person.query().insert({ name: 'Ada Reyes', score: Person.query().max('score') });
```

```sql
insert into `people` (`name`, `score`) values ('Ada Reyes', (
  select * from (select max(`score`) from `people`) as `mysql_subquery_fix`
))
```

With several rows, MySQL's error stays: it would read the values of each row after inserting the rows before it, and the other databases read them all first. Fetch the value before, or insert the rows one at a time in a transaction.

In the values of a [merge()](/api/query-builder/mutate-methods.md#merge), MySQL only takes a subquery of the table that uses the columns of the existing row. Insert the value of another one, and merge that:

```js
await Person.query()
  .insert({ id: 1, name: 'Ada Reyes', score: Person.query().max('score') })
  .onConflict('id')
  .merge({ score: fn.excluded('score') });
```

An upsert of several rows writes them one after the other. On MySQL, MariaDB and SQLite, a `merge()` value that reads the table sees the rows that the upsert has already written. Postgres reads the table as it was before the upsert.

## Updates set the columns in your order

MySQL and MariaDB set the columns of an `update` from left to right, and a value that reads a column gets its new value when that column has been set already. The other databases read the row as it was before the update. So write the value that reads a column first:

```js
await Review.query()
  .findById(1)
  .patch({ previousScore: ref('score'), score: 5 });
```

```sql
update `reviews` set `previousScore` = `score`, `score` = 5 where `reviews`.`id` = 1
```

This stores the old score on every database. Before 5.26.0, objection set the plain values first and the SQL ones last, and `previousScore` got the new score, 5, on MySQL and MariaDB. The same goes for `update()`, `patchMany()`, `merge()` and `upsertGraph()`. The columns that a `$beforeUpdate()` hook adds are set before those of the patch.

The other order, `{ score: 5, previousScore: ref('score') }`, stores the new score on MySQL and MariaDB, and the old one elsewhere. Two columns can't be swapped with `{ a: ref('b'), b: ref('a') }` there: both get the value of `b`. Read the row with `forUpdate()` in a transaction, and patch it with its values.

## Writes lock the rows that they pick

Some writes pick their rows in a derived table first: those that [read their own table](#writes-that-read-their-own-table), patches and deletes through a many-to-many relation, and those with joins and a `limit()`. MySQL and MariaDB take shared locks of the picked rows for that, and exclusive ones when they write them. Two such writes of the same rows both got the shared locks, and then each waited for the other: one of them failed with `ER_LOCK_DEADLOCK`.

Since 5.22.0, they lock the rows for the write when they pick them, so the second one waits for the first:

```js
await movie.$relatedQuery('actors').delete();
```

```sql
delete from `people` where `people`.`id` in (
  select * from (
    select `people`.`id` from `people`
    inner join `movie_actors` on `people`.`id` = `movie_actors`.`personId`
    where `movie_actors`.`movieId` in (1) for update of `people`
  ) as `mysql_subquery_fix`
)
```

Six connections that wrote the same few people over and over, 360 writes in all, on MySQL 8.4:

| Write | Deadlocks before | Deadlocks |
| --- | ---: | ---: |
| `Movie.relatedQuery('actors').for(ids).delete()` | 209 | 0 |
| `Movie.relatedQuery('actors').for(ids).patch()` | 203 | 0 |
| The same delete, while others add and remove actors | 47 | 0 |
| The same delete, while others patch the actors by id | 84 | 0 |

- MariaDB has no `for update of`, so there a `for update` locks the join rows too. It's only in the writes that need it: MariaDB takes most of these subqueries without a derived table, and locks the rows for the write by itself.
- Deadlocks can still happen: when transactions write the same rows in a different order, or when MySQL finds them by one index for one write and by another for the next, which a plain `delete().where(...)` has too. Let a transaction [run again](/guide/transactions.md#running-again-after-a-deadlock) then.

## Writes with a subquery and a limit

MySQL runs the subquery of an update or a delete with a `limit()` for each row, and reads and locks the table until it has enough rows. That's the whole table when fewer rows match. A select with the same conditions starts with the subquery instead, and finds the rows by an index. So objection picks the rows of such a write with a select since 5.22.0:

```js
await Review.query()
  .delete()
  .whereIn('movieId', Movie.query().select('id').where('year', 2003))
  .limit(1000);
```

```sql
delete from `reviews` where `reviews`.`id` in (
  select * from (
    select `reviews`.`id` from `reviews`
    where `movieId` in (select `id` from `movies` where `year` = 2003)
    limit 1000 for update of `reviews`
  ) as `objection_limited_ids`
)
```

The time of each write in an open transaction, with 20,000 movies and 40,000 reviews (medians, on a GitHub runner):

| Write | Rows | MySQL 8.4, before | MySQL 8.4 | MariaDB 10.6, before | MariaDB 10.6 | MariaDB 13.1, before | MariaDB 13.1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `delete().whereIn(...).limit(5)` | 5 of 40 | 4.9 ms | 0.9 ms | 4.4 ms | 0.9 ms | 0.6 ms | 0.6 ms |
| `delete().whereIn(...).limit(100)` | 6 of 6 | 38 ms | 0.7 ms | 30 ms | 0.6 ms | 0.5 ms | 0.6 ms |
| `delete().whereIn(...).limit(1000)` | 1,000 of 8,000 | 7.0 ms | 4.8 ms | 6.0 ms | 4.8 ms | 3.3 ms | 3.3 ms |
| `delete().whereIn(...).limit(1000)` | 1,000 of 20,000 | 4.2 ms | 5.0 ms | 3.4 ms | 4.6 ms | 3.2 ms | 3.4 ms |
| `delete().whereExists(...).limit(5)` | 5 of 10 | 9.4 ms | 0.8 ms | 9.5 ms | 0.7 ms | 7.7 ms | 0.8 ms |
| `patch().whereIn(...).orderBy('id').limit(5)` | 5 of 40 | 4.9 ms | 0.7 ms | 3.5 ms | 0.6 ms | 4.0 ms | 0.7 ms |
| `patch().whereExists(...).limit(5)` | 5 of 10 | 9.1 ms | 0.7 ms | 9.8 ms | 0.7 ms | 7.8 ms | 0.7 ms |
| `relatedQuery('reviews').for(movies).patch().limit(5)` | 5 of 40 | 4.7 ms | 0.6 ms | 3.6 ms | 0.7 ms | 0.5 ms | 0.5 ms |

- The model needs an [idColumn](/api/model/static-properties.md#static-idcolumn). Without one, the write is as before.
- Without an `orderBy()`, the database chooses which of the matching rows the limit takes, and it can be other ones than before.
- When a large part of the table matches, the database found enough rows soon before too, and picking them first takes a bit longer.
- MariaDB before 11.1 does the same as MySQL, and gets the same change, except for an update that sets SQL like `raw('score + 1')`. Later versions plan a `whereIn()` with a limit well by themselves, so there only writes with a `whereExists()` and updates with an `orderBy()` change.
- A write with a `returning()` stays as it was, and so does one without a subquery.

## Batch inserts

`insert([...])`, `insertAndFetch([...])` and inserts through relations now accept arrays on MySQL and SQLite. Before, they threw `batch insert only works with Postgresql and SQL Server`.

```js
// One INSERT with two rows. The result is an array of Person models.
const people = await Person.query().insert([
  { name: 'Lia Park', birthDate: '1992-11-05' },
  { name: 'Omar Hale', birthDate: '1966-01-30' },
]);

people.map((it) => it.id); // the ids of both rows, like [1, 2]
```

- **SQLite** gets the ids with `returning()`, which needs SQLite 3.35 or newer.
- **MySQL** only returns the id of the first row. InnoDB gives the rows of one multi-row insert consecutive ids, `@@auto_increment_increment` apart, so objection computes the rest. It reads `@@auto_increment_increment` once per knex config. A Galera cluster (MariaDB Galera Cluster, Percona XtraDB Cluster) sets it to the number of its nodes, again whenever a node joins or leaves. So since 5.18, objection reads it for every insert of several rows there, or reads the ids with `RETURNING` where [MariaDB can](#mariadb-reads-the-ids-it-can-t-compute-with-returning). MySQL's Group Replication (InnoDB Cluster) sets it to 7 when a running group is switched to multi-primary mode, and back to 1, for new connections only. So since 5.18.1, objection reads it once per connection on a member of a group, just before the first insert of several rows on that connection.
- On MySQL, set the id on all rows or on none. A batch where only some rows have an id is rejected before anything is inserted: `batch insert on MySQL can't return ids when only some rows have an id. Set the id on all rows or none.` MariaDB accepts such a batch, see [below](#mariadb-reads-the-ids-it-can-t-compute-with-returning).
- An `AUTO_INCREMENT` id of `0`, which a form can send for a new row, is the next id for MySQL and MariaDB, also in a composite id like `{ tenant: 1, id: 0 }`. The models get that id, and `insertGraph()` and `upsertGraph()` relate the rows to it (since 5.25.0). From 4.1.2 on, the models of an insert of several such rows kept the `0`, and their children were stored with a `parentId` of 0. In one `insert([...])` with rows that have other ids, MySQL tells the id of one such row only: with more of them, their models get no id. MariaDB with the `mariadb` driver returns them all. With `NO_AUTO_VALUE_ON_ZERO` in the `sql_mode`, 0 is an id like the others.
- Ids that are SQL, like `raw('? + 1', 100)`, aren't consecutive. MySQL returns the id of one such row, and none for several rows, so `insertGraph()` and `upsertGraph()` insert these rows one at a time. Since 5.25: before, the ids were counted on from one of them, and a graph related its rows to the wrong ones.
- On MySQL, ids aren't set with `onConflict()`, because rows can be skipped or updated. On MariaDB they are.
- Composite ids get the generated part too (since 4.9.8). For `idColumn = ['tenant', 'id']` with an `AUTO_INCREMENT` `id`, inserting `{ tenant: 1 }` returns a model with both. MySQL's insert id is set on the one id column that the models don't have a value for, the same one on every row, after the `$beforeInsert()` hooks, and only when that column is `AUTO_INCREMENT`. objection reads the columns of each table once per knex config to check that. The ids of a multi-row insert are computed from the first one only on InnoDB tables: MyISAM and Aria can number the rows of each tenant from 1 when the `AUTO_INCREMENT` column comes second in the key, like `primary key (tenant, id)`, so a batch insert on them returns the models without the generated part. Since 4.9.9, `insertGraph()` and `upsertGraph()` put such rows in one insert too when their ids can be computed (InnoDB, and the same `AUTO_INCREMENT` column missing on every row): 50 owners with `idColumn = ['tenant', 'id']` take 1 insert instead of 50. Otherwise they insert the rows one at a time, so the children get the ids of their parents on every engine.
- Since 4.1.2, `insertGraph()` and `upsertGraph()` use batch inserts too: they insert the new rows of a table together, up to 100 at a time. Rows with an id and rows without one go in separate inserts.

### Ids that aren't `AUTO_INCREMENT`

MySQL's insert id is 0 for a row whose id comes from a default, like `(uuid())`. objection doesn't take that 0 for the id. It gets the id in another way, also for one row:

| The default of the id, or the SQL that the app gives for it                  | MySQL, and MariaDB with `mysql2`                                 | MariaDB 10.5 and newer with the `mariadb` client |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------ |
| `uuid()`, `uuid_to_bin(uuid())`, and MariaDB's `uuid_v4()` and `uuid_v7()`   | `select uuid()` before the insert, and the row gets that UUID    | read with `returning`                            |
| Another default or other SQL, or an id that a trigger sets                   | not known                                                        | read with `returning`                            |

- **An id can be SQL**, like `insertGraph({ id: raw('uuid_to_bin(uuid(), 1)'), ... })` or `id: fn.uuid()`. Before 5.25, only MariaDB with the `mariadb` client returned such an id.
- **When the id isn't known**, the model has no id after an `insert()`. `insertGraph()`, `upsertGraph()`, and `insert()` through a belongs-to-one or many-to-many relation throw `can't relate the new row: the database didn't return its Movie.id` before they write a row that needs it. The new row itself is inserted by then, so use a [transaction](/guide/transactions.md), or give the id in [$beforeInsert()](/recipes/custom-id-column.md#uuids-as-ids).
- **MariaDB's `returning` needs the `SELECT` right on the id column.** For a database user without it, like one that may only add rows to an audit log, objection does what it does on MySQL.
- **A `select uuid()` is one query more for each insert**, or for each batch of up to 1000 rows. An id from `$beforeInsert()` needs none.
- **With `onConflict()`, no UUID is read before the insert**, as `merge()` would give it to the row that is there already. MariaDB with the `mariadb` client returns the id of the row that was inserted or merged, since 5.24.0 also for an insert of one row. On MySQL, the model has no id: read the row by its unique column.
- objection reads the id column of a table once per knex config, with `show full columns`, before the first insert without an id. An `AUTO_INCREMENT` id needs no other query, also in an insert through a view of the table.

### The batch size of graph inserts

Since 4.11.0, the `insertBatchSize` option of `insertGraph()` and `upsertGraph()` sets how many rows of a table one insert statement writes:

```js
// 10,000 people: 10 inserts instead of 100.
await Person.query().insertGraph(people, { insertBatchSize: 1000 });
```

- The default is 100 on postgres, MySQL and MariaDB, and since 5.14 on SQLite too, and 1 on the other databases.
- It applies to the rows of every table of the graph, and to the join rows of many-to-many relations.
- On SQLite, 250 rows take 3 statements instead of 250 since 5.14, which needs SQLite 3.35 or newer, as `insert([...])` does: an insert of 200 people with 5 pets each took 21 ms instead of 69 ms. SQLite has no `DEFAULT` in the values of an insert, so rows that don't have the same columns, after their `$beforeInsert()` hooks, go in statements of their own. Before 5.14, knex wrote `NULL` for the columns that some rows of an `insert([...])` leave out, instead of their defaults, with `useNullAsDefault`, and threw without it. `{ insertBatchSize: 1 }` inserts one row per statement, as before.
- It must be a positive integer. `1` inserts one row per statement.
- objection doesn't check the limits of the database. Postgres allows 65,535 bindings per statement, so the rows times the columns of a row must stay under that. MySQL and MariaDB limit the size of a statement with `max_allowed_packet`. SQLite allows 32,766 bindings, and 500 rows in a statement: knex writes the rows as a `select` of each row joined with `union all`, and a batch of more than 500 fails with `too many terms in compound SELECT`.

### The batch size of graph updates

`upsertGraph()` sends an update statement for each row that changes. The `updateBatchSize` option sets how many rows of a table one statement updates, on every database:

```js
// 40 reviews of the movie get a new score: 1 update instead of 40.
await Movie.query().upsertGraph({ id: 1, reviews }, { updateBatchSize: 500 });
```

The statement is the one of [patchMany()](/api/query-builder/mutate-methods.md#patchmany): ``update `reviews` set `score` = case `id` when ? then ? when ? then ? else `score` end where `reviews`.`id` in (?, ?)``.

- An `upsertGraph()` of 10 people with 2 pets with 2 toys each, which changes all 70 rows, took 2.4 ms instead of 8.2 ms, in a transaction on MySQL 8.4 on a GitHub runner. A database on another machine gains more, as each statement waits for the network.
- The rows that get values for the same columns share a statement: reviews that change their `score` and reviews that change their `body` go in two.
- **The database chooses the order in which a statement updates its rows.** That matters for a unique key whose values move between rows, like the position in a list with `unique (listId, position)` when all of them move up by one: MySQL, MariaDB, PostgreSQL and SQLite check the key after each row, and the statement fails with a `UniqueViolationError` if a row gets a value that another row still has. With an update per row, in a transaction, the rows are updated in the order of the graph, so you can choose an order that works. That's why the default is 1.
- A row is still updated by itself, whatever the option says, when a shared statement could do something else than its own update:
  - its model has a `$beforeUpdate()`, `$afterUpdate()`, `beforeUpdate()` or `afterUpdate()` hook, which run for each row,
  - its model or its query builder overrides `$query()`, `patch()`, `update()` or `findById()`, as the [optimistic lock plugin](/recipes/locking-and-concurrent-updates.md) does to check the version of each row,
  - it has a SQL value, like `raw()` or `ref()`,
  - it's the row of a `HasOneRelation` or a `BelongsToOneRelation`,
  - it's the row of a `ManyToManyRelation` or `HasOneThroughRelation` and the graph gives it a value for a column of the join table (`extra`),
  - it's in two places of the graph, like an actor of two of its movies,
  - the query has `returning('*')`.
- Each row is validated as before, and the rows of the shared statements before any row of the step is written.

### MariaDB reads the ids it can't compute with `RETURNING`

MariaDB 10.5 and newer can return the rows of an insert, `INSERT ... RETURNING`, which MySQL can't. Since 4.10.0, objection uses it for the inserts whose ids the insert id doesn't give. It adds `returning` with the id columns, and the columns of `onConflict()`, unless the query has its own `returning()`:

```js
// insert into `people` (`id`, `name`) values (?, ?), (DEFAULT, ?) returning `id`
const people = await Person.query().insert([{ id: 50, name: 'Lia Park' }, { name: 'Omar Hale' }]);

people.map((it) => it.id); // [50, 51]
```

| Insert of several rows                                                                    | MySQL, and MariaDB with `mysql2`                        | MariaDB with the `mariadb` client                              |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------- |
| No row has an id                                                                          | ids computed from the first one                         | the same, with no `returning`                                  |
| No row has an id, on a Galera cluster (since 5.18)                                        | `@@auto_increment_increment` is read for every insert   | every row gets its id, after the first insert of the knex      |
| No row has an id, on a member of a MySQL group (since 5.18.1)                             | `@@auto_increment_increment` is read per connection     | not a MariaDB feature                                          |
| Only some rows have an id                                                                 | rejected: `Set the id on all rows or none`              | every row gets its id                                          |
| With `onConflict().ignore()` or `.merge()`                                                | no ids                                                  | the ids of the rows that were inserted or updated              |
| A composite id on a MyISAM or Aria table that numbers the rows of each tenant             | no ids, and `insertGraph()` inserts one row per query   | every row gets its id, and `insertGraph()` uses one insert     |
| A composite id whose missing part isn't `AUTO_INCREMENT`, like a column with a `DEFAULT`  | not set, and `insertGraph()` inserts one row per query  | set, also for an insert of one row                             |

- **The database user needs the `SELECT` right on the id columns** for it. Without that, the insert goes as on MySQL, since 5.24.0. Before, it failed with `SELECT command denied`.
- **It needs knex's `mariadb` client.** knex builds no `returning` clause with the `mysql2` and `mysql` clients, so MariaDB through those behaves like MySQL.
- **The version must be known to be 10.5 or newer**: from the `version` of the knex config, like `'10.6.0-MariaDB'`, or else from the server once knex has connected. Without a `version`, the first query of a knex instance is built before the connection, so it behaves like MySQL. An insert of rows without an id connects first, as it [reads the id column](#ids-that-aren-t-auto-increment).
- **Batches whose ids can be computed are unchanged**, and get no `returning` clause. Their ids are the insert id of the driver, which the `mariadb` driver returns as a BigInt unless `insertIdAsNumber` is set. The ids that come from `returning` have the type of the column, as in a select: a number for an `INT` column.
- **With `onConflict()` and no columns**, like `.onConflict().ignore()`, the rows that come back can only be matched to the models when none was skipped. When some were, the models get no ids, as on MySQL. Pass the unique columns, like `.onConflict('email').ignore()`, and the inserted rows get their ids: MariaDB ignores the columns, objection matches the rows by them.
- **In the `NO_AUTO_VALUE_ON_ZERO` sql_mode**, a row without an id gets the id 0 when another row of the insert has one, because knex writes `DEFAULT` for it, and that is 0 in this mode. The model gets that 0 back. In MariaDB's default sql_mode it gets the next id.
- The rows are matched to the models by id for a single numeric id column, and by position otherwise. MariaDB returns them in the order of the insert.

## Many-to-many writes

`unrelate()` and patches with join table extras only modify the join rows that match the filters (since 4.1.4). The join rows are filtered by a subquery for each join row, which MySQL and MariaDB run in the same single statement as postgres:

```js
await movie.$relatedQuery('actors').unrelate().where('movie_actors.billingOrder', '>', 1);
```

```sql
delete from `movie_actors` where `movie_actors`.`movieId` in (1) and exists (
  select 1 from `people` where `people`.`id` = `movie_actors`.`personId`
  and `movie_actors`.`billingOrder` > 1)
```

MySQL doesn't allow a statement to read the table it modifies in a subquery, so two cases take a second query that fetches the ids of the matching join rows first:

- Filters that may read the join table themselves: joins, `joinRelated()`, subqueries and raw SQL. `findById()` and `findByIds()` count as such filters too.
- A trigger on the join table that changes a table the subquery reads, which MySQL rejects with error 1442. The statement runs again with the ids, and the join table is remembered, so the next statements fetch the ids first. A failed statement doesn't roll back a MySQL transaction.

The ids can't tell apart join rows that differ only in their other columns, so in these two cases such duplicates are modified together.

`upsertGraph()` has just fetched the rows it unrelates through the relation, so since 4.2.3 it deletes their join rows by the ids of both sides in one statement, without the subquery, on every database:

```sql
delete from `movie_actors` where `movie_actors`.`movieId` in (1) and `movie_actors`.`personId` in (2, 3)
```

Before, MySQL and MariaDB took the second query here too. The subquery isn't only slower: it locks the related rows, and deadlocked with concurrent deletes of them that cascade to the join table. This applies when the relation has no `modify` or `filter` of its own and joins the id columns of the related table. Other relations keep the subquery.

## Upserts

`insert(...).onConflict(columns).merge()` compiles to `ON DUPLICATE KEY UPDATE` on MySQL. MySQL decides on its own which unique index conflicts, so the columns passed to `onConflict()` don't appear in the SQL. They are still needed for postgres and SQLite.

```js
// Insert the movie, or add to its runtime if a movie with the id exists.
await Movie.query()
  .insert({ id: 1, title: 'The Long Night', runtimeMinutes: 13 })
  .onConflict('id')
  .merge({ runtimeMinutes: Movie.ref('runtimeMinutes').plus(fn.excluded('runtimeMinutes')) });
```

```sql
insert into `movies` (`id`, `runtimeMinutes`, `title`) values (1, 13, 'The Long Night')
on duplicate key update `runtimeMinutes` = (`movies`.`runtimeMinutes` + VALUES(`runtimeMinutes`))
```

`fn.excluded('runtimeMinutes')` is `VALUES(runtimeMinutes)` here. See [`fn.excluded()`](./expressions.md#fn-excluded) and [Upserts](./knex.md#upserts).

## Graph operations run 4 queries at a time

Since 4.2.2, graph writes like `upsertGraph()` run up to 4 queries at a time on MySQL, like eager loading and like on the other databases. From 4.0.0 to 4.2.1 they ran one at a time, see [Breaking changes](./breaking-changes.md#graph-operations-run-one-query-at-a-time-on-mysql). The [`concurrency`](../api/model/static-properties.md#static-concurrency) of the model changes it.

Without a transaction, each query takes a connection from the pool, so up to 4 run at the same time. Inside a transaction, all queries go through one connection and MySQL runs them one after another, but objection builds the next ones while it waits for the previous result. Measured with `bench/orms` on MySQL 8.4, an `upsertGraph()` that updates a person, 2 pets and 4 toys:

| | 4.2.1, one at a time | 4.2.2, 4 at a time |
| --- | --- | --- |
| Without a transaction | 28.2 ms | 14.0 ms |
| In a transaction | 7.5 ms | 6.6 ms |

A transaction is faster either way: without one, MySQL commits each update to disk on its own.

Graph patches and deletes of many-to-many rows filter the rows by their ids only, without a subquery that reads the join table. Such subqueries lock the join rows they read, and they deadlocked with concurrent writes of the join table, also between separate `upsertGraph()` calls at concurrency 1. Two calls that write the same rows at the same time can still deadlock, as with any other queries: run them in a transaction and retry on `ER_LOCK_DEADLOCK`.

## Writes of a transaction are sent one at a time

The drivers take several queries for a connection and send them behind each other. In a transaction on MySQL and MariaDB that isn't safe: a deadlock rolls back the whole transaction, and the server runs the queries behind the one that failed outside of it. MySQL 8.4 and MariaDB 13 keep what those write, even after the `ROLLBACK`. MariaDB 10.6 rolls them back. Before 5.21.0, an `upsertGraph()` that ran again with [`attempts`](../guide/transactions.md#running-again-after-a-deadlock) could write up to 3 of its rows twice.

Since 5.21.0, a write waits in objection until the queries before it have been answered. After a deadlock, every query of the transaction fails without being sent, and so does its commit, with an error that has the deadlock as its `cause`. The same goes for the other errors that end the whole transaction: `ER_CHECKREAD` of MariaDB 11.6.2 and newer, and `ER_LOCK_TABLE_FULL`. When the callback fails for another reason while writes still wait, they aren't sent either. This holds for all queries of the transactions that objection starts, so also for hooks and for this:

```js
await Person.transaction(
  async (trx) => {
    await Promise.all([
      Person.query(trx).findById(1).patch({ name: 'Ada Brook' }),
      Person.query(trx).findById(2).patch({ name: 'Sam Reed' })
    ]);
  },
  { attempts: 3 }
);
```

In a transaction that you start with `knex.transaction()`, it holds from the first query of a model on (since 5.22.0, and in 5.21.0 from the first `insertGraph()` or `upsertGraph()` on). Reads don't wait for each other.

objection builds the next queries while one runs, so the wait costs little. Measured on MySQL 8.4 with `bench/graph.js`, before and after: an `upsertGraph()` that changes 7 rows takes 3.34 and 3.37 ms, one that changes 70 rows 17.7 and 18.6 ms, and an `insertGraph()` of 7 rows 1.40 and 1.42 ms.

A lock wait timeout only undoes the query that waited, so the transaction can go on. With the server option `innodb_rollback_on_timeout`, which is off by default, it ends the whole transaction, and objection doesn't notice that.

## Index hints

`forceIndex()`, `useIndex()` and `ignoreIndex()` write `force index (...)`, `use index (...)` and `ignore index (...)` after the table, in selects, updates and patches, and keep objection's `` `movies`.* `` select. See [forceIndex()](/api/query-builder/find-methods.md#forceindex).

```js
await Movie.query().forceIndex('idx_year').where('releaseYear', '>', 2000);
```

## Cursor pagination uses the index

[cursorPage()](/api/query-builder/other-methods.html#cursorpage) writes the condition for the rows after the cursor as `a >= ? and (a > ? or (a = ? and id > ?))` rather than as a row value comparison `(a, id) > (?, ?)`. On a table of 100,000 rows with an index on `(score, id)`, `EXPLAIN` showed:

| Condition                       | MySQL 8.4                  | MariaDB 10.6               | MariaDB 11.4             |
| ------------------------------- | -------------------------- | -------------------------- | ------------------------ |
| `cursorPage()`'s condition      | index range                | index range                | index range              |
| `(score, id) > (?, ?)`          | full table scan and a sort | full table scan and a sort | index                    |
| `limit 20 offset 50000` (`page()`) | full table scan and a sort | full table scan and a sort | index, 50,020 rows read |

The page at row 50,000 took 0.99 ms with `cursorPage()` and 31 ms with `page()` on MySQL 8.4, 0.60 ms and 69 ms on MariaDB 10.6, and 0.68 ms and 45 ms on MariaDB 11.4. For the speed, index the sort columns followed by the id columns, in the order of `orderBy()`. An InnoDB index ends with the primary key by itself, so an index on `createdAt` is enough for `orderBy('createdAt')`.

The newest rows first, `orderBy('createdAt', 'desc')`, read the same index backwards, as the ids go in the direction of the last sort column. Before 5.26.0, they were always ascending. No usual index has the order `createdAt desc, id asc`, so the database read and sorted all the rows that were left for each page. On a table of 100,000 rows with an index on the sort column, a page of 20 took:

| `orderBy('createdAt', 'desc')`, in ms | MySQL 8.4    | MariaDB 10.6 | MariaDB 11.4 | MariaDB 13.1 |
| ------------------------------------- | ------------ | ------------ | ------------ | ------------ |
| the first page, before and now        | 21.5 and 0.4 | 18.0 and 0.4 | 10.9 and 0.4 | 11.6 and 0.4 |
| at row 50,000, before and now         | 21.8 and 0.7 | 63.5 and 0.5 | 9.4 and 0.5  | 10.0 and 0.5 |

PostgreSQL took 0.4 to 0.6 ms in both orders, as it sorts only the rows with the same value.

MySQL and MariaDB put the rows without a value first with `asc` and last with `desc`. They are a range of the index of their own, `a is null`, which the page that reaches them reads with a second query.

### Sorting by `ENUM`, `SET`, `FLOAT` and large `BIGINT` columns

MySQL and MariaDB sort these columns by a value that the drivers don't return. An `ENUM` is sorted by the position of its value in the column's list, not by its text, a `FLOAT` by a number with more digits than the six that are returned, and the drivers round a `BIGINT` from 2^53 on. Since 5.19.6, the cursor has the value that the database sorts by. Before, `cursorPage()` skipped rows of an `ENUM`, a `SET` or a large `BIGINT UNSIGNED` column, and returned the same rows again and again for a `FLOAT` or a large `BIGINT`.

```js
// With `status enum('new', 'active', 'done')`: 'new' first, then 'active'.
const page = await Movie.query().orderBy('status').cursorPage(20, after);
```

For a `FLOAT` or a `BIGINT`, the condition is a range of an index on the column, as for other columns. MySQL and MariaDB have no ranges for an `ENUM` or a `SET`, only single values. So a page reads the rest of the rows with the cursor's value first, with `status in ('active', '') and status >= 2`, and only a page that isn't full by then reads the rows with later values, `status > 2`, with a second query. That one reads the index from its start, so a page where the value changes takes longer.

On a table of 100,000 rows with an index on `(status, id)` and four values, a page of 20 rows took:

| Page after row | MySQL 8.4 | MariaDB 10.6 | MariaDB 11.4 |
| --- | --- | --- | --- |
| 20 | 1.05 ms | 0.70 ms | 0.57 ms |
| 40,000 | 1.01 ms | 0.76 ms | 0.65 ms |
| 50,000, where the value changes | 32 ms | 30 ms | 27 ms |
| 90,000 | 1.10 ms | 0.92 ms | 0.80 ms |

Without the part of its own, the page after row 90,000 took 57, 53 and 49 ms.

To know the types of the sort columns, `cursorPage()` runs `select status from movies limit 0` the first time that a process sorts a table by them, and remembers the answer.

## `fn` helpers for MySQL functions

`fn` has a helper for every MySQL 8.4 built-in function (about 230 of them), with camel-case names. For example, `fn.dateFormat()` calls `DATE_FORMAT()` and `fn.jsonArrayAgg()` calls `JSON_ARRAYAGG()`. Arguments are bindings, so strings are values. Pass columns with `ref()` or `Model.ref()`.

```js
const { fn, ref } = require('objection');

await Person.query()
  .select(
    fn.dateFormat(Person.ref('birthDate'), '%Y-%m').as('month'),
    fn
      .groupConcat(Person.ref('name'), {
        orderBy: [Person.ref('name'), 'desc'],
        separator: ', ',
      })
      .as('names'),
    fn.jsonArrayAgg(Person.ref('id')).as('ids'),
  )
  .where(fn.timestampDiff('year', Person.ref('birthDate'), fn.now()), '<', 30)
  .whereNot(fn.jsonOverlaps(Person.ref('awards'), ['Best Director', 'Best Actress']), 1)
  .groupBy('month');
```

```sql
select DATE_FORMAT(`people`.`birthDate`, '%Y-%m') as `month`,
  GROUP_CONCAT(`people`.`name` ORDER BY `people`.`name` DESC SEPARATOR ', ') as `names`,
  JSON_ARRAYAGG(`people`.`id`) as `ids`
from `people`
where TIMESTAMPDIFF(YEAR, `people`.`birthDate`, CURRENT_TIMESTAMP(6)) < 30
  and not JSON_OVERLAPS(`people`.`awards`, CAST('["Best Director","Best Actress"]' AS JSON)) = 1
group by `month`
```

This lists the people under 30 per birth month, without the ones who won Best Director or Best Actress. The format string `'%Y-%m'` and the separator are bindings, and the unit `YEAR` is a checked keyword.

| Category                | Examples                                                                                                       |
| ----------------------- | -------------------------------------------------------------------------------------------------------------- |
| String                  | `concatWs`, `findInSet`, `lpad`, `regexpLike`, `substringIndex`, `toBase64`, `trim`, `position`                |
| Numeric                 | `abs`, `ceil`, `floor`, `mod`, `pow`, `rand`, `round`, `truncate`                                              |
| Date and time           | `curDate`, `dateAdd`, `dateDiff`, `dateFormat`, `extract`, `lastDay`, `timestampDiff`, `unixTimestamp`         |
| Aggregate               | `countDistinct`, `groupConcat`, `jsonArrayAgg`, `jsonObjectAgg`, `std`, `variance`, `bitOr`                    |
| Window                  | `rowNumber`, `rank`, `denseRank`, `lag`, `lead`, ... (see [Expressions](./expressions.md#window-functions))    |
| Comparison and flow     | `greatest`, `least`, `if`, `ifNull`, `nullIf`, `isNull`, `interval`                                            |
| Cast                    | `cast`, `convert`                                                                                              |
| JSON                    | `jsonArray`, `jsonObject`, `jsonContains`, `jsonExtract`, `jsonSet`, `jsonMergePatch`, `jsonValue`, `memberOf` |
| Information             | `database`, `lastInsertId`, `rowCount`, `version`, `currentUser`                                               |
| Encryption, compression | `aesEncrypt`, `aesDecrypt`, `md5`, `sha2`, `randomBytes`, `compress`                                           |
| Locking                 | `getLock`, `releaseLock`, `isFreeLock`, `releaseAllLocks`                                                      |
| Miscellaneous           | `uuid`, `uuidToBin`, `binToUuid`, `inet6Aton`, `anyValue`, `sleep`                                             |

The full list is in [`lib/queryBuilder/functions/mysql.js`](https://github.com/abedmurrar/objection.js/blob/main/lib/queryBuilder/functions/mysql.js). Not included: spatial functions and deprecated functions. For those, use `fn('NAME', ...args)`. `fn.jsonTable()` is `JSON_TABLE()`, a table for `join()` and `from()`: see [Rows from JSON arrays](/recipes/rows-from-json-arrays.md).

### JSON arguments

Objects and arrays passed as JSON documents are cast to JSON:

```js
fn.jsonObject({ id: ref('id'), name: ref('name') }); // JSON_OBJECT('id', `id`, 'name', `name`)
fn.jsonContains(ref('awards'), ['Best Director']); // JSON_CONTAINS(`awards`, CAST('["Best Director"]' AS JSON))
fn.memberOf('Best Director', ref('awards')); // ('Best Director' MEMBER OF(`awards`))
```

### Keyword arguments

Some functions have keywords in their syntax. Their helpers take the keyword as an argument. Keywords can't be bindings, so each one is checked against the list MySQL accepts. Anything else throws, for example `fn.dateAdd(): invalid unit "days"`.

| Call                                                                                                                 | SQL                                                             |
| -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `fn.dateAdd(ref('d'), 7, 'day')`                                                                                     | `DATE_ADD(d, INTERVAL 7 DAY)`                                   |
| `fn.subDate(ref('d'), 3, 'MONTH')`                                                                                   | `SUBDATE(d, INTERVAL 3 MONTH)`                                  |
| `fn.timestampDiff('day', ref('a'), fn.now())`                                                                        | `TIMESTAMPDIFF(DAY, a, CURRENT_TIMESTAMP(6))`                   |
| `fn.timestampAdd('week', 2, ref('a'))`                                                                               | `TIMESTAMPADD(WEEK, 2, a)`                                      |
| `fn.extract('year_month', ref('d'))`                                                                                 | `EXTRACT(YEAR_MONTH FROM d)`                                    |
| `fn.getFormat('date', 'EUR')`                                                                                        | `GET_FORMAT(DATE, 'EUR')`                                       |
| `fn.cast(ref('x'), 'decimal(10, 2)')`                                                                                | `CAST(x AS DECIMAL(10, 2))`                                     |
| `fn.convert(ref('x'), { using: 'utf8mb4' })`                                                                         | `CONVERT(x USING utf8mb4)`                                      |
| `fn.trim(ref('s'), { side: 'leading' })`                                                                             | `TRIM(LEADING FROM s)`                                          |
| `fn.trim(ref('s'), { remove: 'x' })`                                                                                 | `TRIM(BOTH 'x' FROM s)`                                         |
| `fn.position('a', ref('s'))`                                                                                         | `POSITION('a' IN s)`                                            |
| `fn.char(77, { using: 'utf8mb4' })`                                                                                  | `CHAR(77 USING utf8mb4)`                                        |
| `fn.match([ref('title'), ref('body')], '+x -y', { mode: 'boolean' })`                                                | `MATCH(title, body) AGAINST('+x -y' IN BOOLEAN MODE)`           |
| `fn.groupConcat([ref('a'), ref('b')], { distinct: true, orderBy: [[ref('a'), 'desc'], ref('b')], separator: '; ' })` | `GROUP_CONCAT(DISTINCT a, b ORDER BY a DESC, b SEPARATOR '; ')` |
| `fn.countDistinct(ref('a'), ref('b'))`                                                                               | `COUNT(DISTINCT a, b)`                                          |
| `fn.jsonValue(ref('p'), '$.a', { returning: 'decimal(4,2)' })`                                                       | `JSON_VALUE(p, '$.a' RETURNING DECIMAL(4,2))`                   |

`fn.match()` needs a `FULLTEXT` index on the same columns. See [Full-text search](/recipes/full-text-search.md#mysql-and-mariadb).

### Portability

Helpers for functions that only exist on MySQL throw when used with another database. Standard functions like `fn.round()`, `fn.length()` and `fn.trim()` work everywhere, and so does `fn.grouping()`, which PostgreSQL has too, for `group by rollup (...)` (MariaDB doesn't). `fn.bitAnd()`, `fn.bitOr()` and `fn.bitXor()` stay MySQL-only: over no rows MySQL returns all ones for `BIT_AND()` and 0 for the others, where PostgreSQL returns `null`.

SQLite lacks 20 of the portable helpers, which PostgreSQL has: `fn.ascii()`, `fn.bitLength()`, `fn.charLength()`, `fn.characterLength()`, `fn.left()`, `fn.right()`, `fn.lpad()`, `fn.rpad()`, `fn.repeat()`, `fn.reverse()`, `fn.cot()`, `fn.stddev()`, `fn.stddevPop()`, `fn.stddevSamp()`, `fn.variance()`, `fn.varPop()`, `fn.varSamp()`, `fn.greatest()`, `fn.least()` and `fn.md5()`. On SQLite they throw `fn.lpad() doesn't exist on SQLite.` when the query is built, instead of failing in the database with `no such function`. The typings mark them "portable, not on SQLite". For `greatest()` and `least()`, SQLite's `max()` and `min()` of several arguments do the same: `fn('max', a, b)`.

In TypeScript, the helpers check the number of arguments and type the result as `FunctionBuilder<T>`. The expression methods use that type to check values: `fn.timestampDiff('day', a, b).gt('30')` is an error. See [TypeScript](./typescript.md#typed-fn-and-ref).

## Database errors

objection wraps database errors in the classes of [db-errors](https://github.com/Vincit/db-errors), like `UniqueViolationError`. db-errors only knows the error codes of MySQL up to 5.6, and the fork wraps the newer ones itself, by the same rules. Checked on MySQL 8.4, and on MariaDB 11.4 with knex's `mariadb` and `mysql2` clients:

| Failure | MySQL 8 | MariaDB |
| --- | --- | --- |
| A CHECK constraint | `CheckViolationError`, with `constraint` | `CheckViolationError`, with `constraint` and `table` |
| Invalid JSON text in a JSON column | `DataError` | `CheckViolationError`: MariaDB checks a JSON column with a constraint named `table.column` |
| A query timeout, like `MAX_EXECUTION_TIME` | `DBError` | `DBError` |
| An ambiguous column name | `DBError` | `DBError` |
| A duplicate key | `UniqueViolationError`, with `constraint` as `table.name` | `UniqueViolationError`, with `constraint` as `name` |
| A missing or null value of a NOT NULL column | `NotNullViolationError`, with `column` | the same |
| A foreign key, on insert or delete | `ForeignKeyViolationError`, with `table` and `constraint` | the same |
| A value too long for its column | `DataError` | the same |

The number of the error decides the class, and the message only gives the names. So it's the same for a duplicate `''` or a value with a line break, and when `lc_messages` sets another language for the server. Before 5.26.0, those were a `ConstraintViolationError`. A name that the message doesn't have is `null`, like when MySQL cuts a long foreign key error off.

Any other error of the server gets the class of its SQLSTATE: `DataError` for class 22, `ConstraintViolationError` for class 23, and `DBError` for the rest. MySQL and MariaDB report an ambiguous column with SQLSTATE 23000, the class of constraint violations, but it is a mistake in the query, so it's a `DBError` as on the other databases. The errors that knex's `mariadb` driver raises itself, like a timeout of its pool, aren't the database's, and stay as they are.

## mysql2's own connection pool

Since knex 3.3.0, knex can run its queries on a pool that you create with mysql2, instead of its own pool, through the `connectionPool` option. kysely uses mysql2's pool this way. We measured it with objection, and **don't recommend it yet**: it saves little time, and it breaks `withGraphJoined()`.

```js
const mysql2 = require('mysql2');

const pool = mysql2.createPool({ host, user, password, database, connectionLimit: 10 });
const knex = require('knex')({ client: 'mysql2', version: '8.4', connectionPool: pool });

// knex.destroy() doesn't end the pool.
await knex.destroy();
await pool.end();
```

What we measured with `bench/orms` (the `fork-native-pool` contender, 4 connections, MySQL 8.4 in Docker):

- Finds of one row by id were 2% to 17% faster in 3 runs on 4.2.5, and 10% faster on 4.7.0 (133.6 µs against 148.6 µs).
- Finds of 100 rows were 3% to 5% faster on 4.2.5, and the same on 4.7.0 (247.3 µs against 246.4 µs).
- Everything else, from finds of 1000 rows to eager loading, writes and transactions, changed by less than the runs differed from each other.

What breaks or changes, checked with knex 3.3.0 and mysql2 3.24:

- **`withGraphJoined()` throws.** knex reads the database name from `connection`, which you can't pass with `connectionPool`. Without it, knex's `columnInfo()` returns no columns, and `withGraphJoined()` can't select the columns of the joined tables: `the id column(s) [id] of model Pet are missing from the result`.
- **`.timeout(ms, { cancel: true })` doesn't cancel.** It fails with `cancelling of query failed`, and the query keeps running on the server. Timeouts without `cancel` still reject.
- **Acquire timeouts are ignored.** knex's `acquireConnectionTimeout` and `pool` options don't apply. When all connections are busy, a query waits until one is free. Set mysql2's `queueLimit` and `connectTimeout` instead.
- **`knex.destroy()` doesn't end the pool.** End it yourself with `pool.end()`.
- **`connection` and `connectionPool` can't be used together.** knex throws: `'connectionPool' and 'connection' are mutually exclusive`.
- **knex 3.3.0 or newer is required.**

## MySQL 9.6 and newer

The integration tests run on MySQL 8.0 and 8.4, on 9.7, the long-term release after them, and on 26.10: since July 2026, MySQL [numbers its versions by year and month](https://blogs.oracle.com/mysql/a-more-predictable-mysql-release-model-calendar-versions-lts-and-innovation). An upgrade changes two things for an app.

### Foreign keys on MySQL 9.6 and newer

Since 9.6 the server checks foreign keys itself, [where InnoDB did it before](https://dev.mysql.com/doc/relnotes/mysql/9.7/en/news-9-6-0.html). On 9.7.4 and 26.10.0, it then stores a row whose parent doesn't exist when both are true:

- an index, unique or not, starts with the column of the foreign key and has more columns, and
- one of those other columns is `NULL` in the new row.

An index like `(movieId, deletedAt)` of a table with [soft deletes](/recipes/soft-deletes.md) is such an index: every row that isn't deleted has a `NULL` in it.

```sql
create table reviews (
  id int primary key,
  movieId int,
  deletedAt datetime,
  index (movieId, deletedAt),
  foreign key (movieId) references movies (id)
);

-- There is no movie 99. MySQL 8.4 rejects the row with error 1452, 9.7.4 stores it.
insert into reviews (id, movieId) values (1, 99);
```

An update that sets `movieId` to a missing movie is stored too. A second index on `movieId` alone isn't a sure way out: in our tests the server checked the key with it next to a normal index, but not next to a unique one. Deleting a movie that has such reviews is still rejected, or cascades. objection sends the same SQL on every version, so this happens with any library.

Start the server with [`innodb_native_foreign_keys=ON`](https://dev.mysql.com/doc/relnotes/mysql/9.7/en/news-9-6-0.html) to let InnoDB check them as before: it rejects all of these rows. Where you can't set it, put the column that can be `NULL` first in the index, if your queries can use it in that order.

This lists the foreign keys of a database with such an index, also on 8.4, before an upgrade:

```sql
select k.table_name, k.constraint_name, first.index_name,
  group_concat(other.column_name order by other.seq_in_index) as nullable_columns
from information_schema.key_column_usage k
join information_schema.statistics first
  on first.table_schema = k.table_schema and first.table_name = k.table_name
  and first.column_name = k.column_name and first.seq_in_index = 1
join information_schema.statistics other
  on other.table_schema = first.table_schema and other.table_name = first.table_name
  and other.index_name = first.index_name and other.seq_in_index > 1 and other.nullable = 'YES'
where k.table_schema = database() and k.referenced_table_name is not null
group by k.table_name, k.constraint_name, first.index_name;
```

And this finds the rows without a parent:

```js
const orphans = await Review.query()
  .whereNotNull('movieId')
  .whereNotExists(Review.relatedQuery('movie'));
```

### `fn.md5()` and `fn.sha1()` need a component

MySQL 9.6 moved `MD5()` and `SHA1()` out of the server, so both helpers fail with `FUNCTION app.MD5 does not exist`. Use `fn.sha2(value, 256)`, or install the component once for each server:

```sql
install component 'file://component_classic_hashing';
```

MySQL doesn't take them in a generated column, a functional index or a `check` any more, [with the component either](https://bugs.mysql.com/bug.php?id=120948). Change those before the upgrade.

## The rights of the database user

The user that an app connects with needs rights on the app's own database only, for what its queries do: `SELECT`, `INSERT`, `UPDATE` and `DELETE`, and more for migrations. objection needs no global right. The queries that it runs on its own, like these, need none either:

| Query                                          | When                                                                                     |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `show full columns from ...`                   | before the first insert without an id into a table                                       |
| `show variables where ...`                     | before a batch insert without ids, to compute them                                       |
| `show table status where ...`                  | before the first batch insert into a table with a composite id                           |
| `select ... from information_schema.columns`   | when objection reads the columns of a table, like the first `withGraphJoined()` with it  |

- **A user with only the `INSERT` right**, like one that writes an audit log, can use `insert()` for one row or a batch, and `insertGraph()`, since 5.24.0 also where MariaDB would read the [ids back with `returning`](#mariadb-reads-the-ids-it-can-t-compute-with-returning).
- `insertAndFetch()` and `returning()` read rows, so they need `SELECT`.

The integration tests also ran as a user with rights on one database only, on MySQL 8.4 and MariaDB 10.6 and 13.1. Only the tests failed that create other databases or triggers, or that read or change the state of the server.

## Driver versions with security fixes

Use `mysql2` 3.26.5 or newer, or `mariadb` 3.5.6 or newer (3.4.9 for 3.4). objection sends each value as a binding, and these drivers write the bindings into the SQL themselves, so a bug in how a driver escapes a value is an SQL injection in every query with that value. Older versions have such bugs, in some setups:

| Setup | Fixed in `mysql2` | Fixed in `mariadb` |
| --- | --- | --- |
| A `charset` of the connection other than UTF-8, like `latin1`, `sjis` or `big5` | [3.26.0](https://github.com/sidorares/node-mysql2/security/advisories/GHSA-jxvc-9hcf-fw42) | [3.5.6](https://github.com/mariadb-corporation/mariadb-connector-nodejs/releases/tag/3.5.6) |
| `SET NAMES` after connecting, through ProxySQL or to TiDB | [3.26.2](https://github.com/sidorares/node-mysql2/security/advisories/GHSA-g674-6p6p-289q) | [3.5.6](https://github.com/mariadb-corporation/mariadb-connector-nodejs/releases/tag/3.5.6) |
| The SQL mode `NO_BACKSLASH_ESCAPES` | [3.25.0](https://github.com/sidorares/node-mysql2/security/advisories/GHSA-f763-mv98-7rv9) | [3.5.4](https://github.com/mariadb-corporation/mariadb-connector-nodejs/security/advisories/GHSA-r3rv-jm3r-62q2) |

A connection in `utf8mb4`, the default of both drivers, without that SQL mode has none of the three. The versions above also fix how the drivers sign in and read what a server sends. `npm ls mysql2 mariadb` shows the versions an app has.

## A `?` in a name, with older drivers

knex leaves a `?` of a name inside its quotes ([knex #6632](https://github.com/knex/knex/issues/6632)). The `mysql` driver and mysql2 before 3.17.0 put the values into the SQL themselves, with `sqlstring`, which takes every `?` for a value, also inside a quoted name. The first value then lands in the name, and a value from a request is SQL:

```js
// The alias and the value both come from a request.
await Person.query()
  .select('name as n?x')
  .where('name', '` , (select password from users limit 1) as leaked from persons # ');
// mysql2 3.16 and the mysql driver sent:
// select `name` as `n'` , (select password from users limit 1) as leaked from persons # 'x` ...
```

Since 5.14.1, objection asks the driver once whether it formats across quoted names. If it does, objection checks the SQL of each query before it is sent, and throws when a value would land inside a quoted name, a string or a comment. A `?` that comes after the last value stays as it is, as the driver leaves it, so `whereRaw("name <> 'x?y'")` still runs. Leave `?` out of names, or use mysql2 3.17.0 or newer, which skips quoted names and isn't checked. The mariadb driver, postgres and SQLite aren't affected; on PostgreSQL, knex changed such a name instead, see [a ? in a name on PostgreSQL](./knex.md#a-in-a-name-on-postgresql). `toKnexQuery().toString()` still shows the value inside the name, as knex's own interpolation does the same. **A query that you run with knex itself isn't checked**, and neither is the one of `toKnexQuery()`.

## An object as a value, with older drivers

The JSON body of a request can have an object where your code expects a string. The `mysql` driver and mysql2 before 3.17.0 write an object into the SQL as `` `key` = value ``, so its keys become columns:

```js
// The body of the request is { "name": { "name": 1, "isAdmin": 1 } }.
await Person.query().findById(id).patch({ name: body.name });
// mysql2 3.16 and the mysql driver sent:
// update `persons` set `name` = `name` = 1, `isAdmin` = 1 where ...
```

knex checks the values of `where()` and `whereRaw()`, and writes an object in an insert or in the list of a `whereIn()` as JSON text. It passes on the objects of `patch()`, `patchMany()`, `whereBetween()`, `having()` and the bindings of `raw()`. Since 5.16.2, objection asks the driver once whether it writes objects as SQL. If it does, a query with an object as a value throws before it is sent: `A value of the query is an object`.

- **JSON columns work as before**, as objection sends them as strings. List them in [jsonAttributes](/api/model/static-properties.md#static-jsonattributes), or give them the type `object` or `array` in the `jsonSchema`.
- Dates, buffers, arrays and values with a `toSqlString()` method aren't affected.
- mysql2 3.17.0 and newer, the mariadb driver, postgres and SQLite don't write objects as SQL, and aren't checked. mysql2 stores the text `[object Object]` instead, so check the types of a request's values with a [jsonSchema](/guide/validation.md) on every database.
- **Queries that you run with knex itself aren't checked.** Set `stringifyObjects: true` in the `connection` of the knex config, and the older drivers write objects as strings there too.

## An invalid date as a value

`new Date('oops')` doesn't throw: it gives a `Date` without a time, an invalid one. The drivers send it in different ways:

| Driver | In an insert or a patch | In a condition |
| --- | --- | --- |
| `mysql2` | Writes `NULL`, so a patch clears the column | `NULL`, which no row matches |
| `mariadb` | Throws | Throws since 5.26.0. Until then, every date was later than it |

MariaDB took the text of the `mariadb` driver, `'NaN-NaN-NaN NaN:NaN:NaN.NaN'`, for a date before every other one. So a mistake in a date found or deleted every row. An update with such a condition failed already, in strict mode, which is the default:

```js
const since = new Date(request.query.since); // Invalid Date

await Review.query().delete().where('createdAt', '>=', since);
// delete from `reviews` where `createdAt` >= 'NaN-NaN-NaN NaN:NaN:NaN.NaN'
```

objection checks the values of each query of that driver, and throws before it is sent: `A value of the query is an invalid Date`. PostgreSQL rejects an invalid date everywhere, and SQLite stores `NULL`, like `mysql2`. So check a date of a request on every database:

```js
if (Number.isNaN(since.getTime())) {
  throw new Error('since is not a date');
}
```

Inside a JSON column, an invalid date is `null` on every database, as in `JSON.stringify()`. **Queries that you run with knex itself aren't checked.**

## INVISIBLE columns

MySQL 8.0.23+ and MariaDB 10.3+ have `INVISIBLE` columns, which `select *` leaves out. A column is often made invisible to keep it out of the rows, like a password hash:

```sql
alter table people add passwordHash varchar(100) invisible;
```

`findById()`, `withGraphFetched()` and the other queries that select `*` leave the column out, and `select('passwordHash')` reads it. `withGraphJoined()` selects the columns of each table by name, from the [table metadata](/api/model/static-methods.md#static-fetchtablemetadata), which knex's `columnInfo()` gives with the invisible ones, so until 5.14 a joined graph returned them. The metadata leaves them out now, with one more query for each table, once. `columnInfo()` still lists them, as in knex.

### The primary key that MySQL generates

With `sql_generate_invisible_primary_key = ON`, MySQL 8.0.30+ gives each new table without a primary key an invisible one, `my_row_id`. That is often the join table of a many-to-many relation:

```sql
create table movie_actors (movieId int, personId int, `character` varchar(255));
-- MySQL adds: my_row_id bigint unsigned not null auto_increment invisible primary key
```

**Nothing changes for the models.** Relations through the table, `relate()`, `unrelate()`, `insertGraph()`, `upsertGraph()` and models with `idColumn = null` give the same results with the key as without it, and the key isn't in the rows.

A model can use the key as its id, with `static idColumn = 'my_row_id'`. Make the column visible then, and it's an id like any other:

```sql
alter table movie_actors alter column my_row_id set visible;
```

While it's invisible, an insert returns it, but a find leaves it out. So `$query()` of a row that was found, `withGraphJoined()` and `cursorPage()` by the key throw that it's missing, unless the query selects it, like `select('*', 'my_row_id')`.

## MariaDB

The MySQL features work on MariaDB too. They are tested on MariaDB 10.6, 11.4, 11.8, 12.3 and 13.1.

### Connecting

objection recognizes MariaDB in three ways:

- knex's `mariadb` client, which needs knex 3.3 and the `mariadb` driver. This is the recommended way.
- With the `mysql2` driver, a `version` that contains `MariaDB` in the knex config, like `version: '10.6.0-MariaDB'`. A `version` in the config is used as it is: `version: '8.0.0'` makes objection treat the server as MySQL, also when it's MariaDB.
- With the `mysql2` driver and no `version` in the config, from the server. knex asks the server for its version when it opens its first connection, and objection builds the SQL of a query before knex runs it. So before the first query of a knex, objection takes a connection from the pool and gives it back, which makes knex open it and ask. The query then uses the same connection, so this runs no query of its own. Older releases treated such a server as MySQL, and `CAST(? AS JSON)` in patches of JSON fields, the `whereJson*` methods and `castJson()` failed with `You have an error in your SQL syntax; check the manual that corresponds to your MariaDB server version for the right syntax to use near 'JSON)'`.

What objection learns from the server is kept for each knex instance, and its transactions use it too. Some cases work differently:

- If the first query of a knex runs in a transaction, objection asks the server with `select version()` once, in the transaction. knex opened the transaction's connection before objection saw it, and the transaction doesn't have what knex learned.
- With [mysql2's own connection pool](#mysql2-s-own-connection-pool), knex doesn't ask the server, so objection asks with `select version()` once.
- Queries that are only built, like `toKnexQuery().toSQL()`, before the first query of the knex runs are built for MySQL. So is SQL built with a knex that has no `connection`, which can't run queries, and the SQL of libraries that mock knex.
- If `select version()` fails, the query is built for MySQL, and the next query asks again.

Set the `version` in the config to build the right SQL before the first query, or to skip the question.

With the `mysql2` driver on MariaDB, objection also asks, once for each knex config, before its first query, whether the driver returns JSON columns parsed: `select json_extract('["x"]', '$[0]')`. mysql2 3.23 and newer does, from the column metadata of MariaDB 10.5 and newer, unless its `jsonStrings` option is set. Older versions return the JSON text. objection needs to know so that a string in a JSON column, like `'123'`, is read as that string, see [JSON columns that hold strings](/recipes/json-string-columns.md). A `version` in the config doesn't skip this question.

```js
const knex = Knex({
  client: 'mariadb',
  // Optional with the mariadb client. objection uses it for the features
  // that need a newer MariaDB. knex needs all three parts of the version:
  // '11.4-MariaDB' makes it warn and assume the latest version.
  version: '11.4.0-MariaDB',
  connection: {
    host: '127.0.0.1',
    user: 'app',
    database: 'app',
    // The mariadb driver returns BIGINT values and insert ids as BigInt by
    // default, which JSON.stringify() can't handle, and which aren't an
    // `integer` or a `number` to a jsonSchema.
    insertIdAsNumber: true,
    bigIntAsNumber: true,
    // Queries like `select t.*, t.a + 1 as a` return two columns with the same
    // name, which the driver rejects by default. Some queries of objection do
    // too, like a withGraphJoined() with a `select('movies.*')`.
    checkDuplicate: false,
  },
});
```

### What is different

MariaDB has no JSON data type: its JSON columns are text. objection generates different SQL for it:

- `CAST(... AS JSON)` is `JSON_COMPACT(...)`, in `val()` of objects and arrays, `castJson()`, patches of JSON fields, the `whereJson*` methods and the arguments of the `fn` JSON helpers.
- Field expressions compared with values, like `where(ref('data:a'), val({ b: 1 }))`, are wrapped in `JSON_COMPACT()`, since MariaDB's `JSON_EXTRACT()` returns the JSON with spaces.
- `whereJsonHasAny()` and `whereJsonHasAll()` check arrays and strings with `JSON_CONTAINS()`, as MariaDB has no `MEMBER OF()`. It also finds the strings of an array in the array, like `"drama"` in `[["drama"]]`.
- `JSON_CONTAINS()` looks for the items of an array in the whole other array, so `whereJsonSupersetOf('metadata:matrix', [[1, 2]])` also finds `[1, 2]`.

Comparisons of JSON objects compare the text. Objects with the same keys in a different order aren't equal on MariaDB, unlike on MySQL.

`castText()` of a JSON field ignores case in comparisons on MariaDB 10.6, and returns `?` for a character that utf8mb3 doesn't have, like an emoji, as its `JSON_UNQUOTE()` returns `utf8mb3_general_ci`. On MariaDB 10.11 and newer and on MySQL it returns `utf8mb4_bin`, which has every character and is case-sensitive like `->>`. On 10.6, select the field without `castText()`, like `ref('metadata:title')`, and compare a string with ``raw('json_value(??, ?)', ['metadata', '$.title'])``.

MariaDB can compute a window function in the order of another one of the same select, also in plain SQL. This was seen on 10.6 and 13.1 with three different windows together: one with an `orderBy`, one with a `partitionBy` and an `orderBy`, and an empty `over()`. The running count of the first one was in the order of the second one. Any two of them were right, and so was MySQL with all three. Take the value of `over()` from a subquery instead, or select it in a query of its own:

```js
await Review.query().select(
  'id',
  fn.count().over({ orderBy: 'id', rows: [null, 0] }).as('soFar'),
  fn.rowNumber().over({ partitionBy: ['movieId', 'score'], orderBy: 'id' }).as('place'),
  // Not fn.count().over().
  Review.query().alias('all').count().as('total'),
);
```

MariaDB has system-versioned tables, which keep the old versions of their rows: [Row history on MariaDB](/recipes/row-history.md) reads a row, or a graph of rows, as it was at a time.

### Updates and deletes with subqueries

MariaDB before 11.1 runs the subquery of an update or a delete for each row of the table. This delete of 40 reviews read all 40,000 of them, and locked them too, so other transactions had to wait for reviews that it doesn't delete:

```js
await Review.query().delete().whereIn('movieId', Movie.query().select('id').where('year', 2003));
```

MariaDB plans the same delete like a select when it's written as a statement of several tables: it starts with the movies, and finds their reviews with the index on `movieId`. Since 5.22.0, objection writes it like that:

```sql
delete `reviews` from `reviews` where `movieId` in (select `id` from `movies` where `year` = 2003)
```

A many-to-many delete reads its rows in a derived table, as MariaDB before 11.1 doesn't let a statement of several tables read the table that it deletes from. It locks them there with `for update`, so that two such deletes of the same rows wait for each other instead of ending in a deadlock.

An update joins a table of one row, as it needs a second table:

```sql
update `reviews` inner join (select 1 as `objectiontmp`) as `objectiontmpone` set `score` = 5
where `movieId` in (select `id` from `movies` where `year` = 2003)
```

The time of each write in an open transaction, with 20,000 movies and people and 40,000 reviews and roles (medians, on a GitHub runner):

| Write | Rows | MariaDB 10.6, before | MariaDB 10.6 | MariaDB 13.1, before | MariaDB 13.1 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `movie.$relatedQuery('actors').delete()` | 2 | 59 ms | 0.8 ms | 0.7 ms | 0.8 ms |
| `Movie.relatedQuery('actors').for(movies).delete()` | 40 | 108 ms | 1.4 ms | 1.3 ms | 1.2 ms |
| `Movie.relatedQuery('reviews').for(movies).patch()` | 40 | 56 ms | 1.5 ms | 1.5 ms | 1.5 ms |
| `delete().whereIn('movieId', movies)` | 40 | 45 ms | 0.9 ms | 0.8 ms | 0.8 ms |
| `delete().whereExists(Movie.relatedQuery('director')...)` | 10 | 41 ms | 0.9 ms | 31 ms | 0.7 ms |

MariaDB 11.1 and later plan most of these well by themselves, but not an `exists`. MySQL 8.4 does in both forms, and gets the same SQL as before.

These writes stay as they were, and can still read the whole table:

- Those with an `orderBy()` or a `returning()`, which MariaDB doesn't have in a statement of several tables. Those with a `limit()` [pick their rows first](#writes-with-a-subquery-and-a-limit).
- An update with a value that is SQL, like `raw('score + 1')`: MariaDB can set the columns in any order there. `fn.now()` is fine.
- A write whose subquery reads the table that it changes, except the one that objection writes for a many-to-many relation.
- A delete with a subquery that reads a view of the deleted table. MariaDB before 11.1 rejects it in the new form, before it deletes anything. objection then runs it in the old one, and keeps to that for the subquery deletes of this table until the process ends. knex emits a `query-error` event for the first one.

### What doesn't work

These throw an error that says so, instead of sending SQL that MariaDB rejects:

- `fn.regexpLike()`, `fn.memberOf()`, `fn.anyValue()`, `fn.grouping()`, `fn.uuidToBin()`, `fn.binToUuid()`, `fn.isUuid()`, `fn.icuVersion()`, `fn.rolesGraphml()`, `fn.statementDigest()`, `fn.statementDigestText()`, `fn.formatBytes()`, `fn.psCurrentThreadId()`, `fn.psThreadId()`, `fn.gtidSubset()`, `fn.gtidSubtract()`, `fn.waitForExecutedGtidSet()`, `fn.sourcePosWait()`, `fn.jsonSchemaValidationReport()`, `fn.jsonStorageFree()` and `fn.jsonStorageSize()`, which MariaDB doesn't have.
- More than 2 arguments to `fn.regexpInstr()` and `fn.regexpSubstr()`, and more than 3 to `fn.regexpReplace()`.
- The `returning` option of `fn.jsonValue()`.
- `whereJsonOverlaps()` and `whereJsonNotOverlaps()` when the `version` in the knex config, or the version of the server with the `mysql2` driver and no `version`, is older than 10.9, which added `JSON_OVERLAPS()`.

### `RETURNING` on MariaDB

With knex's `mariadb` client, `returning()` works on MariaDB as on postgres where MariaDB has it: the query returns the rows as models instead of a count. MySQL has no `RETURNING`.

| Query                                           | MariaDB        | MySQL, and MariaDB with `mysql2` |
| ----------------------------------------------- | -------------- | -------------------------------- |
| `insert()`                                      | 10.5 and newer | no                               |
| `delete()`, `deleteById()`, `$query().delete()` | 10.5 and newer | no                               |
| `patch()`, `update()`, `$query().patch()`       | 13 and newer   | no                               |
| An update or delete with a join                 | no             | no                               |

```js
// delete from `people` where `people`.`id` = ? returning *
const deleted = await Person.query().deleteById(1).returning('*');

// On MariaDB 13 and newer:
// update `people` set `name` = ? where `id` = ? returning *
const sam = await Person.query().patch({ name: 'Samuel Reed' }).where('id', 2).returning('*').first();
```

- **Where there's no `RETURNING`, knex leaves it out** and logs `.returning() is not supported for ... and will not have any effect.` The query returns what it would without it: the number of updated or deleted rows, and the models for an insert.
- **An update returns the new values** of the rows, like postgres. MariaDB only returns the rows that the update changes: a row that has the new values already isn't among them, on postgres it is.
- **An update with a subquery in its conditions**, like `whereIn('id', Pet.query().select('ownerId'))` or a patch through a many-to-many relation, returns its rows since 5.20.0. MariaDB runs such an update as a join, which has no `RETURNING`: it changed the rows, and the query resolved to the status of the driver, like `{ affectedRows: 2, insertId: 0, warningStatus: 0 }`. An update with an order and a limit isn't run as a join, so its SQL ends with `order by null limit 18446744073709551615 returning *` now, which leaves out no row. MariaDB then looks at every row that the other conditions leave, and locks it. For a large table without other conditions, leave out `returning()`.
- **A value that reads the updated table**, like `patch({ rank: Person.query().max('rank') })`, resolves to the number of updated rows, as without `returning()`.
- **A write that can't match any row**, like one with an empty `whereIn()`, returns an empty array since 5.20.0. MariaDB sends no rows for it, and before, the query resolved to the status of the driver, like `{ affectedRows: 0, insertId: 0, warningStatus: 0 }`.
- **knex decides from the server version**, from the `version` of the knex config, or else from the server when it connects. It builds the SQL of an update or delete after it has connected, so this also works for the first query of a knex without a `version`. The inserts of [the previous section](#mariadb-reads-the-ids-it-can-t-compute-with-returning) are decided earlier, by objection, so for them the first query needs the `version`.
- `updateAndFetch()`, `patchAndFetchById()` and the other `*AndFetch()` methods still run a select after the update, on every database.

`fn.jsonOverlaps()`, `fn.jsonSchemaValid()`, `fn.randomBytes()`, `fn.formatPicoTime()` and the extra arguments of `fn.aesEncrypt()` and `fn.aesDecrypt()` work on MariaDB 11.4, but not on 10.6. Ranking window functions like `fn.rank()` need an `orderBy` in `over()` on MariaDB.
