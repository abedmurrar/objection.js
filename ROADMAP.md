# Roadmap

What is planned for `@abedmurrar/objection`, in the order it will be worked on inside each section. Rewritten on 2026-12-25 for 5.13.0, after every item of the first roadmap shipped or was dropped. Every item of that second roadmap shipped in 5.13.0 and 5.14.0 on 2026-12-25 and 2026-12-26.

What already shipped is in the [changelog](doc/release-notes/changelog.md).

Where the new items come from: three checks on 2026-12-25 of the features of MySQL 8.0 to 9.x and MariaDB 10.6 to 11.x, PostgreSQL 14 to 18 and SQLite 3.33 to 3.50 against the fork (the notes "Database features missing in the fork" in the research folder), and the items still open in the reports "ORM ideas from other languages" and "ORM lessons from GitHub issues". Each check compiled the SQL of the fork with scripts and no database, except SQLite, which ran in memory. Where an item says that a server rejects some SQL, that comes from the server's manual, not from a run, unless it says so.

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

Nothing.

Shipped on 2026-12-25: cancelling queries with an `AbortSignal`, `signal()` in 5.11.0 (#303), `@abedmurrar/objection-optimistic-lock` 1.0.0, an optimistic locking plugin (#305), SQL comment tags, `withSqlTags()` and `sqlTags()` in 5.12.0 (#307), and read replicas, `Model.replicas()`, `usePrimary()` and `withPrimary()` in 5.13.0 (#309).

## Fixes

Fixes 1 to 21 shipped; see the changelog. The new ones come from the knex issues opened since the last check, which pass through objection, reproduced through objection's API on knex 3.3.0 on 2026-12-26. Security first:

- `[~]` **Fix 22: `orderBy(column, direction, nulls)` writes `nulls` into the SQL on PostgreSQL** ([knex #6627](https://github.com/knex/knex/issues/6627)). `orderBy('sku', 'asc', 'last, (select 1)')` sends `nulls last, (select 1)`: an app that takes the option from a request runs the request's SQL. MySQL, MariaDB and SQLite drop such a value without a word. Accept only `first` and `last` on every database, and throw for anything else, also in the object form of `orderBy()`. Size: small. Checked: reproduced on PostgreSQL 18.
- `[ ]` **Fix 23: a `$` pattern in a `:name:` binding of `raw()` takes the name out of its quotes** ([knex #6636](https://github.com/knex/knex/issues/6636)). knex replaces the binding with `String.replace()`, which reads `$'` and `` $` `` in the quoted name: `raw(':col:', { col: 'sku$`' })` loses the closing quote on MySQL and SQLite and changes the name on PostgreSQL. Turn named bindings into positional `??` and `?` bindings in objection before knex sees them, as positional bindings aren't affected. Size: small. Checked: reproduced on all three.
- `[ ]` **Fix 24: an empty `havingIn()` list lands in `WHERE`** ([knex #6603](https://github.com/knex/knex/issues/6603)). `.having(raw('count(*)'), '>', 1).orHavingIn('sku', [])` sends `where 1 = 0` and returns no group instead of the groups of the first condition. Write the always-false (or, for `havingNotIn()`, always-true) condition in `HAVING`. Size: small. Checked: reproduced on all three.
- `[ ]` **Fix 25: a `?` inside an identifier** ([knex #6632](https://github.com/knex/knex/issues/6632)). knex leaves it in the quoted name, so `toKnexQuery().toString()` puts the first binding inside the name, and the `mysql` driver, which formats the SQL itself, does the same when the query runs: SQL injection when the name and the first value come from a request. mysql2, PostgreSQL and SQLite only fail on the unknown column. Design first: where objection can refuse such a name without a cost for every query. Size: medium. Checked: reproduced in the SQL on all three; the `mysql` driver case from the report.

Not reachable through objection: [knex #6629](https://github.com/knex/knex/issues/6629), the directions of knex's `rowNumber()` and `rank()`, which objection's builder doesn't have; the fork's `over()` takes only `asc` and `desc`.

To report to knex, with the maintainer's OK: `orderBy(column, direction, 'first' | 'last')` dropping the sort on the column on MySQL, MariaDB and SQLite, `forShare().skipLocked()` compiling `lock in share mode skip locked` on MySQL, `delete().returning()` giving a count on SQLite, `fullOuterJoin()` compiling on MySQL and MariaDB, `columnInfo(column)` giving every column for a column the table doesn't have, the silent second `onConflict()`, and `whereJsonObject()` comparing JSON as text on SQLite.

Known and left as they are, the same as upstream:

- A custom query builder method or a modifier that reads `tableRefFor()` right after the static `relatedQuery()` gets the table name, not the alias, because the alias depends on the later `for()` or on its use as a subquery. `ref(column).model(ModelClass)` resolves the alias when the query is built (documented in #264).
- `upsertGraph()` counts as a find query, so `$afterFind` runs on its results.
- Deleting related rows of a many-to-many relation leaves the join rows to the cascades of the database.

To decide, as it changes what upstream code gets:

- `[ ]` **`findById(null)` and `deleteById(null)` run `where id = NULL`**, which matches no row, so `findById(null)` resolves to `undefined` without a word. `undefined` throws already. Throwing for `null` too would catch an id that a request left out, but code that relies on `undefined` would break. Size: small. Checked: reproduced on MySQL 8.4.

## Features

Features 1 to 14 shipped; see the changelog.

Looked at on 2026-12-25 and left out, so they aren't looked at again:

- **`withCount()`.** `Movie.relatedQuery('reviews').count().as('reviewCount')` in a `select()` already does it in one line, as the [relation subqueries recipe](doc/recipes/relation-subqueries.md) shows.
- **Loading relations inside `stream()`.** The [streaming recipe](doc/recipes/streaming.md) shows `fetchGraph()` for each batch in a few lines. Built in, it would deadlock in a transaction, whose one connection the stream holds.
- **A cache of rows.** Only the app knows which tables may be out of date, and for how long, and a cache shared by tenants would leak rows between them. The [Caching lookup tables](doc/recipes/lookup-tables.md) recipe does it in a few lines.
- **An N+1 detector in the library.** The tracing channel and `AsyncLocalStorage` do it in a few lines: the [Finding N+1 queries](doc/recipes/n-plus-one-queries.md) recipe.
- **Named helpers for vector search** (MySQL 9, MariaDB 11.7). `fn('VEC_DISTANCE_COSINE', ...)` works; wait until someone asks.
- **`REPLACE INTO`**: it deletes and inserts the row again, which runs the delete cascades and changes auto-increment ids. `onConflict().merge()` does the update.
- **`LOAD DATA LOCAL INFILE`, PostgreSQL's `LISTEN`**: settings of the driver and the server, and a connection of their own, not queries of a model.
- **`VALUES ROW(...)`, MariaDB's `SET STATEMENT ... FOR`, `INTERSECT ALL`, recursive `SEARCH` and `CYCLE`, `FETCH FIRST ... WITH TIES`, `uuidv7()` helpers, SQLite's JSONB storage**: rare, or other methods already do the same.

Looked at on 2026-12-26 and left out:

- **A recipe for processing every row in batches.** [Cursor pagination](doc/recipes/paging.md#cursor-pagination) and [`examples/jobs`](examples/jobs), which walks 200,000 movies and carries on after a crash, cover it.
- **A page of what objection never does silently.** `undefined` in `where()`, `whereIn()`, `findById()` and `deleteById()` throws, an empty `patch()` throws, and unknown operators throw. [Values and structure](doc/recipes/values-and-structure.md) covers the rest.
- **Throwing for a sort direction other than `asc` or `desc`.** knex sorts ascending for anything but `desc`, which the values and structure recipe documents. Nothing of the direction reaches the SQL.
- **`fn.*` helpers reading a string as a column.** Their arguments are bindings, and `ref()` names a column, as [the MySQL page](doc/fork/mysql.md#fn-helpers-for-mysql-functions) says.

## Optimizations

The goal is the fastest ORM on Node.js. Where the time of a small query goes today, from a CPU profile of `findById()` against a mocked database on 4.9.8:

| Share | Where |
| --- | --- |
| 35% | knex building the SQL |
| 34% | objection, spread thin: its largest single function is 3.3% |
| 11% | `JSON.parse` of the two JSON columns of the row |
| 20% | the benchmark harness, Node.js, garbage collection |

So there is no hot spot of our own left in small queries. The large gain that remained was not building the same SQL again, which `static useSqlCache` (4.12.0) does for plain queries; see [the SQL cache](doc/fork/performance.md#the-sql-cache).

Optimizations 1 to 5 shipped; see [the SQL cache](doc/fork/performance.md#the-sql-cache) and [Prepared statements](doc/fork/performance.md#prepared-statements). Optimizations 6 to 10 shipped in 5.13.0 and 5.14.0.

Tried and dropped, so they aren't tried again:

- **Skipping the tracing check when nobody listens.** Measured on 2026-12-02: between −0.5% and +0.1%, no gain.
- **Folding `first()` into `findById()`.** It would change what `builder.has('first')` and `clear('first')` do on `findById()` queries.
- **A cache of hook masks per class.** It cost more than it saved on queries with few operation classes.
- **A plain-object result mode.** Measured on 2026-12-25: of the 1.04 ms that 1,000 rows took on a mocked database, 66% was `JSON.parse` of the two JSON columns, which plain objects need too. Copying the rows and creating the models was 17%, about 180 ns a row.
- **Prebuilt query handles for `findById()` and relation loads.** Measured on 2026-12-25: a cached `findById()` takes 4.2 µs of objection's time (8.7 µs without the cache), spread so thin that the largest function is 5.5%, against about 100 µs for the query on MySQL. Prepared statements (optimization 5) save more.
- **Fetching relations with a subquery instead of an `IN` list of keys.** Measured on 2026-12-25 on MySQL 8.4: 10% to 12% faster up to 10,000 parents, which the `IN` list fetches in one query, and slower above, where the `IN` lists run 4 at a time (20,000 parents: 90 ms against 51 ms). It also runs the parent query again inside the query of each relation.
- **Joining the to-one relations and fetching the to-many ones.** Measured on 2026-12-25 on MySQL 8.4: slower than both `withGraphFetched()` and `withGraphJoined()`, for one row and for 100, because it still takes 2 round trips and its first query is the larger one. See [Joined or fetched](doc/fork/performance.md#joined-or-fetched).
- **A smaller default `maxBatchSize` on MySQL.** Measured on 2026-12-25: batches of 2,500 loaded the children of 10,000 parents in half the time of one batch of 10,000, but only when each batch had its own connection. In a transaction they were about 10% slower. See [Eager loading on MySQL](doc/fork/performance.md#eager-loading-on-mysql).

## Docs and recipes

The recipes of the second roadmap shipped; see the [recipes](doc/recipes/README.md).

## Typings

The public types are hand-written in `typings/`, with a check that fails when they and the code drift apart. Since #142, the check also compares the keys of the option types. Argument types and overloads are left to the compile tests in `tests/ts`.

The type of `toJSON()` became recursive in 5.0.0.

## Examples

The projects in [`examples/`](examples) look like real projects that someone could copy as a start, and CI runs each of them against every change. Items 1 to 5 shipped from 5.2.5 to 2026-12-24. Nothing is planned here now.

## Order of work

1. Fixes 22, 23 and 24, one pull request each, each with a patch release.
2. Fix 25, after its design.
3. The `findById(null)` decision, which is the maintainer's.
