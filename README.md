[![Tests](https://github.com/abedmurrar/objection.js/actions/workflows/test.yml/badge.svg)](https://abedmurrar.github.io/objection.js/)
[![Docs](https://img.shields.io/badge/docs-abedmurrar.github.io-blue)](https://abedmurrar.github.io/objection.js/)
[![npm](https://img.shields.io/npm/v/@abedmurrar/objection)](https://www.npmjs.com/package/@abedmurrar/objection)

# @abedmurrar/objection

**A fast, strictly typed SQL ORM for Node.js, built on [knex](https://knexjs.org).** Define your models and relations once, then query them with the full power of SQL: eager loading, graph inserts and upserts, transactions, JSON columns and expressions, with types that know what each query returns.

It started as a fork of objection.js 3.1.5 and keeps its API, so objection.js code runs on it apart from the [breaking changes](https://abedmurrar.github.io/objection.js/fork/breaking-changes), most of which fix queries that read or changed the wrong rows.

```sh
npm install @abedmurrar/objection knex
```

## Why this one

- **Types that know what you loaded.** Relations are inferred from `relationMappings`, query results only contain the relations the query fetched, and relation expressions (as strings or objects, whose `$modify` functions get the related model's query builder), modifier names and `Model.ref()` columns are checked at compile time. See [TypeScript](https://abedmurrar.github.io/objection.js/fork/typescript).
- **Fast.** objection's own work for a query takes 13% to 19% less time than in objection.js 3.1.5, and since 4.1.3 another 10% to 27% fewer CPU instructions; `toJSON()` takes 44% less, validation 55% less, and a validated insert in a new transaction 91% less, with the same SQL and results. On a real MySQL, among the ORMs we measured (objection, sequelize, typeorm, mikro-orm, drizzle-orm) it was the fastest at finding rows and eager loading, and made a nested insert in 33% less time than objection.js 3.1.5 (in the run of 5.19.2); drizzle-orm and typeorm were faster at inserting, updating and deleting a single row. Since 4.2.2, `upsertGraph()` on MySQL takes half the time without a transaction, because graph writes run 4 queries at a time there again. On PostgreSQL, `patchAndFetchById()` and `insertAndFetch()` read the row back in the write itself, about half the time, and a list of ids is one array, `= any(?)`: `findByIds()` of 1,000 ids takes 31% less time. On SQLite, `insertGraph()` inserts 100 rows at a time, so a graph of 200 people with 5 pets each takes 70% less time. `static useSqlCache = true` caches the compiled SQL of plain queries like `findById()`, which then cost 1.2 µs more than knex instead of 4.1 µs, and on MySQL and MariaDB `static usePreparedStatements = true` runs them as prepared statements, 6% to 10% less time for a `findById()`. See [Performance](https://abedmurrar.github.io/objection.js/fork/performance).
- **MySQL and MariaDB as first-class databases**, not only postgres: JSON field expressions, the `whereJson*` methods, batch inserts (with `INSERT ... RETURNING` on MariaDB where the ids can't be computed, and the right ids on a Galera cluster that changes size or a MySQL group that changes its mode), the ids of a `DEFAULT (uuid())`, `returning()` on MariaDB deletes and updates, graph inserts with a batch size you choose (`insertBatchSize`), `whereLike()` that works on a utf8mb4 connection (knex's fails there), a `limit()` in the subquery of a `whereIn()`, and an `fn.*` helper for every MySQL 8.4 function. MySQL 8.0, 8.4, 9.7 and 26.10 and MariaDB 10.6, 11.4 and 13.1 are tested in CI. See [MySQL and MariaDB](https://abedmurrar.github.io/objection.js/fork/mysql).
- **Large results without the memory or the offset.** `for await (const person of Person.query().stream())` yields the models one at a time as the database sends the rows: 200,000 rows on MySQL took 10 MB of heap instead of 48 MB. See [Streaming](https://abedmurrar.github.io/objection.js/recipes/streaming). `cursorPage(20, after)` pages by the sort columns instead of an offset, so the page at row 50,000 took under 1 ms where `page()` took 31 to 69 ms on MySQL and MariaDB. See [Paging](https://abedmurrar.github.io/objection.js/recipes/paging#cursor-pagination). `limitPerParent(3)` in a `withGraphFetched()` modifier loads the first 3 related rows of each parent in one query, instead of all of them: 52 ms instead of 95 ms on MySQL for 100 parents of 500 rows each. See [limitPerParent](https://abedmurrar.github.io/objection.js/api/query-builder/find-methods#limitperparent).
- **Work that waits for the commit.** `trx.afterCommit(() => mailer.sendWelcome(person))` sends the email or queues the job only once the transaction has committed, `trx.afterRollback()` cleans up after a rollback, and the callbacks of a nested transaction are dropped when its savepoint rolls back. See [After commit and after rollback](https://abedmurrar.github.io/objection.js/guide/transactions#after-commit-and-after-rollback).
- **Transactions that end with their block.** `await using trx = await Person.startTransaction()` rolls back when the block ends without a commit, after a `return` or an error too, so no path leaves a transaction open. It also ends a `stream()`. See [Rolling back at the end of a block](https://abedmurrar.github.io/objection.js/guide/transactions#rolling-back-at-the-end-of-a-block).
- **Isolation levels without raw SQL.** `Person.transaction(callback, { isolationLevel: 'serializable' })`, and `readOnly`, in every way to start a transaction, with a clear error where knex would ignore the level, as in a nested transaction, or send SQL that MySQL rejects. See [Setting the isolation level](https://abedmurrar.github.io/objection.js/guide/transactions#setting-the-isolation-level).
- **Transactions that run again after a deadlock.** `Person.transaction(callback, { attempts: 3 })` runs the callback again in a new transaction when MySQL or MariaDB end a deadlock (`ER_LOCK_DEADLOCK`), MariaDB 11.6.2+ finds that another transaction changed the row (`ER_CHECKREAD`), or Postgres a deadlock or a serialization failure. Any other error rejects at once. See [Running again after a deadlock](https://abedmurrar.github.io/objection.js/guide/transactions#running-again-after-a-deadlock).
- **Tracing built in.** Every query is published on Node's `diagnostics_channel` as `objection:query`, with its model, relation and SQL but never its values, so OpenTelemetry and APM tools can trace it without wrapping anything. See [Tracing](https://abedmurrar.github.io/objection.js/recipes/tracing).
- **Queries that say which request ran them.** `withSqlTags({ route: '/movies/:id' }, handler)` adds the tags to every query of the request as an SQL comment in the sqlcommenter format, `select ... /*route='%2Fmovies%2F%3Aid'*/`, so the database's process list and monitoring tools show where a slow query comes from. The tags are percent-encoded, so they can't break out of the comment. See [Tagging queries with the request](https://abedmurrar.github.io/objection.js/recipes/tagging-queries).
- **Reads on replicas, writes on the primary.** `Model.replicas(replica)` sends the queries that only read to read replicas, in turn, and keeps writes, the reads a write starts, locking reads and transactions on the primary. `usePrimary()` and `withPrimary(fn)` read on the primary right after a write, which a replica may not have yet. See [Read replicas](https://abedmurrar.github.io/objection.js/recipes/read-replicas).
- **Queries that stop when nobody waits.** `Person.query().withGraphFetched('movies').signal(controller.signal)` stops when the signal is aborted, like `fetch()`: when the client of a request goes away, or at a deadline with `AbortSignal.timeout(5000)`. A query that waits for a connection stops waiting, a running one is cancelled in the database on MySQL, MariaDB and PostgreSQL, and the queries it would start don't run. See [Cancelling queries](https://abedmurrar.github.io/objection.js/recipes/cancelling-queries).
- **Transactions with a time limit.** `Person.transaction(callback, { signal: AbortSignal.timeout(5000) })` rolls back when the signal is aborted: every query in the transaction gets the signal, and so does its wait for a connection. See [Stopping a transaction](https://abedmurrar.github.io/objection.js/guide/transactions#stopping-a-transaction).
- **Typing mistakes that don't go unnoticed.** A model with `static jsonSchma` was never validated, and a `beforeInsert()` without its `$` never ran. Both emit a Node.js warning, `OBJECTION_MODEL_PROPERTY`, that names the property and the one you may have meant. An option that a method doesn't have, like `$fetchGraph('actors', { trx })`, and a relation mapping with `fitler` throw. See [Mistyped properties](https://abedmurrar.github.io/objection.js/api/model/static-properties#mistyped-properties).
- **A warning for columns and relations that weren't loaded.** After `select('id', 'firstName')`, `person.deletedAt` is `undefined`, and a check of it never finds a deleted account. With `static warnAboutUnloadedProperties = true`, for development and tests, a Node.js warning names the property and the line of your code that reads it. See [warnAboutUnloadedProperties](https://abedmurrar.github.io/objection.js/api/model/static-properties#static-warnaboutunloadedproperties).
- **Pages without repeated or missing rows.** When many rows have the same date, MySQL and MariaDB can sort them in another way for each page: of 35 such rows, `page()` showed 25 different ones on MySQL 8.4. With `static orderPagesById = true`, `page()` and `range()` end their sort with the id, in the direction that the index has already. See [Rows with the same value](https://abedmurrar.github.io/objection.js/recipes/paging#rows-with-the-same-value).
- **A warning for joins that multiply rows.** `withGraphJoined('[directedMovies, actedIn]')` returns a row for each pair of a person's directed movies and acted-in movies, so 10 of each is 100 rows. The query emits a Node.js warning, `OBJECTION_JOINED_TO_MANY`, once, that names the two relations and says how to load them. See [withGraphJoined()](https://abedmurrar.github.io/objection.js/api/query-builder/eager-methods#withgraphjoined).
- **Expressions without raw SQL**, like `Movie.ref('runtimeMinutes').gte(120)`, `fn.count().filter(...)`, `fn.case()`, null-safe comparisons like `isDistinctFrom()`, window functions with frames, like `over({ orderBy: 'releaseYear', rows: [-1, 0] })`, and a JSON array as a table with `fn.jsonTable()`. See [Expressions](https://abedmurrar.github.io/objection.js/fork/expressions). `leftJoinRelated('mentees', { on: { mentees: (join) => join.on('mentees.birthDate', '>', 'people.birthDate') } })` filters the joined rows by their owner's columns and keeps the owners. See [Joins](https://abedmurrar.github.io/objection.js/fork/joins#conditions-on-the-join-of-joinrelated).
- **Foreign keys with a tenant.** `setNull: 'movies.studioId'` in the `join` of a relation makes `unrelate()` and `upsertGraph()` clear only that column of the key `['movies.studioId', 'movies.tenantId']`, so the movie keeps its tenant. See [A tenant in the foreign keys](https://abedmurrar.github.io/objection.js/recipes/composite-keys.html#a-tenant-in-the-foreign-keys).
- **Named filters for every query of a request.** A model declares conditions by name, like ``static filters = { tenant: (query, id) => query.where(`${query.tableRef()}.tenantId`, id) }``, and `Person.query().filters({ tenant: 7 })` applies them to that query and every query it starts: eager loading, joins, `upsertGraph()` reads and writes, and subqueries. Explicit, never on by default. See [Named filters](https://abedmurrar.github.io/objection.js/recipes/named-filters).
- **Trees with their relations.** `Comment.query().whereNull('parentId').withGraphFetched('replies.^.author')` loads whole threads, with the author of every reply on every level, in one query for each level and relation. `^3` stops after three levels, and `allowGraph()` checks what a request may load on each of them. See [Trees and hierarchies](https://abedmurrar.github.io/objection.js/recipes/trees-and-hierarchies).
- **Graph upserts row by row.** `{ id: 2, '#delete': true }` or `'#unrelate': true` in an `upsertGraph()` deletes or unrelates that row, whatever the options say for the rest of the graph, and only if the relation holds it. With `noDelete: true`, a list of only the rows to change is enough. With `updateBatchSize: 500`, the changed rows of a table are updated in one statement instead of one each. See [Deleting or unrelating one row](https://abedmurrar.github.io/objection.js/guide/query-examples#deleting-or-unrelating-one-row).
- **Bulk updates.** `Movie.query().patchMany([{ id: 1, runtimeMinutes: 131 }, { id: 2, title: 'Northern Lights' }])` updates each row by its id with its own values, in one statement with every value bound, and runs the validation and the update hooks of each row: 10,000 rows took 130 ms on MySQL 8.4, where 2,000 `patch()` calls took 320 to 390 ms. See [patchMany()](https://abedmurrar.github.io/objection.js/api/query-builder/mutate-methods#patchmany).
- **Copy rows in one statement.** `Movie.query().insertSelect(['title', 'releaseYear'], query)` runs `insert into movies (title, releaseYear) select ...`, with the columns escaped and the values bound, and resolves to the number of inserted rows. See [insertSelect()](https://abedmurrar.github.io/objection.js/api/query-builder/mutate-methods#insertselect).
- **JSON paths.** `Movie.query().whereJsonPathExists('data', '$.studio.city')` finds the rows with a value at a JSON path, on PostgreSQL (with jsonpath filters), MySQL, MariaDB and SQLite. See [whereJsonPathExists()](https://abedmurrar.github.io/objection.js/api/query-builder/find-methods.html#wherejsonpathexists).
- **Constraint errors as field errors.** `static constraintFields = { users_email_unique: 'email' }` makes a duplicate email a `ValidationError` on `email`, `email: must be unique`, like the model's own validation, on MySQL, MariaDB, PostgreSQL and SQLite. See [constraintFields](https://abedmurrar.github.io/objection.js/api/model/static-properties.html#static-constraintfields).
- **Generated columns that stay out of writes.** `static generatedColumns = ['titleLower']` lists the columns the database computes, like `generated always as (lower(title)) stored`. They're read as usual and never sent by an insert, update, patch or graph write, so `movie.$query().update()` of a fetched movie doesn't fail on MySQL, MariaDB, PostgreSQL or SQLite. See [generatedColumns](https://abedmurrar.github.io/objection.js/api/model/static-properties.html#static-generatedcolumns).
- **Index hints.** `Movie.query().forceIndex('idx_year')` writes `` from `movies` force index (`idx_year`) `` on MySQL and MariaDB, and `useIndex()` and `ignoreIndex()` do the same, in selects, updates and patches, with the model's own select kept. See [forceIndex()](https://abedmurrar.github.io/objection.js/api/query-builder/find-methods.html#forceindex).
- **The plan of a query.** `await Movie.query().where('releaseYear', 1979).explain({ format: 'tree' })` resolves to the rows of the database's `EXPLAIN`, with the values bound, on MySQL, MariaDB, PostgreSQL and SQLite. See [explain()](https://abedmurrar.github.io/objection.js/api/query-builder/other-methods.html#explain).
- **Lateral joins.** `Movie.query().joinLateral(Review.query().whereColumn('reviews.movieId', 'movies.id').limit(2).as('best'))` joins the two best reviews of each movie, on MySQL 8.0.14+ and PostgreSQL, and `leftJoinLateral()` keeps the movies without reviews. See [joinLateral()](https://abedmurrar.github.io/objection.js/api/query-builder/join-methods.html#joinlateral).
- **Settings for one transaction.** `Movie.transaction(callback, { settings: { 'app.tenant_id': 7 } })` sets PostgreSQL settings with `set_config(..., true)` for that transaction only, for row-level security and timeouts. See [Settings for one transaction](https://abedmurrar.github.io/objection.js/guide/transactions.html#settings-for-one-transaction).
- **Immediate transactions on SQLite.** `Movie.transaction(callback, { immediate: true })` starts with `BEGIN IMMEDIATE`, so a transaction that reads and then writes waits for another writer instead of failing with `SQLITE_BUSY`. See [Immediate transactions on SQLite](https://abedmurrar.github.io/objection.js/guide/transactions.html#immediate-transactions-on-sqlite).
- **JSON on SQLite.** Field expressions like `ref('data:a.b')`, patches of `'data:a.b'` and the `whereJson*` methods work on SQLite too, and find the same rows as on postgres and MySQL, and `whereJsonObject()` compares by value there (knex compared the text). See [On SQLite](https://abedmurrar.github.io/objection.js/api/types/#on-sqlite).
- **Safer.** JSON field keys are escaped (in objection.js 3.1.5 they allowed SQL injection), the `nulls` of `orderBy()` is only `first` or `last` (knex writes it into the SQL on PostgreSQL), a `:name:` binding of raw SQL stays a quoted name whatever it holds (knex lets `$'` end it), an empty `orHavingNotIn()` no longer adds `or 1 = 1` to the where clause, a `?` in a name can't take a value into the SQL with older MySQL drivers and stays a `?` on PostgreSQL (knex sent `$1`), an object from a request's JSON can't become SQL with those drivers (`patch({ name: { name: 1, isAdmin: 1 } })` set `isAdmin`), a `null` id in `findById()` or `deleteById()` throws instead of finding nothing, a JSON value like `{ "$isObjectionModel": true }` isn't taken for a model (stored in a JSON column, it broke `toJSON()` for every result with that row), a join whose conditions are empty throws (MySQL and SQLite ran it as a cross join), a `trx.commit()` that the database fails rejects (knex's resolves), and so does a transaction that the database rolled back instead of committing, after a failed query on PostgreSQL or a deadlock on MySQL and MariaDB, `whereLike()` is case-sensitive on SQLite too (knex's `LIKE` ignored case there), `fn.now(3)` keeps its milliseconds on SQLite (it gave whole seconds) and `fn.now(6)` throws there, an `orWhere()` can no longer match the rows of other relation owners, `for()` is no longer silently ignored, many-to-many `unrelate()` and patches only touch the join rows that match their filters, patches and deletes with joins only change the rows the joins match (objection.js 3.1.5 updated every row on SQLite and postgres), a `groupBy()` before a `union()` groups the first query instead of the last one, `insertGraph()` and `upsertGraph()` are strict by default and throw instead of skipping the models and options they don't use, and with [`useAfterFindInGraphs`](https://abedmurrar.github.io/objection.js/api/model/static-properties#static-useafterfindingraphs) the `afterFind()` filters of related models apply to eager loading too. See [Breaking changes](https://abedmurrar.github.io/objection.js/fork/breaking-changes).
- **Modern.** Node.js 22+ (Bun and Deno work too), ES modules and CommonJS from one package, knex 3.3, the knex methods objection didn't have, no lodash and no bluebird, and `npm audit` reports nothing. The source is written in strict TypeScript and compiled with TypeScript 7.
- **Plugins that work.** The community plugins are [checked against this package](https://abedmurrar.github.io/objection.js/guide/plugins), and three plugins are written for it: [@abedmurrar/objection-soft-delete](https://github.com/abedmurrar/objection.js/tree/main/packages/objection-soft-delete) (`delete()` sets `deletedAt`, finds leave the deleted rows out, also in relations, with `withDeleted()`, `restore()` and `hardDelete()`), [@abedmurrar/objection-optimistic-lock](https://github.com/abedmurrar/objection.js/tree/main/packages/objection-optimistic-lock) (every update raises a `version` column, and a write with a stale version rejects with a 409 error instead of overwriting someone else's change) and [objection-datatables](https://github.com/abedmurrar/objection-datatables) (server-side processing for DataTables 3: search, order, paging and relations from one request).

## A quick look

```ts
import { Model, defineRelations } from '@abedmurrar/objection';
import { knex } from 'knex';

Model.knex(knex({ client: 'pg', connection: process.env.DATABASE_URL }));

class Movie extends Model {
  static tableName = 'movies';

  id!: number;
  title!: string;
  directorId!: number;
}

class Person extends Model {
  static tableName = 'people';

  id!: number;
  name!: string;

  static relationMappings = defineRelations(() => ({
    directedMovies: {
      relation: Model.HasManyRelation,
      modelClass: Movie,
      join: { from: 'people.id', to: 'movies.directorId' },
    },
  }));
}

const people = await Person.query().where('name', 'like', 'A%').withGraphFetched('directedMovies');
// The same in object notation, which takes a modifier function too:
// withGraphFetched({ directedMovies: { $modify: (query) => query.orderBy('title') } })

people[0].directedMovies[0].title; // `directedMovies` is in the type because the query loaded it
people[0].name;

// A director and their movies in one insert.
await Person.query().insertGraph({
  name: 'Ada Brook',
  directedMovies: [{ title: 'The Long Night' }],
});
```

## Requirements

| Dependency | Version                                                                                 |
| ---------- | --------------------------------------------------------------------------------------- |
| Node.js    | 22 or newer (22, 24 and 26 are tested)                                                  |
| TypeScript | 5.4 or newer, for the types (tested on 5.4, 5.9, 6.0, 7.0 and 7.1)                         |
| knex       | 3.3 or newer                                                                            |
| MySQL      | 8.0.17 or newer (tested on 8.0, 8.4, 9.7 and 26.10 with `mysql2`; use 3.26.5 or newer, which [fixes SQL injections](https://abedmurrar.github.io/objection.js/fork/mysql#driver-versions-with-security-fixes)) |
| MariaDB    | 10.6 or newer (tested on 10.6, 11.4, 11.8, 12.3 and 13.1 with `mariadb`, and on 10.6 with `mysql2`) |
| SQLite     | 3.35 or newer for batch inserts                                                         |

PostgreSQL is tested on 15 and 19, and SQLite with `sqlite3` and `better-sqlite3`.

## Coming from objection.js

Install the package under the name `objection`, and existing `import { Model } from 'objection'` code keeps working:

```sh
npm install objection@npm:@abedmurrar/objection
```

Then read the [breaking changes](https://abedmurrar.github.io/objection.js/fork/breaking-changes) and the [migration guide](https://abedmurrar.github.io/objection.js/release-notes/migration). Most changes make queries do what they look like they do. The stricter types can flag code that only compiled because the old types were loose; the [TypeScript page](https://abedmurrar.github.io/objection.js/fork/typescript) lists an opt-out for every check.

## Documentation

- [What this package adds](https://abedmurrar.github.io/objection.js/fork/) to objection.js, page by page.
- **[The documentation site](https://abedmurrar.github.io/objection.js/)**: the guide and the API reference for everything else (models, relations, queries, eager loading, graphs, transactions and validation), which come from objection.js.
- **[Find a recipe](https://abedmurrar.github.io/objection.js/recipes/)** by what you want to do: upserts, bulk loads with `COPY` on PostgreSQL, soft deletes, row history on MariaDB, locking and advisory locks, reports and totals with `WITH ROLLUP`, trees, full-text search, fetched or joined relations, rows from JSON arrays, filtering from a request, which values are bound and which become SQL, columns kept out of every response, the database settings that change results, bundling an app, and more, with code that is tested on every database.
- **[Common issues](https://abedmurrar.github.io/objection.js/recipes/common-issues.html)**: results that look like a bug and come from SQL, a driver or the design, like the wrong `id` after a join.
- **[A whole app](https://github.com/abedmurrar/objection.js/tree/main/examples/movies)**: a movie database API on Express 5 and MySQL with the schema of the docs, laid out like a real project, with tests. Run it in a few commands. For a database per tenant, see [examples/tenants](https://github.com/abedmurrar/objection.js/tree/main/examples/tenants), for jobs over a large table, [examples/jobs](https://github.com/abedmurrar/objection.js/tree/main/examples/jobs), for an admin list with the plugins, [examples/admin](https://github.com/abedmurrar/objection.js/tree/main/examples/admin), and for a typed API on Fastify, TypeScript and PostgreSQL, [examples/fastify-ts](https://github.com/abedmurrar/objection.js/tree/main/examples/fastify-ts).
- [Changelog](https://abedmurrar.github.io/objection.js/release-notes/changelog) and [migration guide](https://abedmurrar.github.io/objection.js/release-notes/migration).
- [Contributing](https://abedmurrar.github.io/objection.js/guide/contributing).
- [Roadmap](https://github.com/abedmurrar/objection.js/blob/main/ROADMAP.md): the planned features, optimizations, fixes and breaking changes.

## Security

Report a vulnerability [privately](https://github.com/abedmurrar/objection.js/security/advisories/new), not in an issue. The [published advisories](https://github.com/abedmurrar/objection.js/security/advisories) say which versions have a problem. [SECURITY.md](SECURITY.md) says what helps, and what is for the app to check.

## The approach

Like objection.js, this is less a classic ORM than **a relational query builder**: you work with queries, not with an object graph that hides the SQL.

- You get a declarative way to define models and their relations, the full power of SQL to fetch and change rows, eager loading, graph inserts and upserts, transactions, optional JSON schema validation, and a way to store documents in JSON columns.
- You don't get a query language of its own (the query builder is knex, and `raw()` is there for anything it can't express), or a schema generated from the models: [knex migrations](https://knexjs.org/guide/migrations.html) do that job.

## Credits

This project is built on objection.js by Sami Koskimäki and its many contributors, maintained at Vincit. Its design, its API, most of its code and much of the documentation come from there. Thank you.

Many fixes, and options like `snakeCaseMappers({ preserveJsonKeys: true })` and `noDoubleUnderscores`, are ported from [ditojs/objection](https://github.com/ditojs/objection) by Jürg Lehni and its contributors, with credit in each commit. [Ported from ditojs/objection](https://abedmurrar.github.io/objection.js/fork/dito) lists them.

Released under the MIT license, like objection.js.
