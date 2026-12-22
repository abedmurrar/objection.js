# Roadmap

What is planned for `@abedmurrar/objection`, in the order it will be worked on inside each section. Written on 2026-12-05, updated for 5.0.0.

What already shipped is in the [changelog](doc/release-notes/changelog.md).

## Rules for every item

- **One item, one pull request.** A change to `src/` gets a release when it merges: a patch for a fix or a speed-up, a minor for a feature.
- **Nothing merges without clean CI.** That includes the full suites on Postgres, MySQL, MariaDB and SQLite, the typings, and the `compare-with-main` instruction count, where no scenario may be more than 1% worse.
- **Speed never weakens security.** Bindings, escaping and the security tests stay as they are. A risky speed-up is opt-in.
- **MySQL and MariaDB come first.** The other databases keep working and stay tested.
- **Each fix has a test that fails without it.** Each feature updates the docs and the changelog.
- **Ported work is credited**, in the commit and in [doc/fork/dito.md](doc/fork/dito.md).

How to read the marks:

- `[ ]` planned, `[~]` in a pull request, `[x]` shipped (then it moves to the changelog and leaves this file).
- **Size** is small (a day or less), medium (a few days) or large (a week or more).
- **Checked** says how sure the item is: "reproduced" means a script showed it on the fork, "measured" means there are numbers, "idea" means neither yet.

## In review

| PR | What | Release |
| --- | --- | --- |
| #268 | The where clauses of `onBuild()` hooks are grouped apart from the query's, so `orWhere()` can't bring back soft-deleted rows | patch (5.2.6), then `@abedmurrar/objection-soft-delete` 1.0.3 |
| #259 | The IN lists of eager loading are cached by `useSqlCache`, padded to a few lengths | patch |
| #264 | A `withGraphJoined()` modifier can select the extra columns of a many-to-many join table | patch |
| #265 | `trx.afterCommit()` and `trx.afterRollback()` | minor |
| #266 | Named filters: `static filters` and `query.filters({ tenant: 7 })`, applied to every query a query makes | minor |
| #267 | `patchMany()` and `updateMany()`: many rows, each with its own values, in one statement | minor |

## Optimizations

The goal is the fastest ORM on Node.js. Where the time of a small query goes today, from a CPU profile of `findById()` against a mocked database on 4.9.8:

| Share | Where |
| --- | --- |
| 35% | knex building the SQL |
| 34% | objection, spread thin: its largest single function is 3.3% |
| 11% | `JSON.parse` of the two JSON columns of the row |
| 20% | the benchmark harness, Node.js, garbage collection |

So there is no hot spot of our own left in small queries. The large gain that remained was not building the same SQL again, which `static useSqlCache` (4.12.0) does for plain queries; see [the SQL cache](doc/fork/performance.md#the-sql-cache).

None open. Optimization 4, parsing JSON columns once, shipped in 5.0.0.

Tried and dropped, so they aren't tried again:

- **Skipping the tracing check when nobody listens.** Measured on 2026-12-02: between −0.5% and +0.1%, no gain.
- **Folding `first()` into `findById()`.** It would change what `builder.has('first')` and `clear('first')` do on `findById()` queries.
- **A cache of hook masks per class.** It cost more than it saved on queries with few operation classes.

## Fixes

Bugs that a script reproduced on the fork in the review of the upstream and dito issues (2026-11-18), or later, and that haven't shipped. The numbers stay as they were.

Fix 8, the values of an update with joins that read the joined tables on Postgres and SQLite, shipped in 5.0.1 (#227).

Found on 2026-12-22 by comparing knex 3.3 with the fork (the report "Knex features missing in the fork" in the research folder). Each was checked at run time on the built package, by comparing the SQL that knex would send (no database), or by reading the code where the column says so:

| # | Item | Size | Checked |
| --- | --- | --- | --- |
| 9 | `[ ]` **`insert()` of a query builder**: `insert(Movie.query().select('id'))` writes the builder's private fields as columns, and a function or a knex builder throws an unclear `$setJson` error. Throw a clear error, then maybe support `INSERT ... SELECT`. | small, then medium | reproduced |
| 10 | `[ ]` **`increment()` and `decrement()`**: `increment('a')` type-checks but fails with "Undefined binding(s)"; knex defaults the amount to 1 and takes `increment({ a: 1, b: 2 })`. | small | reproduced |
| 11 | `[ ]` **`timeout()` and `options()` reach only the first query**: not the queries of `insertGraph()`, `upsertGraph()`, the relations of `withGraphFetched()`, the fetch of `insertAndFetch()` or the count of `page()`. So `timeout(ms, { cancel: true })` doesn't bound a graph. | medium | reproduced |
| 12 | `[ ]` **`clear()` takes knex's names**: `clear('order')` and `clear('columns')` do nothing, `clear('join')` leaves `leftJoin()`, `clear('with')` leaves `withRecursive()`. | small | reproduced |
| 13 | `[ ]` **Arguments dropped without an error**: `first('id')` drops the columns, `insert(data, returning)` the second argument, and `stream()` takes no options for the driver (`highWaterMark`, `batchSize`). | small | reproduced |
| 14 | `[ ]` **Typings that differ from knex**: `forUpdate()`, `forShare()`, `forNoKeyUpdate()` and `forKeyShare()` take table names; `connection()` takes a driver connection; `debug()` takes `enabled`; `transaction(knex, callback, config)` takes the config. | small | read in the typings |
| 15 | `[ ]` **Docs**: `queryContext()` says to use `context()`, which never reaches knex's `wrapIdentifier` or `postProcessResponse`; on MySQL, `forNoKeyUpdate()` and `forKeyShare()` crash in knex, `hintComment()` is dropped on writes, and `updateFrom()` fails (use `patch().join()`). | small | reproduced |

Bugs of knex 3.3 found the same way, for an issue or pull request to knex: `whereJsonHasNone()` is broken on every dialect, `forNoKeyUpdate()` and `forKeyShare()` crash on MySQL, hints are dropped on writes, and `FOR UPDATE OF` is dropped on MySQL.

Shipped on 2026-12-20: fix 1, graph writes in the wrong order. It shipped one reproduced case at a time from 4.12.4 (#129) to 4.14.6, and its last two known cases, the rows that a `HasManyRelation` keeps below a row that moves to a new owner, in 4.16.2 (#195). A new case gets a row of its own.

Shipped on 2026-12-19: fix 2, the extra `$beforeUpdate()` (4.12.1); fix 4, field expressions with `pickJsonSchemaProperties` (4.12.10); fix 6, the error for long `withGraphJoined()` aliases says to use `minimize: true` (4.12.3), as the fork already threw instead of letting the database cut them; fix 7, a warning for owner models without the join property (4.12.5). Fix 5, the grouped `findById()`, changes SQL, so it's on the 5.0 branch.

Known and left as they are, the same as upstream:

- A custom query builder method or a modifier that reads `tableRefFor()` right after the static `relatedQuery()` gets the table name, not the alias, because the alias depends on the later `for()` or on its use as a subquery. `ref(column).model(ModelClass)` resolves the alias when the query is built (documented in #264).
- `upsertGraph()` counts as a find query, so `$afterFind` runs on its results.
- Deleting related rows of a many-to-many relation leaves the join rows to the cascades of the database.

## Features

| # | Item | Size | Checked |
| --- | --- | --- | --- |
| 1 | `[ ]` **Isolation levels without `raw()`**: start a transaction at a level, like `Person.transaction.serializable(async (trx) => ...)`, `.repeatableRead()`, `.readCommitted()`, `.readUncommitted()` and `.snapshot()` (SQL Server), with a `readOnly` option, and the same for `startTransaction()` and `transaction(knex, ...)`. The level must be set when the transaction starts, so these are ways to start one, not methods of an open `trx`. knex 3.3 already takes `{ isolationLevel, readOnly }` and sends `SET TRANSACTION ISOLATION LEVEL ...` before `BEGIN` on MySQL, MariaDB and Postgres; objection's `transaction()` and `startTransaction()` don't pass it on today. To decide: a nested transaction is a savepoint and can't change the level, so throw there; SQLite only has serializable (knex ignores the level with a warning), so throw or document; Postgres runs `read uncommitted` as `read committed`; and a helper that retries on serialization errors and deadlocks (Postgres `40001`, MySQL `1213`), which serializable needs. Typings and a transactions guide section with what each level means on MySQL, MariaDB, Postgres, SQLite and SQL Server. | small | idea; knex's support read in its source |
| 2 | `[~]` **`trx.afterCommit()` and `trx.afterRollback()`** (#265): run code only once the data is committed, like sending an email; savepoints keep their callbacks until the outermost commit. | medium | built, in review |
| 3 | `[~]` **Named filters** (#266): `static filters` and `query.filters({ tenant: 7 })`, applied to every query that the query makes: eager loads, joins, relation queries, subqueries and graph writes. Explicit, never a default scope. | large | built, in review |
| 4 | `[~]` **`patchMany()` and `updateMany()`** (#267): many rows, each with its own values, in one `UPDATE ... CASE` statement, with validation and hooks. | medium | built, in review |

Feature 2, the `#delete` and `#unrelate` markers of an upsert graph, shipped in 4.17.0 (#198).

## Typings

The public types are hand-written in `typings/`, with a check that fails when they and the code drift apart. Since #142, the check also compares the keys of the option types. Argument types and overloads are left to the compile tests in `tests/ts`.

The type of `toJSON()` became recursive in 5.0.0.

## Examples

The projects in [`examples/`](examples) are small and old: two Koa APIs from 2015, a one-file script and two plugin samples. They should look like real projects that someone could copy as a start, and stay working.

Shipped in 5.2.5 (#260): item 1, [`examples/movies`](examples/movies), a REST API on Express 5 and MySQL 8.4 with the schema of the docs, and item 5, the `example-movies` CI job that packs this checkout, installs it into the example and runs its tests.

| # | Item | Size | Notes |
| --- | --- | --- | --- |
| 2 | `[ ]` **The layout of a real project** for every new example, as in `examples/movies`: `src/` with `db/` (the knex connection and its configuration), `models/`, `services/` or `routes/`; `migrations/` and `seeds/`; `.env.example`; a `docker-compose.yml` for its database; tests; a README that starts it in a few commands. | medium | Applies to the examples of item 3, each with a CI job like `example-movies`. |
| 3 | `[ ]` **More examples**, each small but complete: a REST API on Express 5 with MySQL; a typed API on Fastify with TypeScript and PostgreSQL; a multi-tenant app with a schema or database per tenant (`bindKnex()`); a job that streams a large table (`stream()`, `cursorPage()`); an admin list with the soft delete and DataTables plugins; the two plugin samples, brought up to date. | large | One pull request per example. MySQL and MariaDB first, as everywhere. |
| 4 | `[ ]` **Replace the old examples**: `koa`, `koa-ts` and `minimal` give way to the projects above. | small | After item 3. |

## Tests and tooling

| # | Item | Size | Notes |
| --- | --- | --- | --- |
| 1 | `[ ]` **Set npm's publishing access** to "Require two-factor authentication and disallow bypass 2fa tokens". Releases use trusted publishing since 4.9.7, and the `NPM_TOKEN` secret is deleted. | small | The owner's step, in the npm settings. |

## Order of work

What gets picked next, across the sections, when nothing else is asked for:

1. Tests and tooling item 1, npm's publishing access: the owner's step.
2. Examples item 1, the movie database, with items 2 and 5.
3. Examples item 3, one example at a time, then item 4.
