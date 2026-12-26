# Roadmap

What is planned for `@abedmurrar/objection`, in the order it will be worked on inside each section. Rewritten on 2026-12-25 for 5.13.0, after every item of the first roadmap shipped or was dropped. Every item of that second roadmap shipped in 5.13.0 and 5.14.0 on 2026-12-25 and 2026-12-26. The third roadmap was started on 2026-12-26 after 5.14.1 and shipped by 5.16.1 the same day. The fourth one, below, was started then.

What already shipped is in the [changelog](doc/release-notes/changelog.md).

Where the new items come from: three checks on 2026-12-25 of the features of MySQL 8.0 to 9.x and MariaDB 10.6 to 11.x, PostgreSQL 14 to 18 and SQLite 3.33 to 3.50 against the fork (the notes "Database features missing in the fork" in the research folder), and the items still open in the reports "ORM ideas from other languages" and "ORM lessons from GitHub issues". Each check compiled the SQL of the fork with scripts and no database, except SQLite, which ran in memory. Where an item says that a server rejects some SQL, that comes from the server's manual, not from a run, unless it says so.

The items of the third roadmap came from: the rows of those three checks that hadn't shipped, run again on main after 5.14.1 against SQLite in memory and MySQL 8.4 (reproduced where marked); the comparison with other ORMs of 5.14.0 in [Performance](doc/fork/performance.md#compared-with-other-orms), which shows where the fork is slower than knex or than another ORM; and this week's four knex injections through names and options (fixes 22 to 25), which ask for a sweep of every method that writes a name into the SQL. No issue was opened on Vincit/objection.js since the triage of 2026-11-18, and the knex issues opened since 2026-12-20 are the ones the fork filed and fixes 22 to 25.

The items of the fourth roadmap come from: the open pull requests of knex, for what objection passes on (fixes 30 and 31); the release notes of MikroORM 7.2, whose cursors handle sort keys that are null (fix 32); the graph benchmark on a real MySQL 8.4 (optimizations 13 and 14); and reading how MySQL compares a number with text (docs 3). Fixes 31 and 32 and docs 3 come from reading the code and the manuals. Their pull requests have to show each one with a test on the databases.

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

- `[~]` Fix 30, an object as a value with older MySQL drivers (#387).
- `[~]` Fix 31, a join whose conditions are empty (#388).
- `[~]` Optimization 13, the updates of `upsertGraph()` in batches (#385).

Shipped on 2026-12-25: cancelling queries with an `AbortSignal`, `signal()` in 5.11.0 (#303), `@abedmurrar/objection-optimistic-lock` 1.0.0, an optimistic locking plugin (#305), SQL comment tags, `withSqlTags()` and `sqlTags()` in 5.12.0 (#307), and read replicas, `Model.replicas()`, `usePrimary()` and `withPrimary()` in 5.13.0 (#309).

## Fixes

Fixes 1 to 29 shipped; see the changelog. Fixes 22 to 25 came from the knex issues opened since the last check that pass through objection, and shipped in 5.14.1 (#365 to #368): the `nulls` of `orderBy()`, named bindings of raw SQL, empty `havingIn()` lists, and a `?` in a name with older MySQL drivers. Fixes 26 to 28 came from the rows of the database checks that hadn't shipped, and shipped in 5.16.0 (#375 to #377): `whereJsonObject()`, `whereLike()` and `fn.now(precision)` on SQLite. Fix 29, a `?` in a name on PostgreSQL, was found by Tests 1 and shipped in 5.15.1 (#374); [knex #6632](https://github.com/knex/knex/issues/6632) is knex's open issue about a `?` in a name.

Not reachable through objection: [knex #6629](https://github.com/knex/knex/issues/6629), the directions of knex's `rowNumber()` and `rank()`, which objection's builder doesn't have; the fork's `over()` takes only `asc` and `desc`.

To report to knex, with the maintainer's OK: `orderBy(column, direction, 'first' | 'last')` dropping the sort on the column on MySQL, MariaDB and SQLite, `forShare().skipLocked()` compiling `lock in share mode skip locked` on MySQL, `delete().returning()` giving a count on SQLite, `fullOuterJoin()` compiling on MySQL and MariaDB, `columnInfo(column)` giving every column for a column the table doesn't have, the silent second `onConflict()`, `whereJsonObject()` comparing JSON as text on SQLite, a `?` in a name becoming `$1` on PostgreSQL, and an object as a value in `insert()`, `update()`, `whereIn()` and others with MySQL drivers that write it as SQL.

Known and left as they are, the same as upstream:

- A custom query builder method or a modifier that reads `tableRefFor()` right after the static `relatedQuery()` gets the table name, not the alias, because the alias depends on the later `for()` or on its use as a subquery. `ref(column).model(ModelClass)` resolves the alias when the query is built (documented in #264).
- `upsertGraph()` counts as a find query, so `$afterFind` runs on its results.
- Deleting related rows of a many-to-many relation leaves the join rows to the cascades of the database.

Decided on 2026-12-26: `whereJsonObject()` on MySQL and MariaDB keeps finding objects with more keys. knex compiles `json_contains(column, value)`, so `{ year: 2005 }` finds `{"year":2005,"lang":"fr"}`, which PostgreSQL and SQLite don't. Code can rely on it, and the [find methods](doc/api/query-builder/find-methods.md) page says so.

Planned:

- `[~]` **Fix 30: an object as a value with older MySQL drivers (security).** The `mysql` driver, and mysql2 before 3.17.0, write an object value as `` `key` = value ``, SQL instead of a value, so a JSON body with an object where the code expects a string changes the condition. knex only checks `where()` and `whereRaw()`. In #387.
- `[~]` **Fix 31: a join whose conditions are empty.** `join('reviews', {})`, or a callback that adds no condition, is a cross join on MySQL, MariaDB and SQLite, and a patch or a delete with it can change every row. It throws, in a minor release. In #388.
- `[ ]` **Fix 32: `cursorPage()` skips the rows whose sort column is null.** A page after a cursor asks for `column <= value`, which is never true for null. Where nulls sort last, with `desc` on MySQL, MariaDB and SQLite and with `asc` on PostgreSQL, the rows with a null are on no page, without an error. It only throws when the last row of a page has the null. The docs say that a sort column can't be null, but nothing checks it. The nulls need their place in the order, in the condition and in the cursor. On MySQL, `column <= ? or column is null` is one range of the index. PostgreSQL may not use the index for it, so the plan and the time of a deep page have to stay as they are for columns without nulls. Size: medium. Checked: read in the code.

## Features

Features 1 to 15 shipped; see the changelog.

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

- **Dropping an empty `groupBy([])`** ([knex #6602](https://github.com/knex/knex/pull/6602)). It compiles to `group by` with nothing after it, which every database rejects, so it can't go unnoticed.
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

Optimizations 1 to 5 shipped; see [the SQL cache](doc/fork/performance.md#the-sql-cache) and [Prepared statements](doc/fork/performance.md#prepared-statements). Optimizations 6 to 10 shipped in 5.13.0 and 5.14.0, and Optimization 12, the copies of a graph write that nothing used, in 5.16.1 (#382).

Planned:

- `[~]` **Optimization 13: the updates of `upsertGraph()` in batches.** With the `updateBatchSize` option, the rows that change the same columns of a table share one statement. 70 changed rows took 2.4 ms instead of 8.2 ms on MySQL 8.4. In #385.
- `[ ]` **Optimization 14: loading a relation of 200 or more rows right after a bulk load on MySQL.** Up to 199 values, MySQL looks up each value of an `IN` list in the index to choose its plan. From 200 on (`eq_range_index_dive_limit`), it trusts the statistics of the table, which are old after a bulk load, and can scan the table instead. `bench/in-lists.js` times it by the size of the list, with old and new statistics, and with two ways around it. If they help, they are an option or a recipe, as they are hints in the SQL. Size: small. Checked: idea, with [older numbers](doc/fork/performance.md#batch-size) of the same effect.

Left out: batching the rows of a belongs-to-one relation in `upsertGraph()`. Their updates go through the filter of the relation, so each one is a query of its own.

Tried and dropped, so they aren't tried again:

- **Skipping the tracing check when nobody listens.** Measured on 2026-12-02: between −0.5% and +0.1%, no gain.
- **Folding `first()` into `findById()`.** It would change what `builder.has('first')` and `clear('first')` do on `findById()` queries.
- **A cache of hook masks per class.** It cost more than it saved on queries with few operation classes.
- **A plain-object result mode.** Measured on 2026-12-25: of the 1.04 ms that 1,000 rows took on a mocked database, 66% was `JSON.parse` of the two JSON columns, which plain objects need too. Copying the rows and creating the models was 17%, about 180 ns a row.
- **Prebuilt query handles for `findById()` and relation loads.** Measured on 2026-12-25: a cached `findById()` takes 4.2 µs of objection's time (8.7 µs without the cache), spread so thin that the largest function is 5.5%, against about 100 µs for the query on MySQL. Prepared statements (optimization 5) save more.
- **Fetching relations with a subquery instead of an `IN` list of keys.** Measured on 2026-12-25 on MySQL 8.4: 10% to 12% faster up to 10,000 parents, which the `IN` list fetches in one query, and slower above, where the `IN` lists run 4 at a time (20,000 parents: 90 ms against 51 ms). It also runs the parent query again inside the query of each relation.
- **Joining the to-one relations and fetching the to-many ones.** Measured on 2026-12-25 on MySQL 8.4: slower than both `withGraphFetched()` and `withGraphJoined()`, for one row and for 100, because it still takes 2 round trips and its first query is the larger one. See [Joined or fetched](doc/fork/performance.md#joined-or-fetched).
- **A cheaper lookup in the SQL cache (Optimization 11).** Measured on 2026-12-26 in the benchmark workflow: on a real MySQL 8.4, objection adds 14 to 26 µs to a find or a delete by id of knex, and 2 to 18 µs with `useSqlCache`, on three runners. Nothing in it is special to deletes. Reading the shape of a query by one id without its arrays saved 0.1 to 0.4 µs of a cached query on the mocked database, under 0.5% of the query on MySQL, where it didn't show. The rest of what the mocked benchmarks don't show is the same code running after a wait, up to twice as slow as in a tight loop.
- **A smaller default `maxBatchSize` on MySQL.** Measured on 2026-12-25: batches of 2,500 loaded the children of 10,000 parents in half the time of one batch of 10,000, but only when each batch had its own connection. In a transaction they were about 10% slower. See [Eager loading on MySQL](doc/fork/performance.md#eager-loading-on-mysql).

## Tests

Tests 1, a sweep of every method that writes a name into the SQL, shipped in 5.15.0 (`tests/unit/queryBuilder/hostileNames.js` and `tests/integration/misc/hostileNames.js`).

- `[ ]` **Tests 2: the same sweep for values.** Every method that takes a value gets an object, an array, a nested array, an invalid date, `NaN` and a function, on each driver. Each either throws, or binds the value as a value. Fix 30 found that knex checks two methods out of dozens. Size: small to medium. Checked: idea.

## Docs and recipes

The recipes of the second roadmap shipped; see the [recipes](doc/recipes/README.md).

Docs 1, dates on SQLite, shipped: the [timestamps recipe](doc/recipes/timestamps.md#dates-on-sqlite) shows how SQLite stores a `Date` and a `CURRENT_TIMESTAMP` default, and the two forms to pick from. Docs 2, `RETURNING old.*` and `new.*` on PostgreSQL 18, was in the [returning tricks recipe](doc/recipes/returning-tricks.md#old-and-new-values) already, with a test.

- `[ ]` **Docs 3: a number compared with a text column on MySQL (security).** MySQL and MariaDB turn the text into a number, so `where('resetToken', 0)` finds every token that doesn't start with a digit. A JSON body can send `0` where the code expects a string. The [values and structure](doc/recipes/values-and-structure.md) recipe shows the check of the type, with a test on MySQL. Size: small. Checked: idea.

## Typings

The public types are hand-written in `typings/`, with a check that fails when they and the code drift apart. Since #142, the check also compares the keys of the option types. Argument types and overloads are left to the compile tests in `tests/ts`.

The type of `toJSON()` became recursive in 5.0.0.

## Examples

The projects in [`examples/`](examples) look like real projects that someone could copy as a start, and CI runs each of them against every change. Items 1 to 5 shipped from 5.2.5 to 2026-12-24. Nothing is planned here now.

## Order of work

1. Fix 30, a security fix, in a patch release.
2. Fix 31 and Optimization 13, in a minor release.
3. Fix 32, as it loses rows without an error.
4. Tests 2.
5. Docs 3.
6. Optimization 14, once it's measured.
