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

- `[~]` **Read replicas.** `Model.replicas()`, `usePrimary()` and `withPrimary()`: reads on replicas, writes, locking reads and transactions on the primary. Size: medium. Checked: reproduced.

Shipped on 2026-12-25: cancelling queries with an `AbortSignal`, `signal()` in 5.11.0 (#303), `@abedmurrar/objection-optimistic-lock` 1.0.0, an optimistic locking plugin (#305), and SQL comment tags, `withSqlTags()` and `sqlTags()` in 5.12.0 (#307).

## Optimizations

The goal is the fastest ORM on Node.js. Where the time of a small query goes today, from a CPU profile of `findById()` against a mocked database on 4.9.8:

| Share | Where |
| --- | --- |
| 35% | knex building the SQL |
| 34% | objection, spread thin: its largest single function is 3.3% |
| 11% | `JSON.parse` of the two JSON columns of the row |
| 20% | the benchmark harness, Node.js, garbage collection |

So there is no hot spot of our own left in small queries. The large gain that remained was not building the same SQL again, which `static useSqlCache` (4.12.0) does for plain queries; see [the SQL cache](doc/fork/performance.md#the-sql-cache).

Optimization 4, parsing JSON columns once, shipped in 5.0.0, and optimization 5, prepared statements for the queries of the SQL cache on MySQL and MariaDB, shipped in 5.9.0 as `static usePreparedStatements`; see [Prepared statements](doc/fork/performance.md#prepared-statements).

Tried and dropped, so they aren't tried again:

- **Skipping the tracing check when nobody listens.** Measured on 2026-12-02: between −0.5% and +0.1%, no gain.
- **Folding `first()` into `findById()`.** It would change what `builder.has('first')` and `clear('first')` do on `findById()` queries.
- **A cache of hook masks per class.** It cost more than it saved on queries with few operation classes.
- **A plain-object result mode.** Measured on 2026-12-25: of the 1.04 ms that 1,000 rows took on a mocked database, 66% was `JSON.parse` of the two JSON columns, which plain objects need too. Copying the rows and creating the models was 17%, about 180 ns a row.
- **Prebuilt query handles for `findById()` and relation loads.** Measured on 2026-12-25: a cached `findById()` takes 4.2 µs of objection's time (8.7 µs without the cache), spread so thin that the largest function is 5.5%, against about 100 µs for the query on MySQL. Prepared statements (optimization 5) save more.
- **Fetching relations with a subquery instead of an `IN` list of keys.** Measured on 2026-12-25 on MySQL 8.4: 10% to 12% faster up to 10,000 parents, which the `IN` list fetches in one query, and slower above, where the `IN` lists run 4 at a time (20,000 parents: 90 ms against 51 ms). It also runs the parent query again inside the query of each relation.
- **Joining the to-one relations and fetching the to-many ones.** Measured on 2026-12-25 on MySQL 8.4: slower than both `withGraphFetched()` and `withGraphJoined()`, for one row and for 100, because it still takes 2 round trips and its first query is the larger one. See [Joined or fetched](doc/fork/performance.md#joined-or-fetched).
- **A smaller default `maxBatchSize` on MySQL.** Measured on 2026-12-25: batches of 2,500 loaded the children of 10,000 parents in half the time of one batch of 10,000, but only when each batch had its own connection. In a transaction they were about 10% slower. See [Eager loading on MySQL](doc/fork/performance.md#eager-loading-on-mysql).

## Fixes

Bugs that a script reproduced on the fork in the review of the upstream and dito issues (2026-11-18), or later, and that haven't shipped. The numbers stay as they were.

Fix 8, the values of an update with joins that read the joined tables on Postgres and SQLite, shipped in 5.0.1 (#227).

Found on 2026-12-22 by comparing knex 3.3 with the fork (the report "Knex features missing in the fork" in the research folder). Each was checked at run time on the built package, by comparing the SQL that knex would send (no database), or by reading the code where the column says so: Fix 9, `INSERT ... SELECT`, shipped in 5.8.0 (#289) as `insertSelect(columns, query)`; no other fix is open.

Bugs of knex 3.3 found the same way, reported to knex on 2026-12-25: `whereJsonHasNone()` is broken on every dialect ([knex#6639](https://github.com/knex/knex/issues/6639)), hints are dropped on writes ([knex#6640](https://github.com/knex/knex/issues/6640)), `forShare()`, `forNoKeyUpdate()` and `forKeyShare()` compile an array of tables to `of "movies" as "0"` on PostgreSQL, so the fork passes the tables one by one ([knex#6641](https://github.com/knex/knex/issues/6641)), a transaction with both `isolationLevel` and `readOnly` sends `SET TRANSACTION ISOLATION LEVEL serializable READ ONLY` without the comma that MySQL and MariaDB need ([knex#6642](https://github.com/knex/knex/issues/6642)), an unknown `isolationLevel` throws from `knex.transaction(callback, config)` instead of rejecting ([knex#6643](https://github.com/knex/knex/issues/6643)), and `FOR UPDATE OF` is dropped on MySQL ([knex#6644](https://github.com/knex/knex/issues/6644), a question, since MariaDB has no `OF`). `forNoKeyUpdate()` and `forKeyShare()` crashing on MySQL was already reported as [knex#6337](https://github.com/knex/knex/issues/6337).

Shipped on 2026-12-20: fix 1, graph writes in the wrong order. It shipped one reproduced case at a time from 4.12.4 (#129) to 4.14.6, and its last two known cases, the rows that a `HasManyRelation` keeps below a row that moves to a new owner, in 4.16.2 (#195). A new case gets a row of its own.

Shipped on 2026-12-19: fix 2, the extra `$beforeUpdate()` (4.12.1); fix 4, field expressions with `pickJsonSchemaProperties` (4.12.10); fix 6, the error for long `withGraphJoined()` aliases says to use `minimize: true` (4.12.3), as the fork already threw instead of letting the database cut them; fix 7, a warning for owner models without the join property (4.12.5). Fix 5, the grouped `findById()`, changes SQL, so it's on the 5.0 branch.

Known and left as they are, the same as upstream:

- A custom query builder method or a modifier that reads `tableRefFor()` right after the static `relatedQuery()` gets the table name, not the alias, because the alias depends on the later `for()` or on its use as a subquery. `ref(column).model(ModelClass)` resolves the alias when the query is built (documented in #264).
- `upsertGraph()` counts as a find query, so `$afterFind` runs on its results.
- Deleting related rows of a many-to-many relation leaves the join rows to the cascades of the database.

## Features

No feature is planned now.

Looked at on 2026-12-25 and left out, so they aren't looked at again:

- **`withCount()`.** `Movie.relatedQuery('reviews').count().as('reviewCount')` in a `select()` already does it in one line, as the [relation subqueries recipe](doc/recipes/relation-subqueries.md) shows.
- **Loading relations inside `stream()`.** The [streaming recipe](doc/recipes/streaming.md) shows `fetchGraph()` for each batch in a few lines. Built in, it would deadlock in a transaction, whose one connection the stream holds.
- **A cache of rows.** Only the app knows which tables may be out of date, and for how long, and a cache shared by tenants would leak rows between them. The [Caching lookup tables](doc/recipes/lookup-tables.md) recipe does it in a few lines.
- **An N+1 detector in the library.** The tracing channel and `AsyncLocalStorage` do it in a few lines: the [Finding N+1 queries](doc/recipes/n-plus-one-queries.md) recipe.

Feature 3, running a transaction again after a deadlock or a serialization failure, shipped in 5.7.0 (#288): `{ attempts }` in the config of a transaction.

Feature 2, the `#delete` and `#unrelate` markers of an upsert graph, shipped in 4.17.0 (#198).

Feature 1, isolation levels, shipped in 5.6.0: every way to start a transaction takes knex's `{ isolationLevel, readOnly }`.

Shipped on 2026-12-22: `trx.afterCommit()` and `trx.afterRollback()` in 5.4.0 (#265), `patchMany()` and `updateMany()` in 5.3.0 (#267), named filters in 5.5.0 (#266).

## Typings

The public types are hand-written in `typings/`, with a check that fails when they and the code drift apart. Since #142, the check also compares the keys of the option types. Argument types and overloads are left to the compile tests in `tests/ts`.

The type of `toJSON()` became recursive in 5.0.0.

## Examples

The projects in [`examples/`](examples) look like real projects that someone could copy as a start, and CI runs each of them against every change. Nothing is planned here now.

Shipped: item 4, the old `koa`, `koa-ts` and `minimal` examples removed, with the getting started guide pointing at `examples/movies` and `examples/fastify-ts`; and item 3, [`examples/tenants`](examples/tenants), a database for each tenant with `bindKnex()`, [`examples/jobs`](examples/jobs), an export with `stream()` and a resumable batch update with `cursorPage()`, [`examples/admin`](examples/admin), an admin list with the DataTables and soft delete plugins, [`examples/fastify-ts`](examples/fastify-ts), a typed API on Fastify, TypeScript and PostgreSQL, and [`examples/plugin`](examples/plugin), the two plugin samples in one, rewritten, each with its CI job.

Shipped in 5.2.5 (#260): item 1, [`examples/movies`](examples/movies), a REST API on Express 5 and MySQL 8.4 with the schema of the docs, and item 5, the `example-movies` CI job that packs this checkout, installs it into the example and runs its tests.

Item 2, the layout of a real project (`src/`, migrations and seeds, `.env.example`, a `docker-compose.yml`, tests, and a README that starts it in a few commands), is what every app example above has. `examples/plugin` is a library, so it has tests on SQLite in memory instead.

## Order of work

What gets picked next, across the sections, when nothing else is asked for:

Nothing is planned now. The last planned item, optimization 5, shipped in 5.9.0.

The examples, items 1 to 5, shipped from 5.2.5 to 2026-12-24.
