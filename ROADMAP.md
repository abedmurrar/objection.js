# Roadmap

What is planned for `@abedmurrar/objection`, in the order it will be worked on inside each section. Rewritten on 2026-12-25 for 5.13.0, after every item of the first roadmap shipped or was dropped.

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

- `[~]` **`fn.grouping()` on PostgreSQL** (#310). It threw that it's a MySQL function. Size: small. Checked: reproduced.

Shipped on 2026-12-25: cancelling queries with an `AbortSignal`, `signal()` in 5.11.0 (#303), `@abedmurrar/objection-optimistic-lock` 1.0.0, an optimistic locking plugin (#305), SQL comment tags, `withSqlTags()` and `sqlTags()` in 5.12.0 (#307), and read replicas, `Model.replicas()`, `usePrimary()` and `withPrimary()` in 5.13.0 (#309).

## Fixes

Fixes 1 to 9 shipped; see the changelog. The new ones, MySQL and MariaDB first:

- `[~]` **Fix 10: `orderBy(column, direction, 'first' | 'last')` drops the sort on the column on MySQL, MariaDB and SQLite.** knex compiles only `order by (v is not null) desc`, so `orderBy('v', 'desc', 'first')` returns `[1, 3, 2, null]` instead of `[null, 3, 2, 1]`. Compile `(v is null) desc, v desc` on MySQL and MariaDB, and the native `nulls first` on SQLite 3.30+. A knex bug that the fork passes through. Size: small. Checked: reproduced on SQLite in memory and in the SQL compiled for `mysql2`.
- `[~]` **Fix 11: upserts on MySQL use the deprecated `VALUES()`.** `onConflict().merge()` and `merge([columns])` compile `col = values(col)`, which MySQL deprecated in 8.0.20, with a warning on every upsert. Use the row alias of 8.0.19+, `insert ... values (...) as excluded on duplicate key update col = excluded.col`, and keep `VALUES()` on MariaDB, which has no row alias, and on older MySQL. An object of updates and `fn.excluded()` keep `VALUES()`: with the alias, MySQL rejects a column without a table in the update as ambiguous. Size: small to medium. Checked: reproduced on MySQL 8.4, which warns (code 1287).
- `[~]` **Fix 12: `forShare().skipLocked()` and `forShare().noWait()` compile `lock in share mode skip locked` on MySQL**, which only takes `SKIP LOCKED` and `NOWAIT` after `FOR SHARE`. Compile `for share` on MySQL 8, and keep `lock in share mode` on MariaDB, where it's right. Size: small. Checked: reproduced on MySQL 8.4 and MariaDB 10.6, which each reject the other's form.
- `[~]` **Fix 13: on SQLite, a single insert into a table whose key isn't the rowid gives the model the rowid.** A `TEXT` key with a database default gets `id: 1` instead of `'6703a6ec'`, so `insertAndFetch()` returns another row, and `insertGraph()` writes the children with the wrong foreign key. Add `returning(id)` on SQLite 3.35+. Size: small. Checked: reproduced in memory.
- `[~]` **Fix 14: `delete().returning('*')` returns a count on SQLite**, because knex leaves `returning` out of deletes there. Emit it, as knex's `mariadb` client does on MariaDB. Size: small. Checked: reproduced in memory.
- `[~]` **Fix 15: many-to-many `patch()` and `delete()` throw `no such column: _rowid_` on SQLite when the related table is `WITHOUT ROWID`.** Filter on the related model's id instead. Size: small. Checked: reproduced in memory.
- `[~]` **Fix 16: 20 `fn` helpers compile on SQLite and fail there with "no such function"**, like `fn.lpad()`, `fn.repeat()` and `fn.stddev()`. Throw when the query is built, as the MySQL-only helpers do on other databases. Size: small. Checked: reproduced in memory.
- `[~]` **Fix 17: a second `onConflict()` replaces the first without an error.** Throw instead. Size: small. Checked: reproduced.
- `[~]` **Fix 18: `patch().ignore()` and `updateFrom()` fail on MySQL with `Cannot read properties of undefined (reading 'apply')`.** Throw an error that says what isn't supported. Size: small. Checked: reproduced.
- `[~]` **Fix 19: `fullOuterJoin()` and `fullOuterJoinRelated()` fail on MySQL and MariaDB with a bare syntax error**, as they have no `FULL OUTER JOIN`. Throw when the query is built, with the union that gives the same rows. Size: small. Checked: reproduced on MySQL 8.4 and MariaDB 10.6.
- `[~]` **Fix 20: `columnInfo('email')` returns every column**, as the argument is read as `{ table }`, and the typings type `columnInfo()` as one column. Return the info of that column, as knex does. Size: small. Checked: reproduced.
- `[~]` **Fix 21: `withGraphJoined()` returns the `INVISIBLE` columns of MySQL and MariaDB**, like a password hash, which `select *` leaves out, as it selects the columns that knex's `columnInfo()` lists. Leave them out of the table metadata. Size: small. Checked: reproduced on MySQL 8.4 and MariaDB 10.6.

To report to knex, after the fixes and with the maintainer's OK: fix 10, fix 12, fix 14, fix 19, `columnInfo(column)` giving every column for a column the table doesn't have, the silent second `onConflict()`, and `whereJsonObject()` comparing JSON as text on SQLite.

Known and left as they are, the same as upstream:

- A custom query builder method or a modifier that reads `tableRefFor()` right after the static `relatedQuery()` gets the table name, not the alias, because the alias depends on the later `for()` or on its use as a subquery. `ref(column).model(ModelClass)` resolves the alias when the query is built (documented in #264).
- `upsertGraph()` counts as a find query, so `$afterFind` runs on its results.
- Deleting related rows of a many-to-many relation leaves the join rows to the cascades of the database.

To decide, as it changes what upstream code gets:

- `[ ]` **`findById(null)` and `deleteById(null)` run `where id = NULL`**, which matches no row, so `findById(null)` resolves to `undefined` without a word. `undefined` throws already. Throwing for `null` too would catch an id that a request left out, but code that relies on `undefined` would break. Size: small. Checked: reproduced on MySQL 8.4.

## Features

MySQL and MariaDB first, then what works on every database:

- `[~]` **Feature 4: generated columns kept out of writes.** `update()` and `patch()` of a fetched model send the generated column back, like `` `titleLower` = 'a' ``, which MySQL, PostgreSQL and SQLite reject. The fork's own soft-delete recipe adds such a column. A static list of read-only columns that are read as usual and never written, also by graph writes. Size: medium. Checked: reproduced in the SQL on all three, and in memory on SQLite.
- `[~]` **Feature 5: index hints**, `forceIndex()`, `useIndex()` and `ignoreIndex()`, on MySQL and MariaDB. Today they need `from(raw(...))`, which loses the default `` `movies`.* `` select, so with a join the joined `id` overwrites the model's. Size: small to medium. Checked: reproduced.
- `[~]` **Feature 6: window frames in `over()`**, like `rows between 2 preceding and current row`, with the keywords checked. `over()` takes only `partitionBy` and `orderBy` today. MySQL 8, MariaDB, PostgreSQL and SQLite. Size: small. Checked: reproduced.
- `[~]` **Feature 7: `isDistinctFrom()` and `isNotDistinctFrom()`** on expressions, a comparison that treats `null` as a value: `<=>` on MySQL and MariaDB, `IS DISTINCT FROM` elsewhere. `whereNot('rating', 7.5)` leaves out the rows where `rating` is `null`, which is what this avoids. Size: small. Checked: reproduced.
- `[~]` **Feature 8: optimizer hints on writes.** knex drops `hintComment()` on `update()`, `patch()` and `delete()` (knex#6640). Add them in the fork until knex does. Size: small. Checked: reproduced.
- `[~]` **Feature 9: `explain()`**, which resolves to the plan of a query, `EXPLAIN FORMAT=TREE` or `EXPLAIN ANALYZE` on MySQL, with the values kept as bindings. Size: small. Checked: idea.
- `[~]` **Feature 10: `joinLateral()` and `leftJoinLateral()`**, on MySQL 8.0.14+ and PostgreSQL. MariaDB has no `LATERAL`, so it throws there. `limitPerParent()` already covers the first rows of each parent. Size: medium. Checked: reproduced (raw only today).
- `[~]` **Feature 11: settings for one transaction**, like `{ settings: { 'app.tenant_id': 7, statement_timeout: '5s' } }`, sent with `set_config(name, value, true)` after `BEGIN` on PostgreSQL, for row-level security and timeouts. PostgreSQL only: MySQL has no setting that ends with the transaction. Size: small to medium. Checked: reproduced (raw only today).
- `[~]` **Feature 12: `whereJsonPathExists(column, path)`**, the jsonpath `@?` operator of PostgreSQL, which knex rejects. Size: small. Checked: reproduced.
- `[~]` **Feature 13: JSON field expressions and the `whereJson*` methods on SQLite**, with `->>`, `json_set()` and `json_each()`. They throw "only supported on postgres and mysql" today. Size: medium to large. Checked: reproduced.
- `[~]` **Feature 14: constraint errors as field errors.** A `UniqueViolationError` on the `users_email_unique` constraint becomes a `ValidationError` on `email`, from a map of constraint names to fields. From the report "ORM ideas from other languages" (Ecto's changesets). Size: medium. Checked: idea.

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

Optimizations 1 to 5 shipped; see [the SQL cache](doc/fork/performance.md#the-sql-cache) and [Prepared statements](doc/fork/performance.md#prepared-statements). The new ones are measured before they're built:

- `[~]` **Optimization 6: an `EXPLAIN` check in CI** of the SQL of eager loading, `page()`, `cursorPage()` and `limitPerParent()` on MySQL and MariaDB, at 10, 1,000 and 10,000 keys, which fails on a full scan. From the report "ORM lessons from GitHub issues". Size: medium. Checked: idea.
- `[~]` **Optimization 7: whether MySQL uses a JSON index for the fork's JSON paths.** The fork binds the path with a quoted key, `JSON_EXTRACT(metadata, ?)` with `'$."tagIds"'`. Check on MySQL 8.4 that a functional index and a multi-valued index match it, also with `usePreparedStatements`, and change the SQL if they don't. Size: small. Checked: idea (needs a database).
- `[~]` **Optimization 8: batch writes on SQLite.** `insertGraph()` inserts 100 rows a statement there: 200 people with 5 pets each took 21 ms instead of 69 ms. Rows with different columns go in statements of their own, which also fixes `insert([...])` writing `NULL` for the columns some rows leave out. Eager loads take 10,000 keys a query with SQLite 3.32+, 5% faster for 5,000 owners. Size: medium. Checked: measured.
- `[~]` **Optimization 9: `*AndFetch()` with `RETURNING`** on PostgreSQL, instead of the select after the write: 306 to 182 µs for `patchAndFetchById()`, 317 to 156 µs for `insertAndFetch()`. Not SQLite, where a write to a file takes about 6.5 ms either way. Size: medium. Checked: measured.
- `[~]` **Optimization 10: `= ANY(?)` with one array instead of an `IN` list on PostgreSQL**, for two or more numbers or strings: `findByIds()` of 100 ids 299 to 256 µs, 1,000 ids 1,738 to 1,192 µs, and with the SQL cache 323 to 243 µs for 100. One value stays `in (?)`, which was 3% faster. Size: small to medium. Checked: measured.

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

- `[~]` **Values and structure**: which arguments are bound and which become SQL (identifiers, operators, directions, `castTo()`, `raw()`, modifier names, relation expressions), with a `toSQL()` test for each.
- `[~]` **Settings that change results**: on MySQL, `utf8mb4`, `DECIMAL` returned as strings, strict `sql_mode`, `max_prepared_stmt_count`, mysql2's local time zone and `BIGINT` past 2^53; on SQLite, `foreign_keys` (off with `sqlite3`, on with `better-sqlite3`, so cascades differ), `busy_timeout`, WAL, `Date` values bound as milliseconds, case-insensitive `whereLike()`, and `fn.now()` in whole seconds. The checks found that `whereLike()` failed on MySQL and MariaDB with utf8mb4, fixed in #338.
- `[~]` **Advisory locks**: `GET_LOCK()` on MySQL and MariaDB, which runs once per row in a model query and belongs to one connection, and `pg_advisory_xact_lock()` on PostgreSQL, in the locking recipe.
- `[~]` **Full-text search**: `fn.match()` on MySQL, `tsvector` with a GIN index on PostgreSQL, FTS5 on SQLite.
- `[~]` **Rows from JSON arrays** with `JSON_TABLE()` (MySQL 8.0.4+, MariaDB 10.6+, PostgreSQL 17).
- `[~]` **Totals with `WITH ROLLUP`** and grouping sets, in the reports recipe.
- `[~]` **PostgreSQL**: `MERGE`, `ON CONFLICT ON CONSTRAINT` and partial-index conflict targets (SQLite too), `RETURNING old.*` and `new.*` on 18.
- `[~]` **MariaDB's system-versioned tables**, `FOR SYSTEM_TIME AS OF`, and what happens to the relations of such a query.
- `[~]` **Transactions that are never finished**: a `startTransaction()` without a commit or rollback holds a connection of the pool.
- `[~]` **Soft deletes with a view**, the option Ecto's maintainers suggest, in the soft-deletes recipe.
- `[~]` **PostgreSQL `COPY` for bulk loads**: a recipe with a helper on `pg-copy-streams`, 100,000 rows in 145 ms instead of 568 ms with `insert()` in batches of 1,000, and an upsert through a temporary table. No API: the helper is 40 lines that the page tests.
- `[~]` **Fetched or joined**: when to use `withGraphFetched()` and when `withGraphJoined()`, with times on MySQL, MariaDB and PostgreSQL, and how `limit()` counts joined rows.
- `[~]` **Hidden columns**: a password hash kept out of every response with `$formatJson()`, and out of the queries with `INVISIBLE` on MySQL and MariaDB.

## Typings

The public types are hand-written in `typings/`, with a check that fails when they and the code drift apart. Since #142, the check also compares the keys of the option types. Argument types and overloads are left to the compile tests in `tests/ts`.

The type of `toJSON()` became recursive in 5.0.0.

## Examples

The projects in [`examples/`](examples) look like real projects that someone could copy as a start, and CI runs each of them against every change. Items 1 to 5 shipped from 5.2.5 to 2026-12-24. Nothing is planned here now.

## Order of work

What gets picked next, across the sections, when nothing else is asked for:

1. Fixes 10, 11 and 12 (MySQL and MariaDB).
2. Fixes 13 and 14 (SQLite data and results).
3. Feature 4, generated columns.
4. Fixes 15 to 18.
5. Features 5 to 8.
6. Optimizations 6 and 7.
7. The docs and recipes, between the items above.
8. Features 9 to 14, then optimizations 8 to 10.
