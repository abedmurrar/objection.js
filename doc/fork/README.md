# Fork additions

`@abedmurrar/objection` is a fork of objection.js 3.1.5. This section only documents what the fork adds or changes. For everything else, the [guide](/guide/) and the [API reference](/api/objection/) of this site, which come from objection.js, still apply.

## Installation

```sh
npm install @abedmurrar/objection knex
```

Existing code imports from `'objection'`. To keep those imports working, install the fork under that name:

```sh
npm install objection@npm:@abedmurrar/objection
```

Releases are published under npm's `latest` dist-tag. Prereleases, when there are any, go to `next`.

## Requirements

| Dependency | Requirement                                                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| knex       | 3.3 or newer                                                                                                                          |
| ajv        | 8.20 or newer (comes as a dependency)                                                                                                 |
| MySQL      | 8.0.17 or newer (tested on 8.4 with the `mysql2` driver). MySQL 5.7 and older aren't supported                                        |
| MariaDB    | 10.6 or newer (tested on 10.6, 11.4 and 13.1 with the `mariadb` driver, and on 10.6 with `mysql2`). See [MariaDB](./mysql.md#mariadb) |
| PostgreSQL | Tested on 19 with the `pg` driver                                                                                                     |
| SQLite     | 3.35 or newer for inserts that leave the id to the database, 3.25 or newer for window functions                                       |
| Node.js    | 22 or newer (22, 24 and 26 are tested)                                                                                                |

## What the fork adds

| Page                                      | Summary                                                                                                                                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Breaking changes](./breaking-changes.md) | Security and behaviour fixes that change what queries do: escaped JSON keys, `orWhere` grouping, `for()` checks, unsupported dialects, `NULL` JSON columns, knex 3.3, MySQL graph concurrency, updates and deletes with joins, `select()` in `patchAndFetch()`, `null` ids.                                 |
| [MySQL](./mysql.md)                       | MySQL and MariaDB. JSON field expressions, the `whereJson*` methods, `whereJsonOverlaps()`, MySQL casts, batch inserts (also on SQLite), `INVISIBLE` columns kept out of joined graphs, a `?` in a name and an object as a value checked with older drivers, and an `fn.*` helper for every MySQL 8.4 built-in function.                           |
| [Expressions](./expressions.md)           | `eq()`, `gt()`, `and()`, `plus()`, ... on `ref()`, `val()`, `fn()` and `raw()`. Also `fn.case()`, `fn.exists()`, `fn.excluded()`, filtered aggregates, null-safe comparisons (`isDistinctFrom()`), window functions with `rows` and `range` frames, `fn.now(precision)` with up to 3 digits on SQLite, and `none()`. |
| [Joins and model classes](./joins.md)     | Model classes in place of table names, `Model.ref()` in join callbacks, `onJsonPathEquals()`, conditions on the joins of `joinRelated()` with the `on` option, and fixes for raw columns in `whereIn()` and subqueries in joins.                                                                |
| [Performance](./performance.md)           | Less work per query than objection.js 3.1.5: shared validators for bound classes, a faster deep clone, cached schema checks, faster parsing of joined rows, hooks without promises, batched graph inserts on MySQL and SQLite, `*AndFetch()` in one statement and lists of ids as one array on PostgreSQL, an opt-in cache of the compiled SQL of plain queries, and prepared statements for them on MySQL and MariaDB. With benchmarks, also against other ORMs on MySQL.                                               |
| [knex methods](./knex.md)                 | The knex methods objection didn't have: `andHaving*`, `comment()`, `hintComment()`, `using()`, `finally()` and `or` in joins. How to upsert, case-sensitive `whereLike()` on MySQL, MariaDB and SQLite, the `group by` of queries with unions, full outer joins on MySQL, `nulls` of `orderBy()` checked on every database, named bindings of raw SQL that stay quoted, a `?` in a name kept on PostgreSQL, empty `havingIn()` lists in `HAVING`, and what is left out on purpose.                                                  |
| [Streaming](../recipes/streaming.md)      | `stream()` yields the found models one at a time as the database sends the rows, with flat memory, on MySQL, MariaDB and PostgreSQL.                                                                                            |
| [Cursor pagination](../recipes/paging.md#cursor-pagination) | `cursorPage(limit, after)` pages by the sort columns instead of an offset, with no count query, and stays fast deep into the result. Rows whose sort column is `null` are on the pages too. Invalid cursors are rejected with a 400 `ValidationError`.                                  |
| [The first related rows of each parent](../api/query-builder/find-methods.md#limitperparent) | `limitPerParent(n)` in a query of a relation loads the first `n` related rows of each owner, in one query with `row_number()`, where `limit(n)` limits the rows of all owners together. |
| [Tagging queries with the request](../recipes/tagging-queries.md) | `withSqlTags(tags, fn)` and `sqlTags(tags)` add tags to the SQL of queries, and of the queries they start, as a comment in the sqlcommenter format: `select ... /*route='%2Fmovies'*/`. Percent-encoded, so a tag can't end the comment or make it SQL that MySQL runs. |
| [Read replicas](../recipes/read-replicas.md) | `Model.replicas(knexes)` runs the queries that only read on read replicas, in turn, and the rest on the primary: writes and the queries they start, locking reads, transactions. `usePrimary()` and `withPrimary(fn)` for reads right after a write. |
| [Cancelling queries](../recipes/cancelling-queries.md) | `signal(abortSignal)` stops a query and the queries it starts when the signal is aborted, and rejects with its reason. A query that waits for a connection stops waiting, and a running one is cancelled in the database on MySQL, MariaDB and PostgreSQL. For requests whose client went away, and deadlines with `AbortSignal.timeout()`. |
| [Joined to-many warning](../api/query-builder/eager-methods.md#withgraphjoined) | `withGraphJoined()` warns, once, when it joins two to-many relations side by side, like `[directedMovies, actedIn]`, which multiplies the rows. A Node.js process warning with the code `OBJECTION_JOINED_TO_MANY`, which `--disable-warning` turns off. |
| [Migrations while the app runs](../api/model/static-methods.md#static-fetchtablemetadata) | `withGraphJoined()` looks the columns of a table up again after a query failed because a migration dropped or renamed one (since 5.18). Before, every such query failed until the process restarted. |
| [Bulk updates](../api/query-builder/mutate-methods.md#patchmany) | `patchMany(rows)` and `updateMany(rows)` update each row of a list by its id with its own values, in one `update ... set col = case id when ? then ? ... end` statement per 500 rows, with the validation and the update hooks of each row. |
| [Copying rows](../api/query-builder/mutate-methods.md#insertselect) | `insertSelect(columns, query)` inserts the rows of a query, a knex query or a `raw()` in one `insert into table (columns) select ...`, with the columns escaped as identifiers and the values bound, and resolves to the number of rows on MySQL, MariaDB, Postgres and SQLite. No hooks, validation or models. It throws on `$query()`, relation queries, and with `from()`, `table()` or `into()`. |
| [JSON paths](../api/query-builder/find-methods.md#wherejsonpathexists) | `whereJsonPathExists(column, path)` finds the rows with a value at a JSON path, on PostgreSQL, MySQL, MariaDB and SQLite, and `whereJsonPath(column, path, '=', null)` the rows without one |
| [Constraint errors as field errors](../api/model/static-properties.md#static-constraintfields) | `static constraintFields` makes violations of named unique, foreign key and check constraints a `ValidationError` on the model's fields |
| [Generated columns](../api/model/static-properties.md#static-generatedcolumns) | `static generatedColumns` lists the columns the database computes, like `generated always as (...) stored`: read as usual, and left out of every insert, update, patch, upsert and graph write, which the databases reject |
| [Index hints](../api/query-builder/find-methods.md#forceindex) | `forceIndex()`, `useIndex()` and `ignoreIndex()` write MySQL and MariaDB index hints after the table and its alias, in selects, updates and patches, and keep the model's own select |
| [Query plans](../api/query-builder/other-methods.md#explain) | `explain(options)` resolves to the rows of the database's `EXPLAIN` of a query, with the values bound, with `analyze` and the database's formats |
| [Lateral joins](../api/query-builder/join-methods.md#joinlateral) | `joinLateral(subquery, on)` and `leftJoinLateral()` join a subquery that reads the columns of the rows before it, on MySQL 8.0.14+ and PostgreSQL |
| [Transaction settings](../guide/transactions.md#settings-for-one-transaction) | `{ settings: { 'app.tenant_id': 7 } }` in the config of a transaction sets PostgreSQL settings with `set_config(name, value, true)`, for that transaction only |
| [Immediate transactions on SQLite](../guide/transactions.md#immediate-transactions-on-sqlite) | `{ immediate: true }` in the config of a transaction starts it with `BEGIN IMMEDIATE` on SQLite, which takes the write lock at once: a transaction that reads and then writes waits for another writer instead of failing with `SQLITE_BUSY` |
| [JSON on SQLite](../api/types/#on-sqlite) | Field expressions, their patches and the `whereJson*` methods on SQLite, with `json_extract()`, `json_set()`, `json_type()` and `json_each()` |
| [After commit and after rollback](../guide/transactions.md#after-commit-and-after-rollback) | `trx.afterCommit()` and `trx.afterRollback()` run callbacks once the transaction has committed or rolled back, like sending an email or queueing a job. Nested transactions keep theirs until the outermost commit, and drop them when their savepoint rolls back. `transaction.afterCommit(trxOrKnex, callback)` works with any knex transaction. |
| [Isolation levels](../guide/transactions.md#setting-the-isolation-level) | Every way to start a transaction takes knex's `{ isolationLevel, readOnly }`, like `Person.transaction(callback, { isolationLevel: 'serializable' })`. A level on a nested transaction, `'snapshot'` outside SQL Server, and both options at once on MySQL throw instead of being ignored or sent as SQL that fails. |
| [Running again after a deadlock](../guide/transactions.md#running-again-after-a-deadlock) | `{ attempts: 3 }` in the config of `Person.transaction()` and the other ways to run a callback: after a deadlock (`ER_LOCK_DEADLOCK` on MySQL and MariaDB, `40P01` on Postgres), a serialization failure (`40001`) or a write conflict on MariaDB 11.6.2+ (`ER_CHECKREAD`, since 5.18.1), the callback runs again in a new transaction. Other errors, and the conflict of the last attempt, reject. `startTransaction()` and a transaction in a transaction reject `attempts`, as there's no callback to run again or the outer transaction was rolled back too. |
| [Named filters](../recipes/named-filters.md) | `static filters` and `filters({ tenant: 7 })`: named conditions that apply to a query and every query it starts, eager loading, joins, graph reads and writes and subqueries, for each model class that declares them. Never on by default. |
| [Tracing](../recipes/tracing.md)          | Every query is published on the `objection:query` tracing channel of `node:diagnostics_channel`, with its model, relation and SQL but not its values, for OpenTelemetry and APM tools.                                           |
| [Ported from ditojs/objection](./dito.md) | Fixes and options ported from Jürg Lehni's fork, which publishes the `objection` package, like `snakeCaseMappers({ preserveJsonKeys: true })` and `noDoubleUnderscores`, with links to the original commits.                                                                                                              |
| [Plugins](../guide/plugins.md)            | `@abedmurrar/objection-soft-delete`, a soft delete plugin with `withDeleted()`, `onlyDeleted()`, `restore()` and `hardDelete()`; `@abedmurrar/objection-optimistic-lock`, a version column that makes a write with a stale version reject with a 409 error; `objection-datatables`, server-side processing for DataTables 3; and which community plugins work with this package. |
| [TypeScript](./typescript.md)             | Relations inferred from `relationMappings`, results that only contain loaded relations, checked relation expressions in string and object notation (with typed `$modify` functions), modifiers and `Model.ref()` columns, typed `fn`/`ref` results, and a simpler custom query builder setup. |

## Compared with objection.js 3.1.5

Every pull request is checked against objection.js 3.1.5: the [benchmark scenarios](https://github.com/abedmurrar/objection.js/tree/main/bench#compared-with-objectionjs-315) run on both on postgres, MySQL and SQLite, and the SQL, the bindings and the returned models are compared. Finds, `findById()`, eager loading with `withGraphFetched()` and `withGraphJoined()`, deletes, `toJSON()`, validation and transactions generate the same SQL and results as 3.1.5. The scenarios that differ, on purpose:

- **`orWhere()` through a relation** is grouped, so it can't match the rows of other owners. See [`orWhere` no longer escapes the conditions objection adds](./breaking-changes.md#orwhere-no-longer-escapes-the-conditions-objection-adds).
- **Batch inserts** (`insert([...])`) work on MySQL and SQLite, where 3.1.5 throws. `insertGraph()` and `upsertGraph()` on MySQL, and since 5.14 on SQLite, insert the new rows of a table together, instead of one query per row, 100 rows per insert or as many as the `insertBatchSize` option says. On MariaDB, the batches whose ids can't be computed read them with `INSERT ... RETURNING`. The ids stay right when a node joins or leaves a Galera cluster (since 5.18). See [batch inserts](./mysql.md#batch-inserts).
- **Batch updates in graphs** are new: `upsertGraph(graph, { updateBatchSize: 500 })` updates the changed rows of a table in one statement, instead of one query per row, which stays the default. See [the batch size of graph updates](./mysql.md#the-batch-size-of-graph-updates).
- **Strict graph writes** are new: `insertGraph()` and `upsertGraph()` throw instead of skipping the models and options they don't write. It's the default since 5.0; 4.15.0 added it as `strict: true`, and `strict: false` turns it off. See [strict graph writes](../guide/query-examples.md#strict-graph-writes).
- **Row markers** are new: `'#delete': true` or `'#unrelate': true` on a model of an `upsertGraph()` deletes or unrelates its row, whatever the options say for the rest of the graph, and only if the relation holds it. See [deleting or unrelating one row](../guide/query-examples.md#deleting-or-unrelating-one-row).
- **A `null` id** in `findById()`, `deleteById()`, `patchAndFetchById()` and `updateAndFetchById()` throws, where 3.1.5 finds, deletes or patches nothing. See [A null id is an error](./breaking-changes.md#a-null-id-is-an-error).
- **Expression methods** like `ref('age').gte(18)` are new. See [expressions](./expressions.md#expression-methods).

A difference that isn't on this list fails the check.

The [changelog](../release-notes/changelog.md) lists each change per release. The [migration guide](../release-notes/migration.md) has before and after examples for upgrading TypeScript code.
