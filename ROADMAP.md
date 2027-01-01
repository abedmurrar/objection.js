# Roadmap

What is planned for `@abedmurrar/objection`, in the order it will be worked on inside each section. Rewritten on 2026-12-25 for 5.13.0, after every item of the first roadmap shipped or was dropped. Every item of that second roadmap shipped in 5.13.0 and 5.14.0 on 2026-12-25 and 2026-12-26. The third roadmap was started on 2026-12-26 after 5.14.1 and shipped by 5.16.1 the same day. The fourth one was started then, and shipped by 5.17.0 on 2026-12-27. The fifth one was started then, and shipped in 5.18.0 the same day. The sixth one was started then, and shipped by 5.18.2 the same day. The seventh one was started then, and shipped by 5.19.0 the same day. The eighth one was started then, and shipped by 5.19.1 the same day. The ninth one, below, was started then.

What already shipped is in the [changelog](doc/release-notes/changelog.md).

Where the new items come from: three checks on 2026-12-25 of the features of MySQL 8.0 to 9.x and MariaDB 10.6 to 11.x, PostgreSQL 14 to 18 and SQLite 3.33 to 3.50 against the fork (the notes "Database features missing in the fork" in the research folder), and the items still open in the reports "ORM ideas from other languages" and "ORM lessons from GitHub issues". Each check compiled the SQL of the fork with scripts and no database, except SQLite, which ran in memory. Where an item says that a server rejects some SQL, that comes from the server's manual, not from a run, unless it says so.

The items of the third roadmap came from: the rows of those three checks that hadn't shipped, run again on main after 5.14.1 against SQLite in memory and MySQL 8.4 (reproduced where marked); the comparison with other ORMs of 5.14.0 in [Performance](doc/fork/performance.md#compared-with-other-orms), which shows where the fork is slower than knex or than another ORM; and this week's four knex injections through names and options (fixes 22 to 25), which ask for a sweep of every method that writes a name into the SQL. No issue was opened on Vincit/objection.js since the triage of 2026-11-18, and the knex issues opened since 2026-12-20 are the ones the fork filed and fixes 22 to 25.

The items of the fourth roadmap come from: the open pull requests of knex, for what objection passes on (fixes 30 and 31); the release notes of MikroORM 7.2, whose cursors handle sort keys that are null (fix 32); the graph benchmark on a real MySQL 8.4 (optimization 13); and reading how MySQL compares a number with text (docs 3). Fixes 31 to 33 and docs 3 come from reading the code and the manuals. Their pull requests have to show each one with a test on the databases.

The items of the fifth roadmap come from: the open pull requests of knex, for what objection passes on (fixes 35, 36 and 38); how PostgreSQL ends a transaction that failed (fix 37); reading `cursorPage()` (fix 39); fix 36, which no test looked for (tests 4); and the first run of that test (fix 40). Fixes 37 to 39 and 41 come from reading code and manuals, and each pull request has to show its bug with a test.

The items of the sixth roadmap come from: the log of a green CI run, for warnings that no test fails on (tests 6); the errors with which MariaDB 11.6.2+ and MySQL's Group Replication end a transaction, against the ones that `attempts` knows (fix 45); and fix 43, which no real cluster had run (tests 5), and what does the same on MySQL (fix 46).

The items of the seventh roadmap come from the first run of tests 6, which failed for a `stream()`. Reading how knex and the drivers end a stream then gave fixes 47 and 48, tests 7 and docs 4, and the speed comparison of fix 47 gave tests 8: none of its scenarios has a stream.

The items of the eighth roadmap come from: tests 8, which showed that a stream of 1,000 rows costs 60% more than a find of them (optimization 15, docs 5), and the release notes of the MySQL drivers, which fix SQL injections that the versions of our tests still had (tests 9 and 10).

The items of the ninth roadmap come from: running the integration tests on versions of the databases, and on a SQLite driver, that no test ran on (tests 11 and 12, fix 49, docs 6), and the comparison with the other ORMs, whose numbers were from 5.14.0 (optimization 16).

The items of the tenth roadmap come from that comparison with 5.19.2, in which other ORMs are faster at the small writes (optimizations 17 and 18).

The items of the eleventh roadmap come from the security bug of `usePreparedStatements` that 5.19.3 fixed. Reading the drivers for more of the kind gave fixes 50 and 51 and tests 13, and the same question for the rest of objection gave tests 14. The queries that the SQL cache still doesn't take gave optimizations 19 and 20.

The items of the twelfth roadmap come from the SQL cache too: which common queries it still builds each time (optimizations 21 and 23), how to test clauses that can be combined without end (tests 15), and the count of `page()`, which was read for optimization 23 and often isn't needed at all (optimization 22).

The items of the thirteenth roadmap come from the tests of the twelfth one. Random queries found nothing in the SQL cache, and showed that random graphs were only tested when they are written (tests 16). Timing what building the SQL takes of each query on MySQL gave optimizations 24 and 25.

The fourteenth roadmap starts with tests 17: random filters were only tested on finds. The first runs of random writes through relations found fixes 53 to 56. Tests 18 page by a column of every type, as `cursorPage()` was only tested by integers, short texts and dates, and found fix 57. Timing the fixed pages gave optimization 26. Tests 19 do the same for the ids and values of `patchMany()`, and found fixes 58 to 60. Tests 20 do it for the keys of `onConflict()`, and found fix 61. Tests 21 read random finds in pages, as a stream and as a count, and found nothing. Tests 22 are random finds with `limitPerParent()`, and found fix 62. Tests 23 are random filters with the `whereJson*` methods, and found fixes 63 to 65. Tests 24 copy the rows of random queries with `insertSelect()`, and found nothing. Tests 25 patch random fields of JSON columns, and found fixes 66 to 68. Tests 26 are random subqueries of `joinLateral()`, and found nothing. Tests 27 relate and insert random rows through relations, and found fixes 69 to 71. Tests 28 are random expressions, and tests 29 are random aggregates and window functions. They found no bug of ours.

The items of the fifteenth roadmap come from setups that no test ran in: a database user without the `SELECT` right, other settings of the servers, tables without an id, bundled apps, Jest and Vitest, worker threads, Bun and Deno, and a large app that moves from objection.js 3.1.5. Comparing the SQL of 1,034 calls with knex on MySQL, PostgreSQL and SQLite gave the last ones. Their fixes are in the changelog of 5.24.0, and most of them were wrong rows without an error.

The items of the sixteenth roadmap come from measurements with 60 models, each with a query builder class of its own (optimizations 33 to 35), and from calls that ignored a mistake, like an option with a typing mistake, without an error. The fixes of the second kind are in the changelog.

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

Nothing now.

Features 16 and 17 shipped in 5.19.0: `await using` for transactions and streams (#421), and a `signal` for a whole transaction (#422).

Shipped on 2026-12-25: cancelling queries with an `AbortSignal`, `signal()` in 5.11.0 (#303), `@abedmurrar/objection-optimistic-lock` 1.0.0, an optimistic locking plugin (#305), SQL comment tags, `withSqlTags()` and `sqlTags()` in 5.12.0 (#307), and read replicas, `Model.replicas()`, `usePrimary()` and `withPrimary()` in 5.13.0 (#309).

## Fixes

Fixes 1 to 105 shipped, and those after them have no numbers; see the changelog. Fix 105 is `attempts` on PostgreSQL, which didn't run a transaction again when a query that failed because of the deadlock rejected before the deadlock did, or when the code caught it. Fix 104 is a `stream()` in a transaction that is over, which waited for a row forever. Fix 103 is the transactions of `knex.transaction()`, which only got fixes 98 and 100 with their first graph write. Fix 102 is the `signal()` of a query in a transaction, whose abort could cancel another query of it. Fix 101 is an insert of several rows without any column, for which knex has no SQL. Fix 100 is a transaction on MySQL and MariaDB whose code caught a deadlock: it committed without the rows from before it, and now rejects. Fix 98 is the writes of a transaction on MySQL and MariaDB that were sent behind a query that failed with a deadlock: they ran outside of the transaction and stayed, and fix 99 the hooks and queries that ran on after another one of the same query failed. Fix 97 is the settings that a query of a relation changes, like the schema or the table name, which reached the other relations. Fix 96 is a write that runs again, or whose clone runs, which used the models that the first run had changed. Fix 94 is `merge([columns])` on MySQL with a column that the insert leaves out, which failed since the row alias of 5.13.1, and fix 95 the id of a model that was inserted with one and merged into a row with another. Fix 93 is `returning()` on MariaDB, which resolved to the status object of the driver for a write that can't match any row, and on MariaDB 13 for an update with a subquery. Fix 91 is `patchAndFetchById()` and the like, which resolved to `undefined` when the update changed the id of the row or moved it out of the relation, and fix 92 the extras of a many-to-many relation that they left out on PostgreSQL. Fix 90 is an insert on MySQL whose values read its own table, which MySQL rejected. Fix 87 is `alias()` and `from()` of a clone, which changed the query it was cloned from. Fix 88 is a delete with an alias and a join on MySQL, and fix 89 a patch with a join and a subquery as a value on Postgres, both syntax errors (all three from tests 37). Fix 86 is a write on MySQL with a condition or a value that reads its own table, which MySQL read again for each row, after it had changed the rows before it. The random tests found it with another seed: every version from 8.0 to 26.10 has it, and with a join only when the server reads the changed table first. The values were also wrong on SQLite, and on MariaDB from 11.4 on with an order and a limit. Fix 77 is `asFindQuery()` in a static `before` hook, which left out the conditions that a filter or a hook only adds to writes. Fix 78 is a many-to-many `unrelate()` or `patch()` of join table extras, which ignored the conditions of an `onBuild()` after it. Fix 79 is `asFindQuery()` of a to-one relation without a row, which resolved to `[undefined]`. Fix 80 is a to-one `$relatedQuery()` with a static `afterFind()` that returns an array, which resolved to that array. Fix 81 is a condition that a static hook adds to `asFindQuery()`, which only applied to the last clause of a write with an `orWhere()`. Fix 82 is the subquery that finds the rows of a write, which lost the settings of a custom query builder, like `withDeleted()`. Fix 83 is an empty list of ids with two columns, which threw in `for()` and `relate()`. Fix 84 is `insert([])`, and with it a many-to-many `relate([])`, which failed with an empty query. Fix 85 is `upsertGraph()`, which changed and unrelated the join rows of related rows that a filter of writes leaves out. Fix 72 is security: a condition that a filter or a context hook only adds to writes was left out of writes with a limit or a join on Postgres and SQLite. Fix 73 is `unrelate()` of a belongs-to-one relation with a filter, fix 74 a many-to-many patch of join table columns with a limit and a filter, fix 75 a write that joins a subquery of its own table on MySQL, and fix 76 a write with `joinLateral()` on Postgres. Fix 69 is a subquery with a limit in an `in` on MySQL and MariaDB, which failed, also as the owners of a relation. Fix 70 is `insert()` through a has-many relation of an owner that isn't a model, which returned a query builder as the foreign key. Fix 71 is an insert with `onConflict()` whose key is a SQL value, which threw after it wrote the rows on Postgres and SQLite (all three from tests 27). Fix 66 is `merge()` of a JSON field on Postgres, which always failed. Fix 67 is a patch of JSON array items with values and SQL, which could lose one. Fix 68 is a JSON `true` copied to another field on SQLite, which became 1 (all three from tests 25). Fix 63 is `whereJsonNotSupersetOf()` on SQLite, which left out the rows without a key of the value. Fix 64 is `whereJsonHasAny()` and `whereJsonHasAll()` of a string on MySQL and MariaDB, which compared it as SQL strings. Fix 65 is the same two methods without keys on Postgres, which threw (all three from tests 23). Fix 62 is `limitPerParent()` of a many-to-many relation with the same pair twice in the join table (from tests 22). Fix 61 is `insert().onConflict()` of several rows with a key that the database returns in another form, like a date (from tests 20). Fix 58 is `patchMany()` with ids from 2^53 on as strings, which wrote the values of one row to another on MySQL and MariaDB. Fix 59 is two ids of bytes or dates that it took for the same, and fix 60 a `FLOAT` that lost digits in a row that didn't set it (all three from tests 19). Fix 57 is `cursorPage()` by an `ENUM`, `SET`, `FLOAT` or large `BIGINT` column on MySQL and MariaDB, which skipped rows or never came to an end (tests 18). Fix 53 is `unrelate()` with a limit, which unrelated every row, and with only a join for a belongs-to-one relation. Fix 54 is `patch()` and `delete()` of a many-to-many relation with a limit, which failed on MariaDB. Fix 55 is `patch()` and `delete()` of a relation whose owner has no key, which resolved to an empty array instead of 0. Fix 56 is a write with a limit and a subquery of the same table as a filter, a syntax error on MySQL (all four from tests 17). Fixes 50 and 51 are of `usePreparedStatements`: the rows on a connection with a `typeCast` and of `FLOAT` columns, and a server at its `max_prepared_stmt_count`, where a query with the `mariadb` driver ran the statement before it (tests 13). Fix 49, the rows of `explain()` on MySQL 9.5 and newer, shipped in 5.19.2 (#430). Fixes 22 to 25 came from the knex issues opened since the last check that pass through objection, and shipped in 5.14.1 (#365 to #368): the `nulls` of `orderBy()`, named bindings of raw SQL, empty `havingIn()` lists, and a `?` in a name with older MySQL drivers. Fixes 26 to 28 came from the rows of the database checks that hadn't shipped, and shipped in 5.16.0 (#375 to #377): `whereJsonObject()`, `whereLike()` and `fn.now(precision)` on SQLite. Fix 29, a `?` in a name on PostgreSQL, was found by Tests 1 and shipped in 5.15.1 (#374); [knex #6632](https://github.com/knex/knex/issues/6632) is knex's open issue about a `?` in a name. Shipped in 5.16.2: fix 30, an object as a value with older MySQL drivers (#387), fix 32, the rows without a value in `cursorPage()` (#390), fix 33, JSON values that passed for models (#391), and fix 34, relation expressions that got past `allowGraph()` (#394 and #396): two found by reading the code, and an alias of another relation by a test with random requests. Shipped in 5.17.0: fix 31, a join whose conditions are empty (#388), fix 35, a commit that fails (#399), and fix 36, a stream closed while it waits for a connection (#400). Shipped in 5.18.0: fix 37, a commit that PostgreSQL turns into a rollback (#403), fix 38, `whereJsonPath()` with null (#405), fix 39, a cursor of another order (#402), fix 40, `signal()` while a query waits for a connection (#404), fix 41, a column lookup that failed for the queries that waited for it (#406), fix 42, a question to a MariaDB server that failed and was taken as answered (#408), which showed in the CI log of fix 40, fix 43, the ids of a batch insert after a Galera cluster changed size (#409), and fix 44, `withGraphJoined()` after a migration dropped a column (#410). Fixes 43 and 44 came from reading what objection remembers about the server and the tables. Shipped in 5.18.1: fix 45, transactions that run again after a write conflict (#411), and fix 46, the ids of a batch insert after a MySQL group changed its mode (#414). On a real MySQL 8.4 group, 34 of 80 models got a wrong id after the switch, and 16 of 40 children were saved below the wrong parent. Shipped in 5.18.2: fix 47, a `stream()` that gave its connection back twice, or before the server had answered (#416), and fix 48, a `stream()` that waited forever when its connection was lost (#418).

Not reachable through objection: [knex #6629](https://github.com/knex/knex/issues/6629), the directions of knex's `rowNumber()` and `rank()`, which objection's builder doesn't have; the fork's `over()` takes only `asc` and `desc`.

To report to MySQL, with the maintainer's OK: 9.7.4 and 26.10.0 store a row that breaks a foreign key when an index starts with its column and has a `NULL` in the row ([how](doc/fork/mysql.md#foreign-keys-on-mysql-9-6-and-newer)). No report of it was found on bugs.mysql.com on 2026-12-27; [another project](https://github.com/kuasar-mknd/gym-tracker/issues/2095) found it on 9.7.2.

To report to MariaDB, with the maintainer's OK: `execute()` of the `mariadb` driver runs the previous statement when the prepare it sends along fails with error 1461 (fix 51). And the `in` list of `DECIMAL` keys below, once it's checked on a newer server. And a running `count(*) over (order by id rows between unbounded preceding and current row)` in the wrong order when the same select has `over (partition by g, m order by id)` with a frame and `over ()`, on 10.6.28 and 13.1.2 (tests 29). And `update ... where id in (select ...) returning *` on 13.1.2, which updates the rows and sends none, as it runs as a join, also with `semijoin=off` when the subquery reads the updated table; the hint `NO_SEMIJOIN()` is ignored in updates (fix 93).

To report to knex, with the maintainer's OK: `returning()` on MariaDB resolving to the status object of the driver when the server sends no rows (fix 93), `orderBy(column, direction, 'first' | 'last')` dropping the sort on the column on MySQL, MariaDB and SQLite, `forShare().skipLocked()` compiling `lock in share mode skip locked` on MySQL, `delete().returning()` giving a count on SQLite, `fullOuterJoin()` compiling on MySQL and MariaDB, `columnInfo(column)` giving every column for a column the table doesn't have, the silent second `onConflict()`, `whereJsonObject()` comparing JSON as text on SQLite, a `?` in a name becoming `$1` on PostgreSQL, an object as a value in `update()`, `whereBetween()`, `having()` and raw bindings with MySQL drivers that write it as SQL, the `having()` conditions in the callback of a `having()` or `havingWrapped()`, and those of `orHaving({ ... })`, which are left out without an error, `groupBy(raw, column)` grouping by the raw only, `forUpdate('t')` without its tables on MySQL, and `pluck()` not finding a column that `postProcessResponse` renames. knex writes the objects of `insert()` and `whereIn()` as JSON text. Also three of `stream()`: a connection that is given back twice after a stream that was read to the end, which the pool can lend to two transactions at once, one that hangs after a stream of the `mariadb` client is closed early, and a stream that waits forever when its connection is lost. And one for pg 9, which will reject a query while another one runs: knex sends the `ROLLBACK` of a transaction as soon as its callback rejects, also while a query runs that the callback didn't wait for. If that `ROLLBACK` is rejected, the connection goes back to the pool with the transaction open, as the first version of tests 6 showed (#423). pg 8 lets it wait.

Known and left as they are, the same as upstream:

- A custom query builder method or a modifier that reads `tableRefFor()` right after the static `relatedQuery()` gets the table name, not the alias, because the alias depends on the later `for()` or on its use as a subquery. `ref(column).model(ModelClass)` resolves the alias when the query is built (documented in #264).
- In the filters of a belongs-to-one `unrelate()`, the related table has the name of the relation: `where('director.name', 'Ann')` works, and `where('people.name', 'Ann')` is an unknown column. Using the name of the table would break the queries that work.
- MariaDB 10.6 loses a row of `where id in ('12345678901234567890123', '12345678901234567890124')` when `id` is a `DECIMAL(30, 0)` key: it finds one of the two, also in plain SQL. It finds both for an `update`, for numbers in place of the strings, and for `id = '...' or id = '...'`. So `findByIds()` and eager loading can miss rows of such a key, and `patchMany()` doesn't (tests 19). `BIGINT` keys are right.
- A JSON `null` is `'null'`, `0` or `false` in a cast of a JSON field on MySQL and MariaDB, and `NULL` on the others (tests 28). Another SQL wouldn't match the indexes on JSON fields. The [MySQL page](doc/fork/mysql.md#json-field-expressions) shows the ways around it.
- `upsertGraph()` counts as a find query, so `$afterFind` runs on its results.
- A JSON column that holds the string `"1"` is read as the number 1 by a model, on the databases whose driver parses JSON: the model parses the string again, since it can't know whether the driver did.
- The `sqlite3` driver stores a `BigInt` as `NULL`, without an error.
- Deleting related rows of a many-to-many relation leaves the join rows to the cascades of the database.

Decided on 2026-12-26: `whereJsonObject()` on MySQL and MariaDB keeps finding objects with more keys. knex compiles `json_contains(column, value)`, so `{ year: 2005 }` finds `{"year":2005,"lang":"fr"}`, which PostgreSQL and SQLite don't. Code can rely on it, and the [find methods](doc/api/query-builder/find-methods.md) page says so.

Planned:

Nothing now.

## Features

Features 1 to 20 shipped; see the changelog. Feature 20 is `fn.jsonTable()` with `collate()`. Feature 19 is the warning for a query that waits for a `stream()` of its transaction, whose loop waits for the query.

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

Optimizations 1 to 5 shipped; see [the SQL cache](doc/fork/performance.md#the-sql-cache) and [Prepared statements](doc/fork/performance.md#prepared-statements). Optimizations 6 to 10 shipped in 5.13.0 and 5.14.0, and Optimization 12, the copies of a graph write that nothing used, in 5.16.1 (#382). Optimization 17, one-row inserts in the SQL cache, saves 7 µs of an insert on MySQL. Optimization 20 does the same for inserts through a relation, and optimization 19 caches the loads of many-to-many relations.

Optimization 16, the comparison with the other ORMs in the benchmark workflow, shipped on 2026-12-27.

Optimizations 21 to 23 are done (#443, #444, #445): the common where clauses in the SQL cache, `page()` without a count when the page tells the total, and the count of `resultSize()` in the cache.

Optimization 33, the fields of a query builder in one object, is done: a find with 60 builder classes takes 15.8 instead of 24.1 µs without the database. With one class it takes 7.2 µs, so there is more to win.

Optimization 34, the methods of a builder that only objection calls, is done: they are methods of the object with the fields now, or functions. With 60 builder classes, a find takes 16.9 instead of 42.4 µs with both, on another machine than the numbers of optimization 33, a patch 21.2 instead of 43.7 µs and an insert 25.6 instead of 49.0 µs. With one class, a find takes 12.2 µs there. A class with its own version of a public method like `tableName()` still gets that one called.

Optimization 35, inserts in an app with many models, was measured on 2026-12-31 and dropped. With the plain query builder and 1, 8 and 60 models, an insert takes 7.4, 8.4 and 14.2 µs without the database, a patch 7.1, 8.0 and 11.5 µs, a find by id 7.7, 8.0 and 9.0 µs, and a find with `withGraphFetched()` 21.9, 23 and 29 µs. The extra time is spread over the static and instance methods of the model classes, which V8 looks up again for each class. The largest of them takes 5% of it, and apps can override them all, so they can't be functions like those of the builder.

Optimization 29, the count of `withGraphJoined()` without the joins that nothing else in the query uses, is done: 2.2 instead of 24 ms on MySQL for 20,000 movies with two reviews each. Optimization 30, updates and deletes with subqueries on MariaDB as statements of several tables, is done: 0.8 instead of 59 ms for a many-to-many delete on 10.6. Optimization 31, picking the rows of updates and deletes with a subquery and a limit first, is done: 0.7 instead of 38 ms on MySQL for a delete that finds fewer rows than its limit.

Optimization 32, a plain `limit` in place of the numbers of `limitPerParent()` for one owner, was measured on 2026-12-29 and dropped. It saves 0.3 to 1.6 ms with an index on the owner and the order, but with separate indexes the database can read the one of the order until it has enough rows of the owner: 132 instead of 4 ms on MySQL 8.4 for a movie with the 5,000 oldest of 200,000 reviews, 156 instead of 9 ms on MariaDB 10.6, 108 instead of 5 ms on MariaDB 13.1 and 18 instead of 2.4 ms on PostgreSQL. The numbers never do that. A `union all` or a `lateral` join of limited queries for many owners has the same problem for each owner, and reads the whole table for each one without an index. The [recipe](doc/recipes/latest-rows-per-parent.md#for-one-movie) says when to use `limit()`.

Optimization 28, the count of `page()` without the selected subqueries on MySQL, is done: 2.2 instead of 37.3 ms for 20,000 rows, and 14.4 instead of 49.5 ms for a page of them. MariaDB, PostgreSQL and SQLite don't run them for a count.

Optimization 27, `ref()` columns in the where, order and group clauses of the SQL cache, is done. A query with one was built each time, so an app that writes its columns as `Person.ref('name')` got little from the cache.

Optimization 26, `cursorPage()` by an `ENUM` or `SET` column on MySQL and MariaDB, is done: 1.1 instead of 57 ms for the page after row 90,000 of 100,000 on MySQL 8.4. A page where the value changes still takes 27 to 32 ms at row 50,000: a list of the later values would be a range of the index, but the page doesn't know them.

Optimization 25, `count()`, `max()` and the other aggregates of a column and `groupBy()` in the SQL cache, is done: 266 instead of 277 µs for a `count()` on MySQL 8.4, and 216 instead of 237 µs for a `max()` for each group.

Optimization 24, `withGraphJoined()` and `joinRelated()` in the SQL cache, is done: 405 instead of 433 µs for a find by id with a joined relation. It was smaller than planned: the cache reads the joins and the selects that the relations add, as it does for a many-to-many load, so it needs no rules for expressions and options.

Optimization 18, what a transaction adds, is answered (#438). `Model.transaction()` asked Node.js for a loaded module each time, 10 to 18 µs of a transaction on MySQL 8.4, which is gone. What is left next to a transaction of knex is about 7 µs, and the rest of the 60 µs was the order in which the benchmark ran them.

Optimization 13, the updates of `upsertGraph()` in batches with `updateBatchSize`, shipped in 5.17.0 (#385): 70 changed rows took 2.4 ms instead of 8.2 ms on MySQL 8.4. Optimization 15, `stream()` without the second stream of knex, shipped in 5.19.1 (#426): 10,000 rows took 7.9 ms instead of 10.4 ms, about as long as mysql2's own stream.

Left out: a larger default `highWaterMark` for `stream()`. 100 rows at a time took 11% less time than the 16 of the drivers, but a hundred large rows can take a lot of memory, and `stream({ highWaterMark: 100 })` sets it. The [streaming recipe](doc/recipes/streaming.md#larger-batches) shows it (docs 5).

Left out: batching the rows of a belongs-to-one relation in `upsertGraph()`. Their updates go through the filter of the relation, so each one is a query of its own.

Tried and dropped, so they aren't tried again:

- **Pipelining of mysql2 3.27** (its `pipelining` option). Looked at on 2026-12-27, not measured: mysql2 pipelines nothing while a transaction is open, and knex takes a connection of the pool for each query outside one, so no two queries of objection share a connection.
- **Skipping the tracing check when nobody listens.** Measured on 2026-12-02: between −0.5% and +0.1%, no gain.
- **Folding `first()` into `findById()`.** It would change what `builder.has('first')` and `clear('first')` do on `findById()` queries.
- **A cache of hook masks per class.** It cost more than it saved on queries with few operation classes.
- **A plain-object result mode.** Measured on 2026-12-25: of the 1.04 ms that 1,000 rows took on a mocked database, 66% was `JSON.parse` of the two JSON columns, which plain objects need too. Copying the rows and creating the models was 17%, about 180 ns a row.
- **Prebuilt query handles for `findById()` and relation loads.** Measured on 2026-12-25: a cached `findById()` takes 4.2 µs of objection's time (8.7 µs without the cache), spread so thin that the largest function is 5.5%, against about 100 µs for the query on MySQL. Prepared statements (optimization 5) save more.
- **Fetching relations with a subquery instead of an `IN` list of keys.** Measured on 2026-12-25 on MySQL 8.4: 10% to 12% faster up to 10,000 parents, which the `IN` list fetches in one query, and slower above, where the `IN` lists run 4 at a time (20,000 parents: 90 ms against 51 ms). It also runs the parent query again inside the query of each relation.
- **Joining the to-one relations and fetching the to-many ones.** Measured on 2026-12-25 on MySQL 8.4: slower than both `withGraphFetched()` and `withGraphJoined()`, for one row and for 100, because it still takes 2 round trips and its first query is the larger one. See [Joined or fetched](doc/fork/performance.md#joined-or-fetched).
- **A cheaper lookup in the SQL cache (Optimization 11).** Measured on 2026-12-26 in the benchmark workflow: on a real MySQL 8.4, objection adds 14 to 26 µs to a find or a delete by id of knex, and 2 to 18 µs with `useSqlCache`, on three runners. Nothing in it is special to deletes. Reading the shape of a query by one id without its arrays saved 0.1 to 0.4 µs of a cached query on the mocked database, under 0.5% of the query on MySQL, where it didn't show. The rest of what the mocked benchmarks don't show is the same code running after a wait, up to twice as slow as in a tight loop.
- **Making MySQL look up every value of a long `IN` list (Optimization 14).** From 200 values on, MySQL trusts the statistics of the table, which can be old after a bulk load. Measured on 2026-12-26 in the benchmark workflow: with statistics from 1% of the rows, it still read the index for every list of 2 to 1,000 values, and looking up 1,000 values took 35% longer. The other way around helps: lists of 50 to 199 values take 17% to 23% less time without it, which is now a hint in [Performance](doc/fork/performance.md#relations-of-50-to-199-parents).
- **A smaller default `maxBatchSize` on MySQL.** Measured on 2026-12-25: batches of 2,500 loaded the children of 10,000 parents in half the time of one batch of 10,000, but only when each batch had its own connection. In a transaction they were about 10% slower. See [Eager loading on MySQL](doc/fork/performance.md#eager-loading-on-mysql).

## Tests

Tests 2, a sweep of every method that takes a value, shipped in 5.17.0 (`tests/unit/queryBuilder/hostileValues.js`, #392), and found that `offset({})` was left out of the query. Tests 3, random relation expressions of a request against `allowGraph()`, shipped in 5.16.2 (`tests/unit/queryBuilder/allowGraphFuzz.js`), and found a way past it in its first run. Tests 1, a sweep of every method that writes a name into the SQL, shipped in 5.15.0 (`tests/unit/queryBuilder/hostileNames.js` and `tests/integration/misc/hostileNames.js`).

Tests 4, no query keeps its connection, shipped in 5.18.0 (`tests/integration/misc/connectionsGoBack.js`, #401). Every way to run a query, with a pool of one connection, ends in every way, and the pool has its connection back after each one. Its first run found fix 40.

Tests 5, a real Galera cluster, is merged (`scripts/check-galera.js`, #412; `scripts/check-cluster-ids.js` since #414, which adds a MySQL group). It goes from 1 to 3 MariaDB nodes and back to 2, inserts a batch and a graph at each size, and checks that every model has the id of its row. It proves fix 43, which was only tested with mocked answers: with 2 and 3 nodes, 5.17.0 gives 17 of 20 models a wrong id, and the current code none. It runs when the code of the inserts changes, or by hand.

Tests 6, no two queries at once on a PostgreSQL connection, is merged (#413, with #416). pg 9 will reject it, and pg 8 only warns, once per process. Its first run found fix 47. Since #423 it lets a `ROLLBACK` wait: knex sends it while a query that the callback of the transaction didn't wait for still runs.

Tests 7, no query gives its connection back twice, is merged (#417). It holds for every query of the integration tests, on every database.

Tests 8, the speed of `stream()`, is merged (#419): `compare-with-main` reads 1,000 rows of a stream, and stops one after the first row.

Tests 9, the newest MySQL drivers, is merged (#427): the tests run with `mysql2` 3.27.0 and `mariadb` 3.5.6. They were on versions with known SQL injections in some setups, which the [MySQL page](doc/fork/mysql.md#driver-versions-with-security-fixes) lists now.

Tests 10, values on connections that escape differently, is merged (`tests/integration/misc/hostileValues.js`, #428). It sends hostile values through finds, writes and relations with the SQL mode `NO_BACKSLASH_ESCAPES` and in charsets like `latin1`. With the drivers of before tests 9, 117 of its 400 tests fail.

Tests 11, MySQL 9.7 and 26.10, is merged (#430). The tests ran on 8.4 only. The first run on the new versions had 6 failures, which gave fix 49 and docs 6.

Tests 12, the databases that apps run and the tests didn't, is merged (#431): MySQL 8.0, PostgreSQL 15 and knex's `better-sqlite3` client. The first runs found no bug of the fork.

Tests 13, the rows of prepared statements with each setting of the connection, is merged (#439). It reads 25 column types with every setting that changes how the drivers read rows, and found fix 50 in its first run. Fix 51 came with a test of a server without room for another statement, and of a table that changes while it has statements.

Tests 14, writes on connections with other settings, is merged (`tests/integration/misc/upsertValues.js`). It changes a column of each type from each value to each other one, with `patch()` and with `upsertGraph()`, and compares the rows, with the drivers' defaults and with settings that read dates, large numbers, decimals and JSON as other types. It found fix 52: `upsertGraph()` left out changes that `==` calls equal, and dates of another class.

Tests 15, random queries with and without the SQL cache, came with optimization 21 (`tests/integration/misc/sqlCacheWhere.js`). It builds 400 queries of 1 to 4 random clauses, also through relations. Each finds the rows that it finds without the cache, and runs the SQL and the values of a class whose cache is empty. Each also runs with its last clause in a hook, which can need other parentheses: the first version didn't do that, and passed when the cache left the scopes out of its key.

Tests 16, random graphs that a query loads, is in `tests/integration/misc/graphReadFuzz.js`. It makes up rows and an expression of up to 5 relations, with aliases and modifiers, and computes the graph from the rows. `withGraphFetched()`, also in batches, `withGraphJoined()` and `fetchGraph()` must load it, the first two also with the SQL cache. It found nothing in 400 graphs on SQLite and MySQL.

Tests 17, random writes through relations, is in `tests/integration/misc/relationWriteFuzz.js`. It runs `patch()`, `delete()` and `unrelate()` of the rows of each kind of relation, for one owner and for many, with random filters, orders and limits, and compares every table with the rows that the write must leave, which it computes itself. Reading the code for it found fix 53, and its first runs fixes 54 to 56.

Tests 18, cursor pages by a column of every type, is in `tests/integration/misc/cursorPageTypes.js`. It pages through 21 types on MySQL and MariaDB, 17 on PostgreSQL and 7 on SQLite, in both directions, and on MySQL and MariaDB also with the settings that change how the drivers read numbers and dates. It found fix 57 in its first run.

Tests 19, `patchMany()` with ids and values of every type, is in `tests/integration/misc/patchManyTypes.js`. It patches rows with ids that a conversion could take for the same, and random rows with values of each type, once with a `patch()` for each row and once with `patchMany()`, and compares the tables. It found fixes 58 to 60 in its first run.

Tests 20, `insert().onConflict()` with keys of every type, is in `tests/integration/misc/conflictKeyTypes.js`. It inserts rows of which one is taken, with `ignore()` and with a `merge()` that has a where clause, and checks that each model has the id of its own row. It found fix 61 in its first run.

Tests 21, random finds in pages, is in `tests/integration/misc/pagesOfFinds.js`. It builds finds from filters, `distinct`, groups with `having`, unions, joins and graphs, and checks that `page()`, `range()`, `first()`, `stream()` and `resultSize()` agree with the plain query. It found no bug, also not in 1,800 more finds on each database, and it catches each of six breaks made on purpose in the compiled code.

Tests 22, random finds with `limitPerParent()`, is in `tests/integration/misc/limitPerParentFuzz.js`. It compares them with the first rows of each owner of the same find without it. It found fix 62 in its first run.

Tests 23, random filters with the `whereJson*` methods, is in `tests/integration/misc/jsonFiltersFuzz.js`. It compares the rows they find in random JSON with a model of the rules in JavaScript: those of postgres, and below the top level those of `JSON_CONTAINS()` on MySQL and on MariaDB. The first run found fixes 63 to 65.

Tests 24, `insertSelect()` of random queries, is in `tests/integration/misc/insertSelectFuzz.js`. It copies the rows of finds with unions, groups, joins, `with()`, subqueries, relation queries and `limitPerParent()`, and compares them with the find. It found no bug in 1,200 queries on each database.

Tests 25, patches of random JSON fields, is in `tests/integration/misc/jsonFieldPatches.js`. It writes values, `val()` and `ref()` of a column or a field to random fields with `patch()`, `$query()` and `merge()`, and compares the stored JSON with the same writes in JavaScript. The first run found fixes 66 to 68.

Tests 26, `joinLateral()` of random subqueries, is in `tests/integration/misc/joinLateralFuzz.js`. It compares the rows with those that the subquery finds for each row of the find alone, on MySQL and Postgres. It found no bug.

Tests 27, random relates and inserts through relations, is in `tests/integration/misc/relationAddFuzz.js`. It runs `relate()`, `insert()`, `insertAndFetch()` and `insertGraph()` through each kind of relation, for owners given as models, ids and queries, and compares the tables and the result with the same writes in JavaScript. The first runs found fixes 69 to 71.

Tests 28, random expressions, is in `tests/integration/misc/expressionFuzz.js`. It nests the comparison, logic and arithmetic methods of `ref()`, `val()` and `fn()` on columns and JSON fields, uses them in selects, where clauses and patches, and computes the results in JavaScript. 5,400 cases for each database had no difference.

Tests 29, random aggregates and window functions, is in `tests/integration/misc/windowFuzz.js`. It covers aggregates with `filter()`, of groups, in `having()` and with `over()`, and the window functions, with random partitions, orders and frames. 9,000 cases for each database had no difference, with one window in each query on MariaDB, see below.

Tests 30, random queries with named filters, is in `tests/integration/misc/namedFiltersFuzz.js`. It runs finds, counts, joins, graphs and writes with a tenant filter on the rows of two tenants, and compares them with the same query without a filter on the rows of one tenant. No query showed or changed a row of the other tenant. It found fixes 73 to 75, and reading the code around them fixes 72 and 76. The writes also run with a filter that only applies to writes, and must do the same as with that condition in an `onBuild()` of the query, which found fix 78.

Tests 31, in the same file, compare the rows that `asFindQuery()` finds in a static `before` hook with the rows that random patches and deletes then change, without a filter, with one, and with one that only applies to writes. They found fix 79, and reading the code around it fix 80.

Tests 32, in the same file, load random graphs with a static `afterFind()` that filters the rows of one tenant out, by `withGraphFetched()`, `withGraphJoined()` and `fetchGraph()`, and compare them with the graphs of the tables without those rows. 1,800 graphs for each database had no difference.

Tests 33, in the same file, run the same finds and deletes with the soft delete plugin, and compare them with tables without the deleted rows. `restore()` and the writes of `onlyDeleted()` must change the rows that `onlyDeleted()` finds. They found fixes 81 and 82, and that the plugin's `onlyDeleted().hardDelete()` deleted every row.

Tests 34, a model with the soft delete and the optimistic locking plugin, is in `tests/integration/misc/bothPlugins.js`. It checks the versions of soft deletes and restores, with the plugins in both orders. It found no bug.

Tests 35 run tests 16, 17, 22 and 27 also on tables whose keys have two columns with other names than the properties (`testUtils/keyLayouts.js`), with halves of keys and with `0` in them. They found fix 83 in their first run, and a test written for it fix 84.

Tests 36, in `namedFiltersFuzz.js`, write random graphs whose ids are of the rows of both tenants, with random options and markers. With a tenant filter, no graph changed a row of the other tenant. With a filter that only applies to writes, they found fix 85.

Tests 37, random writes that read their own table, is in `tests/integration/misc/ownTableFuzz.js`. A find with the same conditions reads the rows and the values right before each `patch()`, `patchMany()` and `delete()`, which must change these rows to these values, also with joins, limits, aliases and through relations, and with values of a joined row. They found fixes 87 to 89. Since 5.22.0, their conditions read another table too, and their owners can be a query. Until then, no case had a limit, an owner or a nested subquery: `fc.option()` with `freq: 1` always gives `null`. The test catches a limited write that loses its order now, which was put in on purpose.

Tests 38, random updates that fetch the row, is `tests/integration/misc/updateAndFetchFuzz.js`: `patchAndFetch()`, `updateAndFetch()` and the `ById` methods of a class, an instance and a relation, compared with the row in the table. It covers fixes 91 and 92.

Tests 39, `returning('*')` of random writes through relations, is in `tests/integration/misc/relationWriteFuzz.js`. Its first run found fix 93.

Tests 40, records with an even choice of missing keys (`testUtils/randomRecords.js`), are for the random tests of JSON fields, `patchMany()`, `cursorPage()` and `patchAndFetch()`. fast-check leaves out an optional key in 1 of 6 records, so tests 38 almost never had the patch without an `id` and a `role` that shows the PostgreSQL bug of fix 92.

Tests 41, random inserts with and without ids, defaults, `ignore()`, `merge()` and `returning()`, are in `tests/integration/misc/insertFuzz.js`. They compare each model with its row. Their first run found fixes 94 and 95.

Tests 42, random clones, is in `tests/unit/queryBuilder/cloneFuzz.js`. It clones random queries at a random place and lets the clone or the query it came from go on: the other one must not change, and the SQL must be the one of the same calls without a clone. Most calls of a case are from one group, like the joins, as two calls that change the same part of a query hardly met otherwise, and a clone that shared the joins with its query went unnoticed. It also takes the index hints of MySQL, and one relation joined in two ways, which it missed at first. It doesn't see a setting that every clone loses, since it compares clones; other tests do. It found no bug in `clone()`.

Tests 43, queries that run twice, is in `tests/integration/misc/runTwice.js`: each kind of write, awaited again and through clones from before and after the first run, compared with two new queries. It found fix 96.

Tests 44, the input of a write, is in `tests/integration/misc/inputsStay.js`. It runs each kind of write twice with one frozen input, as a callback that `attempts` runs again does, and checks that the input stays as it was. It found no bug.

Tests 45, the settings of started queries, is in `tests/unit/queryBuilder/childQuerySettings.js`: each setting, changed in the modifier of one relation, must leave the other queries as they are. It found fix 97. `tests/integration/misc/graphSettings.js` does the same for the join tables of `upsertGraph()`, and found one more query that shared its settings, on MySQL and MariaDB.

Tests 46, what a query leaves behind when it fails, is in `tests/integration/misc/failedWrites.js` and `tests/integration/misc/deadlockedWrites.js`. The first one fails a hook of each kind while the others still run, and checks that nothing runs or starts after the error. The second one makes a real deadlock in the writes of a transaction, with `attempts` and with code that catches it. They found fixes 98 to 100. `tests/integration/misc/signalInTransaction.js` aborts a query that waits for another one of its transaction, and found fix 102.

Tests 47, random transactions, is in `tests/integration/misc/transactionFuzz.js`: queries, nested transactions and streams that start at the same time, some of which fail or are aborted, in transactions that commit, fail or deadlock and run again. Each write adds a power of two of its own to a row, so the rows tell which writes the database kept. They must be the ones that resolved, once each. It finds fixes 98, 100 and 102 on the source of 5.20.0, and found fixes 104 and 105.

Tests 48, random writes of rows whose ids have the tenant, is in `tests/integration/misc/tenantKeysFuzz.js`. With ids like `['tenantId', 'id']`, all keys share the `tenantId`, which no other random test has. Each write through a relation and each graph of one tenant also runs on tables without tenants, and must give the same rows, results and errors there, and leave the rows of the other tenant as they are. The ones that name rows of both tenants must only change the rows they name. Its first run found that a new movie in a graph, below a studio of its tenant, was saved for the tenant of another studio that the graph gave the movie. With the relations of a movie to its prequel and sequels, it found that a second place of a row in a graph didn't get the key of a new row that the first one relates.

Tests 49, random kinds of ids, is in `tests/integration/misc/idKindsFuzz.js`: graphs and batches whose rows have no id, null, 0, a number, a text or SQL as their id. It compares the relations and the ids of the returned models with the tables, on connections with the `sql_mode` of the server. The connections of the other tests have `NO_AUTO_VALUE_ON_ZERO`, which hid that MySQL and MariaDB replace an id of 0. Its first run found that several rows with SQL as their id got each other's ids on MariaDB.

Planned:

Nothing now.

## Docs and recipes

The recipes of the second roadmap shipped; see the [recipes](doc/recipes/README.md).

Docs 1, dates on SQLite, shipped: the [timestamps recipe](doc/recipes/timestamps.md#dates-on-sqlite) shows how SQLite stores a `Date` and a `CURRENT_TIMESTAMP` default, and the two forms to pick from. Docs 2, `RETURNING old.*` and `new.*` on PostgreSQL 18, was in the [returning tricks recipe](doc/recipes/returning-tricks.md#old-and-new-values) already, with a test. Docs 3, [a number compared with a text column on MySQL](doc/recipes/values-and-structure.md#a-number-matches-text-on-mysql), shipped on 2026-12-27 (#395). Docs 4, `timeout()` doesn't apply to a `stream()`, shipped the same day (#420): knex ignores it, and [`signal(AbortSignal.timeout(ms))`](doc/recipes/streaming.md#limiting-the-time) does it. Docs 6, [what changes with MySQL 9.6 and newer](doc/fork/mysql.md#mysql-9-6-and-newer), shipped in 5.19.2 (#430): a foreign key that the server doesn't check when an index has a `NULL` in the row, with a query for the indexes to look at, and `fn.md5()` and `fn.sha1()`, which need a component.

## Typings

The public types are hand-written in `typings/`, with a check that fails when they and the code drift apart. Since #142, the check also compares the keys of the option types. Argument types and overloads are left to the compile tests in `tests/ts`.

The type of `toJSON()` became recursive in 5.0.0.

The type check of an app takes about half the time and memory since 5.24.0 (#530). It was measured with generated apps: one without query builder classes, one with a class that all models share, and one with a class for each model.

## Examples

The projects in [`examples/`](examples) look like real projects that someone could copy as a start, and CI runs each of them against every change. Items 1 to 5 shipped from 5.2.5 to 2026-12-24. Nothing is planned here now.

## Order of work

Nothing is planned: the items of the sixteenth roadmap are done or dropped.

The check of the issues of knex, mysql2 and objection on 2026-12-27 found nothing new: the knex issues since 2026-12-18 are the fork's own or fixed here already, and [mysql2 #4830](https://github.com/sidorares/node-mysql2/issues/4830), a callback of `execute()` that runs twice, doesn't reach objection, which settles a promise in it.
