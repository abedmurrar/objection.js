# knex methods

objection defines every knex method it supports, so that it can turn the results into models and run hooks. A knex method objection doesn't define throws `TypeError: ... is not a function`. The fork adds the knex methods objection 3.1.5 didn't have, and a test checks objection's query builder against knex's, so new knex methods are noticed.

The fork requires knex 3.3 or newer. See [Breaking changes](./breaking-changes.md#knex-3-3-or-newer-is-required).

## New methods

| Method                                                                                                                                                                                  | What it does                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `andHaving()`, `andHavingIn()`, `andHavingNotIn()`, `andHavingNull()`, `andHavingNotNull()`, `andHavingExists()`, `andHavingNotExists()`, `andHavingBetween()`, `andHavingNotBetween()` | The same as `having()`, `havingIn()` and the others, written with `and`. `andHaving()` was typed but threw. |
| `comment(text)`                                                                                                                                                                         | Adds an SQL comment before the query: `/* text */ select ...`                                               |
| `hintComment(hints)`                                                                                                                                                                    | Adds optimizer hints: `select /*+ NO_ICP(movies) */ ...` (MySQL, Oracle), also in updates, deletes and inserts, which knex 3.3 leaves out                                    |
| `using(tables)`                                                                                                                                                                         | postgres `delete ... using`                                                                                 |
| `finally(callback)`                                                                                                                                                                     | Executes the query, like `then()` and `catch()`                                                             |
| `or` in join callbacks                                                                                                                                                                  | `join.on(a, b).or.on(c, d)` is the same as `join.on(a, b).orOn(c, d)`                                       |

```js
// The comment shows up in the database's query logs, which helps to find
// where a slow query comes from.
await Movie.query()
  .comment('yearly report')
  .select('releaseYear')
  .groupBy('releaseYear')
  .having('releaseYear', '>', 2000)
  .andHavingNotNull('releaseYear');
// /* yearly report */ select "releaseYear" from "movies" group by "releaseYear" having "releaseYear" > 2000 and "releaseYear" is not null

// Delete the reviews of the movies released before 2020 (postgres only).
await Review.query()
  .delete()
  .using('movies')
  .where('movies.id', ref('reviews.movieId'))
  .where('movies.releaseYear', '<', 2020);
// delete from "reviews" using "movies" where "movies"."id" = "reviews"."movieId" and "movies"."releaseYear" < 2020

// Each person, with the people they mentor or are mentored by.
await Person.query().join('people as other', (join) =>
  join.on('other.mentorId', 'people.id').or.on('other.id', 'people.mentorId'),
);
// select "people".* from "people" inner join "people" as "other" on "other"."mentorId" = "people"."id" or "other"."id" = "people"."mentorId"

// MySQL: tell the optimizer not to use index condition pushdown.
await Movie.query().hintComment('NO_ICP(movies)').where('releaseYear', '>', 2000);
// select /*+ NO_ICP(movies) */ `movies`.* from `movies` where `releaseYear` > 2000
```

On other databases than postgres, `using()` throws `'using' function is only available in PostgreSQL dialect with Delete statements.`

`finally()` runs the query, like `then()`, and calls the callback whether it succeeded or failed:

```js
const timer = startTimer();

const movies = await Movie.query()
  .where('releaseYear', '>', 2000)
  .finally(() => timer.stop());
```

`updateFrom()`, `clearGroup()`, `clearHaving()` and `options()` worked but weren't typed. `clearGroup()` and `clearHaving()` now remove the operations from the query, like `clearSelect()` and `clearWhere()`, so `has()` sees them as cleared.

```js
// postgres: move the movies of the studios in the USA to North Pictures,
// joining studios in the update.
await Movie.query()
  .patch({ studioId: 1 })
  .updateFrom('studios')
  .where('studios.id', ref('movies.studioId'))
  .where('studios.country', 'USA');
// update "movies" set "studioId" = 1 from "studios"
// where "studios"."id" = "movies"."studioId" and "studios"."country" = 'USA'

// The same query without the grouping: counts the movies instead of listing
// the directors with more than one movie.
const perDirector = Movie.query()
  .select('directorId')
  .count('* as n')
  .groupBy('directorId')
  .having('n', '>', 1);

await perDirector.clone().clearSelect().clearGroup().clearHaving().count('* as total');
// select count(*) as "total" from "movies"
```

`orHavingIn()`, `orHavingBetween()` and `orHavingNotBetween()` used to add their conditions with `and`:

```js
await Movie.query()
  .select('directorId')
  .count('* as movies')
  .groupBy('directorId')
  .having(fn.count().gte(2))
  .andHavingBetween(fn.sum(Movie.ref('runtimeMinutes')), [100, 300])
  .orHavingIn('directorId', [1, 6]);
```

```sql
select "directorId", count(*) as "movies" from "movies" group by "directorId"
having (COUNT(*) >= 2) and SUM("movies"."runtimeMinutes") between 100 and 300 or "directorId" in (1, 6)
```

## Left out on purpose

| knex method                            | Use instead                                                                                                             |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `upsert()`                             | `insert(...).onConflict(columns).merge()`. See below.                                                                   |
| `pluck(column)`                        | `select(column)` and `map()`. It was removed in objection 3.                                                            |
| `clearCounters()`                      | Nothing: `increment()` and `decrement()` are patches in objection.                                                      |
| `pipe()`                               | [stream()](/api/query-builder/other-methods.md#stream), which yields models: `Readable.from(query.stream()).pipe(...)`. |
| `toSQL()`, `toQuery()`                 | `toKnexQuery().toSQL()`, or `toKnexQuery().toQuery()`                                                                   |
| `queryContext()`                       | `onBuildKnex((knexBuilder) => knexBuilder.queryContext(ctx))`, which reaches knex's `wrapIdentifier` and `postProcessResponse`. Objection's `context()` doesn't reach them. |
| `rank()`, `denseRank()`, `rowNumber()` | `fn.rank()`, `fn.denseRank()` and `fn.rowNumber()` with `over()`. See [Expressions](./expressions.md#window-functions). |

### Upserts

knex's `upsert()` compiles to `REPLACE INTO` on MySQL, which deletes the existing row and inserts a new one, so delete triggers and `ON DELETE CASCADE` run. It throws on postgres and SQLite. Use `onConflict().merge()`, which runs objection's insert hooks and validation, returns models, and works on postgres, MySQL and SQLite:

```js
// Insert the poster of The Long Night, or update the existing row of the
// same movie.
await Poster.query()
  .insert({ movieId: 1, url: 'https://example.com/long-night-2.jpg' })
  .onConflict('movieId')
  .merge();
```

```sql
-- postgres
insert into "posters" ("movieId", "url") values (1, 'https://example.com/long-night-2.jpg')
on conflict ("movieId") do update set "movieId" = excluded."movieId", "url" = excluded."url"
returning "id", "movieId"

-- MySQL 8.0.19 and later
insert into `posters` (`movieId`, `url`) values (1, 'https://example.com/long-night-2.jpg')
as `excluded` on duplicate key update `movieId` = `excluded`.`movieId`, `url` = `excluded`.`url`,
`id` = LAST_INSERT_ID(`posters`.`id`)

-- MariaDB, and MySQL before 8.0.19
insert into `posters` (`movieId`, `url`) values (1, 'https://example.com/long-night-2.jpg')
on duplicate key update `movieId` = values(`movieId`), `url` = values(`url`),
`id` = LAST_INSERT_ID(`id`)

-- SQLite
insert into `posters` (`movieId`, `url`) values (1, 'https://example.com/long-night-2.jpg')
on conflict (`movieId`) do update set `movieId` = excluded.`movieId`, `url` = excluded.`url`
returning `id`, `movieId`
```

On MySQL 8.0.19 and later, `merge()` and `merge([columns])` update from a row alias, `as excluded`, since 5.13.1. knex writes `values(col)`, which MySQL deprecated in 8.0.20, with a warning on every upsert. MariaDB has no row alias. The alias only has the columns of the insert, so a column of `merge([columns])` that the insert leaves out keeps `values(col)`, which gives it its default. The version comes from the `version` of the knex config, or from the server once knex has connected; while it isn't known, the upsert keeps `values(col)`, which works on every version. An object of updates, like `merge({ hits: ref('hits').plus(fn.excluded('hits')) })`, keeps `values(col)` too: with a row alias, MySQL rejects a column without a table, like `hits`, as ambiguous.

The column in `onConflict()` needs a unique index or a primary key. Without arguments, `merge()` updates every inserted column. To only update some of them, list them, or pass an object of values:

```js
// Only the runtime is updated. An existing movie keeps its title.
await Movie.query()
  .insert({ id: 1, title: 'The Long Night (extended cut)', runtimeMinutes: 141 })
  .onConflict('id')
  .merge(['runtimeMinutes']);
// ... on conflict ("id") do update set "runtimeMinutes" = excluded."runtimeMinutes" returning "id"

// Insert the row, or do nothing if the id exists.
await Movie.query()
  .insert({ id: 1, title: 'The Long Night', runtimeMinutes: 128 })
  .onConflict('id')
  .ignore();
```

The returned model has the values passed to `insert()` and the id, not the values of the stored row. After a merge they can differ. On postgres and SQLite, `returning('*')` returns the stored row:

```js
// The stored movie runs 128 minutes. The upsert adds the 13 minutes of the
// extended cut to it.
const movie = await Movie.query()
  .insert({ id: 1, title: 'The Long Night', runtimeMinutes: 13 })
  .onConflict('id')
  .merge({ runtimeMinutes: Movie.ref('runtimeMinutes').plus(fn.excluded('runtimeMinutes')) })
  .returning('*');

movie.runtimeMinutes; // 141. Without returning('*') it would be 13.
```

MySQL has no `returning()`. knex ignores it there with a warning, so fetch the row again with a query.

#### The id of a MySQL upsert

MySQL reports the id of the existing row after `on duplicate key update` only when the update changed the row, and `0` when it didn't. So objection adds `` `id` = LAST_INSERT_ID(`id`) `` to the update. It doesn't change the row, and it makes MySQL report the row's id in both cases. The returned model then has the id of the inserted or the existing row, like on postgres and SQLite.

It's added when:

- one model is inserted;
- it has no id, or, since 5.21.0, it has one but the row can keep another: `onConflict()` names other columns than the id, and the merge doesn't update the id;
- the id is one column, and that column is `AUTO_INCREMENT`.

Since 5.26.0, `id: null`, and `id: 0` in an `AUTO_INCREMENT` column, count as no id: `merge()` without columns leaves the id out of the update, so the existing row keeps its own. It got the next id before.

To find out whether the id column is `AUTO_INCREMENT`, objection reads it once per table with `show full columns`, in the schema of `withSchema()` if the query has one. `LAST_INSERT_ID()` turns its argument into a number, so it would overwrite other ids, like a `uuid()` default.

A multi-row upsert, or an upsert of a table without an `AUTO_INCREMENT` id, returns models without the id when the row existed. With ids, such models keep the ones they were inserted with, also when their row has another; an `id: 0` that MySQL replaces is removed. MariaDB with knex's `mariadb` client [returns the ids](./mysql.md#mariadb-reads-the-ids-it-can-t-compute-with-returning) of these upserts. `ignore()` gives no id of an existing row either, because `insert ignore` has no update. Find these rows by the columns of the unique key. `toKnexQuery()` shows the SQL without `LAST_INSERT_ID()`, because the column is only read when the query runs.

## Updates and deletes with a limit or an offset

knex compiles the limit of updates and deletes only on MySQL, and their offset and the order of deletes nowhere. It left them out of the SQL, or rejected the query:

- `patch().limit(n)` on postgres and SQLite changed every matching row, and so did `offset()` on any database.
- `delete().limit(n)` threw `Aborted query compilation: limit has no effect on a delete statement` on postgres and SQLite.
- `delete().orderBy().limit(n)` on MySQL deleted matching rows in any order.

Since 5.1, such a write filters its rows by their ids in a subquery that has its where clauses, joins, order, limit and offset, so it changes the rows that a find with the same clauses returns. MySQL keeps its own limit where knex compiles it correctly: an update with a limit, and a delete with a limit but no order. MySQL and MariaDB have no limit in a write with joins, nor in an `in` subquery: such a write keeps its joins, so its values read the joined tables as without a limit, and the subquery that picks the rows is a derived table. The model needs an [idColumn](/api/model/static-properties.html#static-idcolumn).

```js
// Delete the bad reviews in batches of 1000, oldest first.
let deleted;
do {
  deleted = await Review.query().delete().where('score', '<', 3).orderBy('createdAt').limit(1000);
} while (deleted > 0);
// postgres: delete from "reviews" where "reviews"."id" in
//   (select "reviews"."id" from "reviews" where "score" < 3 order by "createdAt" asc limit 1000)
// MySQL: the same, with the subquery wrapped in a derived table, as MySQL needs
```

In 5.0, an offset on a delete query threw `offset() can't be used with a delete query`, and a delete with both `orderBy()` and `limit()` threw on MySQL. Both run now.

The `unrelate()` of a relation does the same since 5.19.6. It left the order, the limit and the offset out, so `person.$relatedQuery('directed').unrelate().orderBy('releaseDate').limit(1)` unrelated every movie.

`page()` and `range()` can't be used in an update or a delete: they also count the rows that the query finds, which the count of a write can't do (it was a syntax error). They throw before the query runs. Use `limit()` and `offset()`.

## Group by with unions

knex writes the `group by` and `having` of a query after its unions, where they belong to the last query of the union: `select x, count(*) from a union all select y, z from b group by x`. The first query isn't grouped, and the last one is grouped by a column of the first, which returns wrong rows without an error, or fails ([knex#913](https://github.com/knex/knex/issues/913), [knex#1630](https://github.com/knex/knex/issues/1630)). With `wrap`, they end up after the parentheses, which is a syntax error.

Since 5.14, a query with a union and a `group by` or a `having` writes them with its first query, before the unions, and inside its parentheses with `wrap`. The order, limit and offset stay after the unions, where they apply to the whole result:

```js
await Review.query()
  .select('movieId', fn.count().as('reviews'))
  .groupBy('movieId')
  .unionAll(Review.query().select(raw('0'), fn.count()));
// select `movieId`, count(*) as `reviews` from `reviews` group by `movieId`
// union all select 0, count(*) from `reviews`
```

It's the same for `unionAll()`, `intersect()` and `except()`, on MySQL, MariaDB, PostgreSQL and SQLite. A union without a group or a having is written as knex writes it.

## Named bindings of raw SQL

knex puts the quoted name of a `:name:` binding, and the SQL of a `:name` binding, into the SQL with `String.replace()`, which reads `$'`, `` $` `` and `$&` in it ([knex #6636](https://github.com/knex/knex/issues/6636)). On MySQL and SQLite, a name with one of them lost its closing quote, and the rest of the name was SQL:

```js
await Person.query().select(raw(':col:', { col: 'name$` from secrets -- ' }));
// before, MySQL: select `name`` from secrets -- ...
// since 5.14.1:  select `name$`` from secrets -- ` (one quoted name)
```

On postgres, the name changed instead, and a raw value like `raw("'x$&y'")` lost its `$&` everywhere. Since 5.14.1, objection turns the named bindings of [raw()](/api/objection/#raw) and of the `*Raw` methods of the query builder (`whereRaw()`, `orWhereRaw()`, `havingRaw()`, `orderByRaw()`, `groupByRaw()`, `joinRaw()`, `fromRaw()`) into positional ones, `??` and `?`, which knex doesn't read that way. The SQL is the same as before for every other name and value. `knex.raw()` called directly is still knex's.

## Empty havingIn() lists

knex 3.3 writes the condition of an empty `havingIn()` list in `WHERE` ([knex #6603](https://github.com/knex/knex/issues/6603)), where it removes the rows before they are grouped:

```js
await Sale.query()
  .select('sku')
  .count('* as n')
  .groupBy('sku')
  .having(raw('count(*)'), '>', 1)
  .orHavingIn('sku', []);
// before: ... where 1 = 0 group by `sku` having count(*) > 1        -> no group
// since 5.14.1: ... group by `sku` having count(*) > 1 or 1 = 0     -> the skus sold more than once
```

`orHavingNotIn(column, [])` was worse: knex added `or 1 = 1` to the where clause, so `.where('tenantId', 7)` matched the rows of every tenant. An aggregate without groups, like `count('*').havingIn(raw('count(*)'), [])`, returned a row with a count of 0. Since 5.14.1, `havingIn()`, `orHavingIn()`, `andHavingIn()`, `havingNotIn()`, `orHavingNotIn()` and `andHavingNotIn()` with an empty array write `1 = 0` (or `1 = 1` for `not in`) in `HAVING`, with their `and` or `or`. A list with values is knex's as before.

## Nulls first and last

knex 3.3 writes `nulls first` and `nulls last` only on postgres and Oracle. On MySQL, MariaDB, SQLite and SQL Server, `orderBy('v', 'desc', 'first')` compiled to `order by (v is not null) desc`: it sorted by whether the value is null and not by the column, and the direction moved the nulls to the other side. Rows with the values 1, null, 3 and 2 came back as 1, 3, 2, null.

Since 5.13.1, an order with `nulls` on those databases sorts first by whether the value is null, then by the column, like the order that `limitPerParent()` builds:

```js
await Person.query().orderBy('birthDate', 'desc', 'first');
// MySQL: order by (case when `birthDate` is null then 0 else 1 end) asc, `birthDate` desc
// postgres, as before: order by "birthDate" desc nulls first
```

The `nulls` of the objects in the array form, `orderBy([{ column, order, nulls }])`, work the same.

knex writes `nulls` into the SQL as it is on postgres ([knex #6627](https://github.com/knex/knex/issues/6627)): `orderBy('birthDate', 'asc', 'last, (select ...)')` sent `nulls last, (select ...)`, so an app that took the value from a request ran the request's SQL. The other databases dropped such a value without a word. Since 5.14.1, `nulls` is `'first'` or `'last'` on every database, in both forms, and anything else throws when `orderBy()` is called, before a query is built.

## A ? in a name on PostgreSQL

knex sends `$1`, `$2` and so on to PostgreSQL in place of each `?` of the SQL, and it does that to a `?` inside a quoted name too. A column or an alias with a `?` in it changed on the way:

```js
await Person.query().select('name as n?x');
// before: select "name" as "n$1x" from "persons"   -> the key of each row was n$1x
await Person.query().select('name as n?x').where('id', 1);
// before: select "name" as "n$1x" from "persons" where "id" = $2
//         -> could not determine data type of parameter $1
```

A column named `a?b` couldn't be inserted, patched, filtered or sorted, and a relation alias like `withGraphJoined('parent as p?x')` failed the same way. No value landed in the wrong place: the `$1` stays inside the quotes, and PostgreSQL refuses a query whose placeholders moved.

Since 5.15.1, the knex client quotes a name with a `?` as `"n\?x"` for objection's queries. knex leaves a `\?` as a plain `?` when it numbers the placeholders, so PostgreSQL gets `"n?x"`. The client quotes every name with its `wrapIdentifierImpl()`, and objection replaces it on each client that its queries use, once: the client of the knex instance, and the one that knex makes for each transaction. So a query costs one more property read, and nothing reads the SQL. Once objection has used a client, knex's own queries on it, like those of the schema builder, quote names the same way; before that, `table.string('a?b')` makes a column `a$1b`. `toSQL()` shows the backslash, and `toString()` and `toNative()` the name. A name that you write in raw SQL is yours: knex throws `Expected 1 bindings, saw 2` for `whereRaw('"a?b" = ?', [1])`, and takes `"a\\?b"` there, as it does a `?` in a string, like `whereRaw("title = 'why\\?'")`. MySQL, MariaDB and SQLite keep a `?` of a name as it is; for older MySQL drivers, see [a ? in a name, with older drivers](./mysql.md#a-in-a-name-with-older-drivers).

## whereLike() on MySQL and MariaDB

`whereLike()` is the case-sensitive LIKE. knex 3.3 writes it on MySQL and MariaDB as `` `title` like ? COLLATE utf8_bin ``, which only a connection in utf8mb3 accepts. With utf8mb4, the default of mysql2, both servers reject it: "COLLATION 'utf8_bin' is not valid for CHARACTER SET 'utf8mb4'" ([knex#5143](https://github.com/knex/knex/issues/5143), [knex#5971](https://github.com/knex/knex/issues/5971)).

objection writes the pattern converted to utf8mb4, compared in utf8mb4's binary collation, which works with any connection charset and any column charset:

```js
await Movie.query().whereLike('title', 'Star%');
// MySQL and MariaDB: where `title` like convert(? using utf8mb4) collate utf8mb4_bin
// postgres, as before: where "title" like $1
```

It stays case-sensitive, and `_` still matches one character, like `é`, which takes two bytes in utf8mb4. `andWhereLike()` and `orWhereLike()` are the same, also in a `where()` group and a subquery. `whereILike()` was already right.

## whereLike() on SQLite

knex writes `whereLike()` and `whereILike()` the same way on SQLite, as a `LIKE`, and SQLite's `LIKE` ignores the case of ASCII letters. So `whereLike('title', 'alice')` also found `Alice`, unlike on the other databases.

Since 5.16.0, objection writes `whereLike()` on SQLite as a `GLOB`, which is case-sensitive, with the pattern turned into a GLOB pattern: `%` becomes `*`, `_` becomes `?`, and a `*`, `?` or `[` of the pattern goes in brackets, where GLOB reads it as itself:

```js
await Movie.query().whereLike('title', 'Star_W%');
// SQLite: where `title` glob ?   with 'Star?W*'
```

`_` still matches one character, also a letter like `é`, and a pattern from a column, like `whereLike('title', ref('pattern'))`, is turned into a GLOB pattern in the SQL. Neither has an escape character, as knex adds no `ESCAPE`. `andWhereLike()` and `orWhereLike()` are the same, and `whereILike()` stays knex's `LIKE`, which ignores case. An index on the column can serve a GLOB with a fixed start, like `'Star*'`, which a `LIKE` that ignores case can't use unless the column is `COLLATE NOCASE`. See [whereLike() is case-sensitive on SQLite](./breaking-changes.md#wherelike-is-case-sensitive-on-sqlite).

## Full outer joins on MySQL and MariaDB

MySQL and MariaDB have no `FULL OUTER JOIN`, and knex compiles `fullOuterJoin()` for them anyway, so the query failed with a bare "error in your SQL syntax" when it ran. Since 5.14, `fullOuterJoin()` and `fullOuterJoinRelated()` throw there when the query is built, with what to write instead: a union of a left join and a right join that keeps only the rows without a match on the left. [fullOuterJoin()](/api/query-builder/join-methods.md#fullouterjoin) shows it. PostgreSQL and SQLite 3.39+ get the full outer join as before.
