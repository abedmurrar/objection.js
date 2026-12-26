# Roadmap

What is planned for `@abedmurrar/objection`, in the order it will be worked on inside each section. Rewritten on 2026-12-25 for 5.13.0, after every item of the first roadmap shipped or was dropped. Every item of that second roadmap shipped in 5.13.0 and 5.14.0 on 2026-12-25 and 2026-12-26. The third roadmap, below, was started on 2026-12-26 after 5.14.1.

What already shipped is in the [changelog](doc/release-notes/changelog.md).

Where the new items come from: three checks on 2026-12-25 of the features of MySQL 8.0 to 9.x and MariaDB 10.6 to 11.x, PostgreSQL 14 to 18 and SQLite 3.33 to 3.50 against the fork (the notes "Database features missing in the fork" in the research folder), and the items still open in the reports "ORM ideas from other languages" and "ORM lessons from GitHub issues". Each check compiled the SQL of the fork with scripts and no database, except SQLite, which ran in memory. Where an item says that a server rejects some SQL, that comes from the server's manual, not from a run, unless it says so.

The items of the third roadmap come from: the rows of those three checks that hadn't shipped, run again on main after 5.14.1 against SQLite in memory and MySQL 8.4 (reproduced where marked); the comparison with other ORMs of 5.14.0 in [Performance](doc/fork/performance.md#compared-with-other-orms), which shows where the fork is slower than knex or than another ORM; and this week's four knex injections through names and options (fixes 22 to 25), which ask for a sweep of every method that writes a name into the SQL. No issue was opened on Vincit/objection.js since the triage of 2026-11-18, and the knex issues opened since 2026-12-20 are the ones the fork filed and fixes 22 to 25.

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

Fixes 1 to 25 shipped; see the changelog. Fixes 22 to 25 came from the knex issues opened since the last check that pass through objection, and shipped in 5.14.1 (#365 to #368): the `nulls` of `orderBy()`, named bindings of raw SQL, empty `havingIn()` lists, and a `?` in a name with older MySQL drivers.

Not reachable through objection: [knex #6629](https://github.com/knex/knex/issues/6629), the directions of knex's `rowNumber()` and `rank()`, which objection's builder doesn't have; the fork's `over()` takes only `asc` and `desc`.

To report to knex, with the maintainer's OK: `orderBy(column, direction, 'first' | 'last')` dropping the sort on the column on MySQL, MariaDB and SQLite, `forShare().skipLocked()` compiling `lock in share mode skip locked` on MySQL, `delete().returning()` giving a count on SQLite, `fullOuterJoin()` compiling on MySQL and MariaDB, `columnInfo(column)` giving every column for a column the table doesn't have, the silent second `onConflict()`, `whereJsonObject()` comparing JSON as text on SQLite, and a `?` in a name becoming `$1` on PostgreSQL.

New fixes, from the rows of the database checks that hadn't shipped, reproduced on main after 5.14.1:

- `[~]` **Fix 26: `whereJsonObject()` on SQLite compares the JSON as text.** In review: it compares by value there, as postgres does with `jsonb`, so every row that matched before still matches. knex compiles `` `meta` = '{"year":2005,"lang":"fr"}' ``, so a stored object with its keys in another order doesn't match, without an error. MySQL compiles `json_contains()`, which matches. Throw on SQLite with a pointer to the methods that work, or compare key by key with `json_extract()`; decide in the pull request. Size: small. Checked: reproduced on SQLite 3.50.
- `[~]` **Fix 27: `whereLike()` ignores case on SQLite.** In review: a `GLOB` with the pattern turned into a GLOB pattern, in a minor release with a Behaviour changes entry, as the fork documented the old results. knex compiles `whereLike()` and `whereILike()` to the same `like`, and SQLite's `LIKE` ignores the case of ASCII letters, so `whereLike('name', 'a')` matches `'A'`. MySQL compiles a binary collation and doesn't. Compile `glob` with the pattern translated and escaped, or `like` with `instr()`, so that `whereLike()` is case-sensitive on every database. Size: small to medium. Checked: reproduced on SQLite and MySQL 8.4.
- `[~]` **Fix 28: `fn.now(precision)` drops the precision on SQLite.** In review: a precision of 1 to 3 is kept, 4 to 6 throws, and `fn.now()` stays whole seconds, in a minor release with a Behaviour changes entry. It compiles `CURRENT_TIMESTAMP`, in whole seconds, while MySQL compiles `CURRENT_TIMESTAMP(3)`. Compile `strftime('%Y-%m-%d %H:%M:%f', 'now')` for a precision of 1 to 3, and throw above 3, which SQLite can't give. Size: small. Checked: reproduced on SQLite.

- `[~]` **Fix 29: a `?` in a name becomes `$1` on PostgreSQL.** In review: the knex client quotes a name with a `?` as `"a\?b"`, which knex sends as `"a?b"`. knex numbers every `?` of the SQL before it sends it, also one inside a quoted name, so `select('name as a?b')` gives the key `a$1b`, and with a `where` the query fails with `could not determine data type of parameter $1`. The schema builder does the same, so `table.string('a?b')` makes a column `a$1b`. It fails safely: the `$1` stays inside the quotes, and a shifted placeholder makes PostgreSQL refuse the query, so no value lands in the wrong place. Leave the `?` of a name alone when knex numbers the placeholders, and report it to knex. Size: small to medium. Checked: reproduced on PostgreSQL 18.6 with knex 3.3.0, found by Tests 1.

Known and left as they are, the same as upstream:

- A custom query builder method or a modifier that reads `tableRefFor()` right after the static `relatedQuery()` gets the table name, not the alias, because the alias depends on the later `for()` or on its use as a subquery. `ref(column).model(ModelClass)` resolves the alias when the query is built (documented in #264).
- `upsertGraph()` counts as a find query, so `$afterFind` runs on its results.
- Deleting related rows of a many-to-many relation leaves the join rows to the cascades of the database.

To decide, as it changes what upstream code gets:

- `[ ]` **`whereJsonObject()` on MySQL and MariaDB finds objects with more keys.** knex compiles `json_contains(column, value)`, so `whereJsonObject('meta', { year: 2005 })` finds `{"year":2005,"lang":"fr"}`, which postgres and SQLite don't. `column = cast(? as json)` compares by value on MySQL and MariaDB, like the others, but code that relies on the containment would find fewer rows. Size: small. Checked: run on MySQL 8.4, PostgreSQL 18.6 and SQLite on 2026-12-26.

- `[~]` **`findById(null)` and `deleteById(null)` run `where id = NULL`**, which matches no row, so `findById(null)` resolves to `undefined` without a word. `undefined` throws already. Throwing for `null` too would catch an id that a request left out, but code that relies on `undefined` would break. Size: small. Checked: reproduced on MySQL 8.4. Decided on 2026-12-26: it throws, in a minor release with a Behaviour changes entry.

## Features

Features 1 to 14 shipped; see the changelog.

- `[~]` **Feature 15: immediate transactions on SQLite.** In review: `{ immediate: true }`. knex always sends `BEGIN`, a deferred transaction. One that reads and then writes fails with `SQLITE_BUSY` when another connection wrote in between, and waiting doesn't help. `BEGIN IMMEDIATE` takes the write lock at the start. An option of `transaction()`, like `{ immediate: true }`, next to `isolationLevel` and `attempts`; check first how knex lets the first statement change. Size: medium. Checked: read in knex's `sqlite-transaction.js`, not run.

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

From the comparison of 5.14.0 with other ORMs:

- `[ ]` **Optimization 11: a delete by id with the SQL cache.** On a GitHub runner with MySQL 8.4, a find by id takes 194.2 µs against knex's 176.6 µs, and 178.1 µs with `useSqlCache`, so the cache closes that gap. A delete by id takes 169.2 µs against 147.5 µs, and still 162.5 µs with the cache, though it sends the same statement: find what a cached delete does that a cached find doesn't. The rest of the time that the mocked benchmarks don't show is the same code running after a wait, about twice as slow as in a tight loop (`bench/cold.js`). Size: small. Checked: `bench/real-db.js` in the benchmark workflow, 2026-12-26.
- `[ ]` **Optimization 12: `insertGraph()` of a small graph.** A person with 2 pets with 2 toys each, in a transaction, takes 1.14 ms on a GitHub runner with MySQL 8.4, against 0.86 to 0.97 ms for knex with the same 3 inserts. objection's own functions take 130 µs of it, spread thinly: none of them takes more than 5 µs of its own. Fewer steps per insert would help more than a faster function. Size: medium. Checked: `bench/graph.js` in the benchmark workflow, with a CPU profile, 2026-12-26.

Tried and dropped, so they aren't tried again:

- **Skipping the tracing check when nobody listens.** Measured on 2026-12-02: between −0.5% and +0.1%, no gain.
- **Folding `first()` into `findById()`.** It would change what `builder.has('first')` and `clear('first')` do on `findById()` queries.
- **A cache of hook masks per class.** It cost more than it saved on queries with few operation classes.
- **A plain-object result mode.** Measured on 2026-12-25: of the 1.04 ms that 1,000 rows took on a mocked database, 66% was `JSON.parse` of the two JSON columns, which plain objects need too. Copying the rows and creating the models was 17%, about 180 ns a row.
- **Prebuilt query handles for `findById()` and relation loads.** Measured on 2026-12-25: a cached `findById()` takes 4.2 µs of objection's time (8.7 µs without the cache), spread so thin that the largest function is 5.5%, against about 100 µs for the query on MySQL. Prepared statements (optimization 5) save more.
- **Fetching relations with a subquery instead of an `IN` list of keys.** Measured on 2026-12-25 on MySQL 8.4: 10% to 12% faster up to 10,000 parents, which the `IN` list fetches in one query, and slower above, where the `IN` lists run 4 at a time (20,000 parents: 90 ms against 51 ms). It also runs the parent query again inside the query of each relation.
- **Joining the to-one relations and fetching the to-many ones.** Measured on 2026-12-25 on MySQL 8.4: slower than both `withGraphFetched()` and `withGraphJoined()`, for one row and for 100, because it still takes 2 round trips and its first query is the larger one. See [Joined or fetched](doc/fork/performance.md#joined-or-fetched).
- **A smaller default `maxBatchSize` on MySQL.** Measured on 2026-12-25: batches of 2,500 loaded the children of 10,000 parents in half the time of one batch of 10,000, but only when each batch had its own connection. In a transaction they were about 10% slower. See [Eager loading on MySQL](doc/fork/performance.md#eager-loading-on-mysql).

## Tests

- `[~]` **Tests 1: a sweep of every method that writes a name into the SQL.** In review. `tests/unit/queryBuilder/hostileNames.js` gives 21 hostile names and options to 68 methods on MySQL, PostgreSQL and SQLite, and checks that each query throws or keeps the whole string inside its quotes. `tests/integration/misc/hostileNames.js` runs aliases through `select()`, `withGraphJoined()` and `joinRelated()` on every database. On 5.14.0 the unit test fails for the `nulls` of `orderBy()` and for `:name:` bindings, fixed in 5.14.1. It found Fix 29.

## Docs and recipes

The recipes of the second roadmap shipped; see the [recipes](doc/recipes/README.md).

Docs 1, dates on SQLite, shipped: the [timestamps recipe](doc/recipes/timestamps.md#dates-on-sqlite) shows how SQLite stores a `Date` and a `CURRENT_TIMESTAMP` default, and the two forms to pick from. Docs 2, `RETURNING old.*` and `new.*` on PostgreSQL 18, was in the [returning tricks recipe](doc/recipes/returning-tricks.md#old-and-new-values) already, with a test.

## Typings

The public types are hand-written in `typings/`, with a check that fails when they and the code drift apart. Since #142, the check also compares the keys of the option types. Argument types and overloads are left to the compile tests in `tests/ts`.

The type of `toJSON()` became recursive in 5.0.0.

## Examples

The projects in [`examples/`](examples) look like real projects that someone could copy as a start, and CI runs each of them against every change. Items 1 to 5 shipped from 5.2.5 to 2026-12-24. Nothing is planned here now.

## Order of work

1. Tests 1, the sweep of names, as it can find security fixes.
2. Fixes 26 to 29, one pull request each, each with a patch release.
3. Optimizations 11 and 12, each with before and after numbers on MySQL.
4. Feature 15, after checking how knex starts a transaction.
