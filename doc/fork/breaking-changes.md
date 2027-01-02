# Breaking changes

These changes alter how existing objection 3.1.5 code behaves at runtime. Most of them fix queries that read or changed the wrong rows. For the TypeScript changes, see [TypeScript](./typescript.md).

## Security: JSON field expression keys are escaped

Before, the keys of JSON field expressions (`'column:key'`) went into the SQL without escaping. A key containing `'` allowed SQL injection, and a key containing `?` was read as a binding placeholder ([#2077](https://github.com/Vincit/objection.js/issues/2077)):

```js
// Before: deleted every row.
await Person.query().delete().where(ref("contact:x') or 1=1 --"), 'y');

// Before: exploitable when req.body has a `contact:key` property.
await Person.query().patch(req.body).findById(id);
```

Now the key is a quoted string inside the path, and the query only compares that one key:

```sql
-- postgres
delete from "people" where "contact"#>'{"x'') or 1=1 --"}' = 'y'
```

This affected `ref('col:key')`, `patch({ 'col:key': value })`, `update()`, `onConflict().merge()` and the `whereJson*` methods. Keys are now escaped, and the `whereJsonHas*` and `whereJsonNotObject` helpers send their values as bindings. The SQL for plain keys hasn't changed. Keys containing `,`, `{`, `}`, `"`, whitespace or `NULL` now refer to the actual key instead of being split.

The fork also requires ajv 8.20, which fixes the advisories of ajv and fast-uri.

## An undefined id is an error with `skipUndefined()` too

`skipUndefined()` itself is removed in 5.0, see the [migration guide](/release-notes/migration.md). In 4.x:

With `skipUndefined()`, the `...ById` methods left out their id condition when the id was `undefined`, which is their only condition:

```js
// Before: `delete from "people"`, which deleted every row.
await Person.query().skipUndefined().deleteById(req.params.id);

// Before: `update "people" set "name" = ?`, which changed every row.
await Person.query().skipUndefined().patchAndFetchById(undefined, { name: 'x' });
```

`findById()`, `deleteById()`, `patchAndFetchById()` and `updateAndFetchById()` now throw "undefined was passed to ..." for an undefined id, or an undefined part of a composite id, with or without `skipUndefined()`. `skipUndefined()` still leaves out the other `where` methods' conditions.

## A null id is an error

Since 5.15.0, `findById()`, `deleteById()`, `patchAndFetchById()` and `updateAndFetchById()` throw "null was passed to ..." for a `null` id, or a `null` part of a composite id, like they do for `undefined`. `where id = NULL` matches no row, so an id that a request sent as `null` found nothing, deleted nothing and patched nothing, without a word:

```js
// Before: resolved to undefined. Now: throws "null was passed to findById".
await Person.query().findById(req.body.personId);

// Before: deleted nothing and resolved to 0. Now: throws before any hook runs.
await Person.query().deleteById(null);
```

Code that relied on `undefined` for a `null` id checks the id first. `findByIds()` still leaves out a `null` of its list, as it can't match a row.

## Updates set the columns in your order on MySQL

Since 5.26.0, `patch({ previousScore: ref('score'), score: 5 })` stores the old score in `previousScore` on MySQL and MariaDB, as on the other databases. They set the columns from left to right, and objection wrote the SQL values of a patch after the plain ones, so `previousScore` got the new score.

An update that writes a SQL value before a column that it reads, and needs the new value of that column, has to write the column first: `{ price: 10, total: raw('price * quantity') }`. This order works as before. See [Updates set the columns in your order](./mysql.md#updates-set-the-columns-in-your-order).

## cursorPage() sorts the ids like the last sort column

Since 5.26.0, `orderBy('createdAt', 'desc').cursorPage(20)` sorts by `createdAt desc, id desc`. Before, the ids that [cursorPage()](/api/query-builder/other-methods.md#cursorpage) adds were always ascending, and no usual index has that order: each page read and sorted all the rows that were left, 21.5 instead of 0.4 ms for the first page of 100,000 rows on MySQL 8.4. Rows with the same `createdAt` are in the opposite order now. With an ascending last sort column, nothing changes.

A cursor that a client got from an older version still works, and its pages keep the old order to the end. An older version rejects the cursors of this one with its `InvalidCursor` error when the ids aren't among the `orderBy()` columns, which matters while both versions run.

If you made an index for the old order, like `(createdAt desc, id)`, keep that order with `orderBy('createdAt', 'desc').orderBy('id')`.

## An invalid date is an error with the mariadb driver

Since 5.26.0, a query with an invalid `Date` as a value, like `where('createdAt', '>=', new Date('oops'))`, throws before it is sent when knex uses the `mariadb` driver. Every date was later than it, so a find found every row and a delete deleted them all. An insert or an update with one already failed, in strict mode. Nothing changes with `mysql2`, PostgreSQL and SQLite. See [an invalid date as a value](./mysql.md#an-invalid-date-as-a-value).

## whereLike() is case-sensitive on SQLite

Since 5.16.0, [whereLike()](/api/query-builder/find-methods.md#wherelike) is case-sensitive on SQLite, as on the other databases and as knex documents it. knex wrote it as a `LIKE`, which ignores the case of ASCII letters on SQLite, so `whereLike('name', 'alice%')` also found `Alice`. objection writes a `GLOB` with the same pattern there now. To find a value in any case, use [whereILike()](/api/query-builder/find-methods.md#whereilike):

```js
// before, on SQLite: also Alice
await Person.query().whereLike('name', 'alice%');
// the same rows as before
await Person.query().whereILike('name', 'alice%');
```

See [whereLike() on SQLite](./knex.md#wherelike-on-sqlite).

## fn.now() with more than 3 digits throws on SQLite

Since 5.16.0, `fn.now(precision)` keeps a precision of 1 to 3 on SQLite, like `'2026-11-12 09:30:00.123'` for `fn.now(3)`, and throws for 4 to 6, which SQLite can't give. Before, SQLite dropped any precision and gave whole seconds. `fn.now()` without a precision is `CURRENT_TIMESTAMP` there, to the second, as before:

```js
fn.now(6); // on SQLite: throws "fn.now(6): SQLite keeps at most 3 fractional digits of a time."
fn.now(3); // on SQLite: strftime('%Y-%m-%d %H:%M:%f', 'now')
fn.now(); //  on SQLite: CURRENT_TIMESTAMP, as before
```

See [fn.now()](/api/objection/#fn).

## A limit that isn't a number is an error

knex reads the value of `limit()` and `offset()` with `parseInt()`, and leaves out one that isn't a number with only a warning, "A valid integer must be provided to limit". `page()` and `range()` compute their limit and offset from their arguments, so they lost both:

```js
// Before: `select * from "movies"`, every row, for ?page=abc.
await Movie.query().page(req.query.page, 20);
```

`limit()` and `offset()` now throw "limit(): the limit must be a non-negative integer, got abc." for a value that knex can't read or a negative one, and `page()` and `range()` throw for arguments that aren't counts. What knex reads stays valid: a number, or a string that starts with digits, like the `'2'` of a query string. `offset(null)` still has no offset.

## A join without conditions is an error

Since 5.17, `join()` and its variants throw when their conditions are empty: `{}`, `null`, or a callback that adds none. knex writes the join without an `on`, which MySQL, MariaDB and SQLite run as a cross join, so each row was found once per row of the other table, and a patch or a delete with the join could change every row:

```js
await Movie.query().join('reviews', (join) => {
  // Without a movieId, the callback added no condition.
  if (movieId) {
    join.on('reviews.movieId', 'movies.id');
  }
});
// join(): the join has no conditions, so it would join every row with every row.
```

Use `crossJoin()` to join every row with every row. A table alone still works, as raw SQL like `join(raw('reviews on reviews.movie_id = movies.id'))` can have the conditions.

## A commit that fails rejects

Since 5.17, `trx.commit()` of a transaction from `Model.startTransaction()` or `transaction.start()` rejects when the database fails the commit, as after a lost connection, a conflict in a Galera cluster, or a deferred constraint that doesn't hold. knex's `commit()` resolves then, so the code went on as if the rows were saved:

```js
const trx = await Person.startTransaction();

try {
  await Person.query(trx).insert({ name: 'Ada Brook' });
  await trx.commit();
} catch (err) {
  // Before: not called for a commit that failed.
  await trx.rollback();
  throw err;
}
```

`Person.transaction(callback)` always rejected.

## A PostgreSQL transaction that saved nothing rejects

Since 5.18, a transaction that objection starts rejects when PostgreSQL rolls it back instead of committing it. Since 5.23.0, one of `knex.transaction()` does too, from its first query of a model on. That happens when a query in it failed and the callback caught the error. PostgreSQL saves nothing of the transaction then, and doesn't call that an error:

```js
await Person.transaction(async (trx) => {
  await Person.query(trx).insert({ name: 'Ada Brook' });

  try {
    await Person.query(trx).insert({ id: 1, name: 'Sam Ortiz' });
  } catch (err) {
    // The id 1 exists.
  }
});
// Before: resolved, and Ada Brook wasn't saved.
// Now: rejects with "The transaction was rolled back instead of committed".
```

Run the query that can fail in a nested transaction, see [Going on after a query that failed](/guide/transactions.md#going-on-after-a-query-that-failed). MySQL, MariaDB and SQLite save the rest of the transaction, as before, except after a deadlock on MySQL and MariaDB, see the next section.

## A MySQL transaction that a deadlock ended rejects

Since 5.21.0, a transaction that objection starts on MySQL or MariaDB rejects when the callback caught a deadlock. Since 5.22.0, one of `knex.transaction()` does too, from its first query of a model on. The server rolls back the whole transaction for a deadlock, runs the queries after it outside of any transaction, and calls the commit a success:

```js
await Person.transaction(async (trx) => {
  await Person.query(trx).insert({ name: 'Ada Brook' });

  try {
    await Movie.query(trx).findById(1).patch({ title: 'The Long Night' });
  } catch (err) {
    // A deadlock.
  }

  await Person.query(trx).insert({ name: 'Sam Ortiz' });
});
// Before: resolved. Sam Ortiz was saved, and Ada Brook wasn't.
// Now: the insert of Sam Ortiz rejects with "The query didn't run", and nothing is saved.
```

Let the error reach the transaction, and run it again with [`attempts`](/guide/transactions.md#running-again-after-a-deadlock). The errors that end only their query, like a unique key that exists or a lock wait timeout, change nothing: the transaction can go on, as before.

## Relating a row that isn't there is an error

Since 5.23.0, `upsertGraph()` with `relate` throws a [NotFoundError](/api/types/#class-notfounderror) for an id without a row in a has-many or has-one relation. The foreign key of these relations is in the related row, so there was nothing to write, and no foreign key constraint that could fail:

```js
const graph = await Person.query().upsertGraph(
  { id: 1, directedMovies: [{ id: 999 }] },
  { relate: true },
);
// Before: the graph had movie 999, and nothing was saved.
// Now: NotFoundError: model (id=999) can't be related to model (id=1): it does not exist
```

Run it in a transaction, as the rows before it may be written already. To insert the rows that aren't there, add `insertMissing: true`.

## A where() of relate() applies to every relation

Since 5.25.0, the `where()` clauses of a `relate()` choose the related rows in every relation. Before, only a has-many relation had them, and the others related the row all the same:

```js
const numRelated = await Person.relatedQuery('actedIn')
  .for(5)
  .relate(2)
  .where('movies.studioId', 1);
// Before: 1, also when movie 2 belongs to another studio.
// Now: 0, and nothing is written.
```

The same goes for [filters()](../api/query-builder/other-methods.md#filters), and for the conditions that an `onBuild()` hook adds, of the query or of its context. A filter that leaves the finds alone doesn't stop a `relate()`, which finds the row and doesn't change it. The rows are looked up in a query before the write. A `relate()` without conditions, or with hooks that add none, runs the same statements as before.

## An upsert has the conditions of its query

Since 5.25.0, the `merge()` of an insert with [filters()](../api/query-builder/other-methods.md#filters) only updates the rows of the filters. Before, it updated a row of another tenant too. `merge().where()` works on MySQL and MariaDB now, where it threw. See [merge()](../api/query-builder/mutate-methods.md#merge).

## A graph can't change the id columns of a new row

Since 5.23.0, `insertGraph()` and `upsertGraph()` throw a [ValidationError](/api/types/#class-validationerror) when a new row and its related row in a belongs-to-one relation have different values for a column that is part of the id of the new row, like the `tenantId` of `idColumn = ['tenantId', 'id']`:

```js
await Movie.query().insertGraph(
  { tenantId: 7, id: 3, studio: { tenantId: 8, id: 1 } },
  { relate: true },
);
// Before: movie 3 was inserted for tenant 8.
// Now: ValidationError: ... "tenantId" is part of the id of a Movie, and would change from 7 to 8
```

Leave `tenantId` out of the new row to give it the one of its studio, as before.

## The first insert into a table reads its id column on MySQL

Since 5.24.0, the first insert of a model without its id runs one query more on MySQL and MariaDB, once for each table and knex config:

```sql
show full columns from `movies` where `Field` = 'id'
```

It tells whether the insert id of the driver is the id of the row, which it's not for an id like `DEFAULT (uuid())`: see [Ids that aren't AUTO_INCREMENT](./mysql.md#ids-that-aren-t-auto-increment). The other databases return the id itself. An insert into a table that doesn't exist fails with the same `ER_NO_SUCH_TABLE`, and this query is the one in its message. A test that counts the queries of an insert, or answers them with a fake knex, needs to expect this one.

## Arguments that were left out are errors

Since 5.25.0, three mistakes throw that gave a wrong result without an error:

```js
// Before: `order by` nothing, so the rows came in any order.
// Now: throws "an item of the list is a column, ref(), raw() or an object like { column: ... }".
await Movie.query().orderBy([{ title: 'desc' }]);

// Before: stored {"at":{"_sql":"now()","_args":[],"_as":null}} in the JSON column.
// Now: throws "raw(), ref(), fn() and queries are not run as SQL inside a JSON value".
await Movie.query().insert({ title: 'Dune', metadata: { at: raw('now()') } });

// Before: `score` + 1.
// Now: throws "plus() takes one value, not 2".
await Review.query().select(ref('score').plus(1, 2).as('total'));
```

Write `orderBy([{ column: 'title', order: 'desc' }])`, and for the JSON value `fn.jsonObject({ at: raw('now()') })` on MySQL and MariaDB, or `raw("jsonb_build_object('at', now())")` on PostgreSQL.

`onConflict('id').merge('title')` now updates the `title` alone, like `merge(['title'])`. It updated every column of the insert, as knex does for a string.

## Unknown options are errors

Since 5.25.0, an option that a method doesn't have throws, as it already did in `insertGraph()`, `upsertGraph()`, `explain()` and `over()`. It was left out without an error:

```js
// Before: ran outside of the transaction.
// Now: throws "fetchGraph(): unknown option "trx". The known options: transaction, ...".
await movie.$fetchGraph('actors', { trx });

// Before: used the default isolation level.
// Now: rejects with "objection.transaction: unknown option "isolation"".
await Movie.transaction(callback, { isolation: 'serializable' });

// Before: joined the names with a comma.
// Now: throws "fn.groupConcat(): unknown option "seperator"".
await Movie.query().select(fn.groupConcat('title', { seperator: '; ' }).as('titles'));
```

It's the same for `withGraphFetched()`, `withGraphJoined()`, `joinRelated()`, `timeout()`, `updateMany()`, `patchMany()`, `snakeCaseMappers()`, `knexSnakeCaseMappers()`, and `fn.trim()`, `fn.char()`, `fn.match()` and `fn.jsonValue()`.

A key of a relation mapping that looks like one of objection's throws too. The relation was used without it:

```js
class Movie extends Model {
  static tableName = 'movies';

  static relationMappings = {
    goodReviews: {
      relation: Model.HasManyRelation,
      modelClass: Review,
      // Before: loaded every review.
      // Now: throws `unknown key "fitler". Did you mean "filter"?`.
      fitler: (query) => query.where('score', '>', 8),
      join: { from: 'movies.id', to: 'reviews.movieId' },
    },
  };
}
```

So do `extra` outside of `join.through`, `setNull` outside of `join`, a `beforeInsert` that isn't a function, and a mapping with both `modify` and `filter`, whose `filter` was ignored. Other keys of your own stay allowed.

## `ref()`, `raw()`, `val()` and `fn()` can be used twice

Since 5.25.0, their methods, like `as()`, `castText()`, `filter()`, `over()` and `when()`, return a copy and leave the object as it is. They changed the object and returned it, so a second use got what the first one had set:

```js
const reviews = fn.count();

// Before: both columns were named "bad", and counted the reviews with a score over 8 and under 3: none.
// Now: each column has its own condition and name.
await Review.query().select(
  reviews.filter(ref('score').gt(8)).as('good'),
  reviews.filter(ref('score').lt(3)).as('bad'),
);
```

Code that calls such a method and doesn't use what it returns needs the result now:

```js
let genre = fn.case('genre').else('Other');

for (const [id, name] of Object.entries(names)) {
  // Before: genre.when(id, name);
  genre = genre.when(id, name);
}
```

## `orWhere` no longer escapes the conditions objection adds

Objection adds where clauses of its own: relation owner conditions, relation `filter`/`modify`, id conditions. Before, these were flattened into the same list as your own clauses. Since `and` binds tighter than `or`, an `orWhere` could match the rows of other owners ([#2191](https://github.com/Vincit/objection.js/issues/2191), [#1909](https://github.com/Vincit/objection.js/issues/1909)):

```js
await person.$relatedQuery('directedMovies').where('releaseYear', 2019).orWhere('studioId', 2).delete();
```

```sql
-- Before: deletes every movie of studio 2, whoever directed it.
delete from "movies" where "movies"."directorId" in (1) and "releaseYear" = 2019 or "studioId" = 2

-- Now
delete from "movies" where ("releaseYear" = 2019 or "studioId" = 2) and "movies"."directorId" in (1)
```

Clauses from each source are now wrapped in parentheses whenever a query mixes them. A find puts the owner condition first: `select "movies".* from "movies" where "movies"."directorId" in (1) and ("releaseYear" = 2019 or "studioId" = 2)`. This covers `$relatedQuery()`, the relation `filter`/`modify`, `joinTableModify`, `relate()`, `unrelate()`, `$query()`, `deleteById()`, `patchAndFetchById()`, `updateAndFetchById()` and subqueries of the static `relatedQuery()`. Queries without objection-generated clauses produce the same SQL as before. Since 5.0, a `findById()` or `findByIds()` you call yourself is grouped too. In 4.x, `findById(1).orWhere(...)` still meant "id = 1 or ...":

```js
await Person.query().findById(1).orWhere('name', 'Lia Park');
// 5.0: select "people".* from "people" where "people"."id" = 1 and ("name" = 'Lia Park')
// 4.x: select "people".* from "people" where "people"."id" = 1 or "name" = 'Lia Park'
```

## `for()` is checked

Before, `for()` was ignored on queries that weren't made with the static `relatedQuery()`, and it was silently dropped after write methods ([#2185](https://github.com/Vincit/objection.js/issues/2185)):

```js
// OK: delete from "movies" where "movies"."directorId" in (1)
await Person.relatedQuery('directedMovies').for(1).delete();

// Before: deleted every row in the table. Now rejected.
await Person.query().for(1).delete();

// Before: deleted nothing (delete) or inserted rows with null foreign keys (insert). Now rejected.
await Person.relatedQuery('directedMovies').delete().for(1);
await Person.relatedQuery('directedMovies').insert({ title: 'Paper Moons' }).for(1);
```

The query is rejected before any hooks run, and `toKnexQuery()` throws, so no SQL is generated. The errors are:

- `for() can only be used with queries created using the static relatedQuery() method`, for `for()` on a query that isn't a static `relatedQuery()`.
- `relatedQuery(): for() must be called before delete()`, with the name of the write method, when the write method is called before `for()` or without it. The last two queries above get this error.
- `for() must be called before the write methods (insert, update, patch, delete, relate, unrelate, increment, decrement)`, when `for()` is called again after a write method, as in `relatedQuery('directedMovies').for(1).delete().for(2)`.

## JSON features throw on unsupported databases

JSON field expressions and the `whereJson*` methods work on postgres, [MySQL](./mysql.md#json-field-expressions) and, since 5.14, [SQLite](/api/types/#on-sqlite). On other databases they now throw. Before, they generated invalid SQL.

```js
// SQL Server
await Person.query().where(ref('contact:email'), 'ada@example.com');
// Error: JSON field expressions are only supported on postgres, mysql and sqlite.
// Tried to use "contact:email" with dialect "mssql".
```

On MySQL, the generated `#>` started a comment, which silently dropped the rest of the `where` clause.

## Patching a field of a `NULL` JSON column creates the object

```js
await Person.query()
  .patch({ 'contact:email': 'nina@example.com' })
  .findById(id);
```

If `contact` is `NULL`, it becomes `{ "email": "nina@example.com" }`, or an array if the path starts with an index. This only creates the last key of the path: for `'contact:a.b'`, `a` has to exist already, as `jsonb_set()` and `JSON_SET()` don't create missing parents. Before, the column stayed `NULL` on postgres. The `COALESCE()` provides the empty object:

```sql
-- postgres
update "people" set "contact" = jsonb_set(COALESCE("contact", '{}'::jsonb), '{email}', '"nina@example.com"', true)
where "people"."id" = 5

-- MySQL
update `people` set `contact` = JSON_SET(COALESCE(`contact`, JSON_OBJECT()), '$.email', CAST('"nina@example.com"' AS JSON))
where `people`.`id` = 5

-- postgres, with the key 'contact:[0]'
update "people" set "contact" = jsonb_set(COALESCE("contact", '[]'::jsonb), '{0}', '"nina@example.com"', true)
where "people"."id" = 5
```

## The exported classes are real classes

Before, `Model`, `QueryBuilder`, `Validator` and `AjvValidator` were exported as ES5 constructor functions that inherited from the classes, so that code transpiled to ES5 could extend them. They are now exported as the classes themselves, so `class Person extends Model` and `require(...).Model` are the same class objection uses internally.

Classes can't be called without `new`, so ES5-style subclasses that call the constructor as a function now throw `TypeError: Class constructor Model cannot be invoked without 'new'`:

```js
// Throws now.
function Person() {
  Model.call(this);
}
```

The same goes for `QueryBuilder.call(this, modelClass)`, and for code compiled to that form: TypeScript with `target: "es5"` and Babel 6 (`babel-plugin-transform-es2015-classes`). Use native `class ... extends`, or compile to ES2015 or newer. Current Babel output, which constructs the parent with `Reflect.construct`, keeps working.

A `static init(self, ...args)` method of a `QueryBuilder`, `Validator` or `AjvValidator` subclass is now called when the class is constructed. The wrappers called the `init` of objection's own class and skipped the override. Call `super.init(self, ...args)` in it if you have one.

## Only the package entry can be imported

package.json has an `exports` map, so `require('@abedmurrar/objection')` and `import ... from '@abedmurrar/objection'` are the only entry points. Imports of files inside the package, like `@abedmurrar/objection/lib/utils/...`, which were never documented, now throw `ERR_PACKAGE_PATH_NOT_EXPORTED`. Everything public is exported from the entry.

## Node.js 22 or newer is required

The fork supports the Node.js versions that are still maintained: 22, 24 and 26, and the tests run on all three. Node.js 20 reached its end of life in April 2026. 22 is maintained until April 2027; support for it may be dropped in a minor release after that. Releases 4.0.0 to 4.3.1 required Node.js 24, but ran on 22 as well.

## MySQL 8.0.17 or newer is required

objection.js 3.1.5 didn't say which MySQL versions it supported. The fork is tested on MySQL 8.0, 8.4, 9.7 and 26.10, and its MySQL features (the JSON field expressions, the `whereJson*` methods and the JSON patches) need 8.0.17 or newer. `fn.jsonValue()` needs 8.0.21. MySQL 5.7 reached its end of life in October 2023 and isn't supported.

## knex 3.3 or newer is required

Older versions of knex compile some queries differently, so the queries objection builds depended on the knex version:

- `delete().limit(n)` on MySQL ignores the limit on knex 3.1 and deletes every matching row. knex 3.3 adds the limit, which only MySQL supports for deletes.
- `updateFrom()` with a raw query gets its bindings in the wrong order before knex 3.3.
- knex 3.2 and newer reject a limit on deletes on the databases that don't support it. That includes `page()` and `range()` on a delete query on postgres and SQLite, which used to ignore the limit.

## Graph operations run one query at a time on MySQL

**Undone in 4.2.2:** graph writes on MySQL run up to 4 queries at a time again, like on the other databases. Since 5.21.0, the writes [of a transaction](./mysql.md#writes-of-a-transaction-are-sent-one-at-a-time) are sent one at a time.

From 4.0.0 to 4.2.1, the default [`concurrency`](../api/model/static-properties.md#static-concurrency) of graph writes (`insertGraph()`, `upsertGraph()`, ...) on MySQL was 1, as it is on mssql. Without a transaction, concurrent `upsertGraph()` calls deadlocked. The statements that deadlocked read the join table of a many-to-many relation in a subquery, which locks its rows: the patches of related rows, until 4.1.4, and the deletes of related rows, until 4.2.2. Both now filter the rows by their ids only, since `upsertGraph()` has just fetched them through the relation.

To keep running graph writes one query at a time, set `concurrency` on the model. It then applies to eager loading too:

```js
class BaseModel extends Model {
  static concurrency = 1;
}
```

## Updates and deletes with joins only change the rows the joins match

knex leaves the joins out of updates on every database but MySQL. In objection.js 3.1.5 a patch with joins changed the rows that its where clauses matched without the joined tables on SQLite and postgres, and every row of the table when it had no where clause on a joined table:

```js
// Meant to clear the mentor of the people who directed a movie. On SQLite and
// postgres this ran `update people set mentorId = null`, which cleared everyone's.
await Person.query().patch({ mentorId: null }).joinRelated('directedMovies');
```

Updates with joins on those databases, and deletes with joins on SQLite, where they didn't compile, now filter their rows by their ids in a subquery that has the joins and the where clauses. A model without an [idColumn](/api/model/static-properties.html#static-idcolumn) throws instead. On MySQL and MariaDB, which compile the joins, the columns that an update sets are qualified with its table, so a column of the same name in a joined table, like `name`, isn't ambiguous anymore. A value that reads a joined table, like `patch({ mentorId: ref('actedIn.directorId') })`, works on the other databases too: it's read from a query of the updated row with the joins.

## `select()` applies to the fetch of `patchAndFetch()` and friends

`patchAndFetchById()`, `patchAndFetch()`, `updateAndFetchById()` and `updateAndFetch()` fetched every column, whatever the query selected. The fetch selects what the query selects now, so `patchAndFetchById(2, { mentorId: 1 }).select('id', 'name')` returns `{ id, name, mentorId }`: the selected columns and the values of the patch. Leave out the `select()` to get every column.

## Relations of a query that reads a with()

Since 5.28.0, `joinRelated()` joins the table of the related model also when the query reads a `with()` in `from()`. Before, a relation to the same model was joined with the rows of the `with()`:

```js
const people = await Person.query()
  .with('nominees', Person.query().where('name', 'like', 'N%'))
  .from('nominees')
  .joinRelated('mentor');
```

```sql
-- before: only people whose mentor is a nominee too
select `nominees`.* from `nominees` inner join `nominees` as `mentor` on ...
-- now
select `nominees`.* from `nominees` inner join `people` as `mentor` on ...
```

For the old rows, set the table in a modifier of the relation: `joinRelated('mentor(nominee)').modifiers({ nominee: (query) => query.from('nominees') })`. A view or another table in `from()` is still read for all relations to that model.

## A relation subquery with the name of the query around it is an error

A `relatedQuery()` in another query has the name of its relation. Since 5.28.0, it's an error when the query around it has the same name, like a relation used in itself:

```js
Person.query().whereExists(
  Person.relatedQuery('mentor').whereExists(Person.relatedQuery('mentor').where('name', 'Ada Brook')),
);
```

Before, the inner condition was `mentor.id = mentor.mentorId`, which compares each row with itself, and the query found the wrong rows. Give the inner one another name with `alias('mentor2')`. See [A relation in itself](/recipes/relation-subqueries.md#a-relation-in-itself).

## Bug fixes

- `andWhereJsonNotSupersetOf()` no longer recurses forever.
- `whereIn()`, `whereNotIn()` and `onIn()` with a raw column that has bindings, like `whereIn(fn.lower(ref('name')), names)`, got the wrong bindings: knex compiled the values before the column. See [Joins and model classes](./joins.md#raw-columns-in-wherein).
- Subqueries in join callbacks threw `parentQuery.isUpdate is not a function` on MySQL. See [Joins and model classes](./joins.md#subqueries-in-join-callbacks).
- A required property given as a query property, like `insert({ name: raw('...') })` or `val()`, failed validation.
- `orderBy()` with refs in an array, like `orderBy([ref('name'), ref('birthDate')])`, ordered by `undefined`.
- `Model.ref()` in the `join` of a relation mapping threw "join.from must have format TableName.columnName".
- An insert of a model with `idColumn = null` set the insert id as a property named `"null"` on MySQL, MariaDB and SQLite.
- MySQL: a patch value that is a subquery of the updated table failed with "You can't specify target table ... for update in FROM clause".
- `withGraphJoined()` modifiers that select an aggregate with an alias, like `count('* as n')`, failed, and raw selections that end with an alias and aliased subqueries were left out of the result.
