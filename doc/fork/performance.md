# Performance

The fork does less work per query than objection.js 3.1.5. The generated SQL and the results are the same; the difference is in the work objection does around the database.

## What is faster

| Change                                 | What it affects                                                                                                                                                                                                                                                                   |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bound classes share their validator    | A class bound to a knex instance with `bindKnex()` or `bindTransaction()`, which happens for every transaction that uses them, used to create a validator of its own: two Ajv instances and a new compile of the schema. It now uses the validator of the class it is bound from. |
| Faster deep clone                      | `toJSON()` clones the object and array attributes of every model, and validation clones the input when the schema has default values. Every value is now cloned without lodash, with the same result as lodash's `cloneDeep`, and the package no longer ships a copy of it.       |
| Schema defaults checked once           | Validation used to walk the whole schema on every validate to find out whether it has default values. The answer is now cached per schema.                                                                                                                                        |
| No relation parsing without relations  | `fromJson()` and the other methods that turn JSON into models skip the relation parsing, and its allocations, when the JSON has no relations.                                                                                                                                     |
| Joined rows parsed without string keys | `withGraphJoined()` used to build and hash a key like `/1/pets/3/toys/7` for every table of every row. Models are now looked up by id in a map per parent and relation.                                                                                                           |
| Static hooks only when they exist      | Every query used to create the arguments of the static hooks (`beforeFind`, `afterInsert`, ...) and call them, even when the model doesn't define them.                                                                                                                           |
| Operation walks without allocations    | A query walks its list of operations about twenty times while it is built and executed. The walks no longer allocate functions, and checking whether a query is a find takes one walk instead of five.                                                                            |
| Operations summarized once (4.2.5) | A query asked the same questions about its operations over and over: a plain find walked them 17 times, and most walks found nothing. It now keeps a summary of them, its hooks and the kinds of its operations, made by one walk and kept up to date when operations are added: `findById()` takes 18.7% fewer instructions, a find 8.0% fewer, a delete with a where 14.6% fewer. |
| Faster keys for ids                    | Relations and graphs are matched by keys made from ids. Numbers and strings, which almost all ids are, are now converted first.                                                                                                                                                   |
| Eager loads matched by number keys | `withGraphFetched()` and `fetchGraph()` put the related rows of each owner together in a map by the owner's key, which was a string like `k_17` made for every row. A key of one column is now the number itself, when its string is the number's, so `1` and `'1'` still match. In a profile of loading `[pets.toys, movies]` for 10,000 people, the time to match the rows went from 65 to 80 ms per load down to 26 to 29 ms. The owner ids for the query are also taken without an array for each owner: 13 to 14 ms per load instead of 17 to 18 ms. |
| Hooks run without promises (4.1.3)     | Every phase of a query (`onBefore1` ... `onAfter3`, `runBefore()`, `runAfter()`) used to chain promises and await each hook, about 40 promises per query, even with no hooks. The hooks now run one after another and only wait when a hook returns a promise.                  |
| Graph inserts in one query per table on MySQL (4.1.2) | `insertGraph()` and `upsertGraph()` inserted one row per query on MySQL. They now insert the rows of a table together, as on postgres: a person with 2 pets with 2 toys each takes 3 inserts instead of 7.                                                                         |
| Graph unrelates in one statement (4.2.3) | `upsertGraph()` deletes the join rows of the many-to-many rows it unrelates by the ids of both sides in one statement. MySQL fetched their ids in a separate query first: an `upsertGraph()` that unrelates one item takes 4.6 ms instead of 5.1 ms on MySQL 8.4. See [Many-to-many writes](./mysql.md#many-to-many-writes). |
| Deletes without promises (4.2.7) | Every delete waited on two promises, from its `beforeDelete` and `afterDelete` hooks, even when the model has neither. They now return right away without them, and a query with one where operation skips looking for where clauses to group: `deleteById()` takes 16.2% fewer instructions, a delete with a where 12.0% fewer, and on MySQL 8.4 a `deleteById()` takes 206.0 µs instead of 216.4 µs. |
| Rows written to models directly | Every row of a query went through `fromDatabaseJson()`, `$setDatabaseJson()` and `$parseDatabaseJson()`, and with `snakeCaseMappers()` it was copied into a mapped object before it was copied onto the model. `withGraphJoined()` built such an object for every model of every row. When a model class keeps these methods, the columns are now written to the model directly: `withGraphJoined()` takes 22.5% fewer instructions, `withGraphFetched()` 13.8% fewer, and 1000 rows with `snakeCaseMappers()` 22.2% fewer. |
| Rows copied without a key array | Every query that returns rows of a model class that keeps the default database JSON methods. The columns of a plain row are copied with `for...in`, which reads the keys V8 caches for the row's shape, instead of an `Object.keys()` array for each row. That array was 12% of the memory that `withGraphFetched('[pets.toys, movies]')` of 10,000 people allocated: 430 MB for five loads before, 377 MB after. In a CPU profile of the same loads, copying rows took 13 to 23% less time and the garbage collector 4 to 6% less. Rows with another prototype, like the `mysql` driver's `RowDataPacket`s, and every row while `Object.prototype` has an enumerable property, still use `Object.keys()`, so inherited properties never become properties of the models. |
| Many-to-many models keep fast properties | `withGraphFetched()` and `fetchGraph()` of a `ManyToManyRelation`. The query selects the owner's join columns under temporary aliases to find each row's owner. They were copied to the models and then deleted, and a `delete` turns an object into a dictionary for good, whose properties V8 reads several times slower. The models are now created without them, and the owner keys come from the rows. After loading `[pets.toys, movies]` for 10,000 people, reading the 20,000 movies' columns took 4.5 to 5.8 ms instead of 21.1 to 21.6 ms, and `toJSON()` of the result 88 to 103 ms instead of 108 to 128 ms. The load allocated 9% less. |
| Related models of a narrow `select()` keep fast properties | `withGraphFetched()` and `fetchGraph()` through a modifier whose `select()` leaves out the join column, like `pets(onlyName)` with `select('name')`, in every kind of relation. The query selects the column to find each row's owner, and deleted it from the models afterwards, which made them dictionaries. The models are now created without it, and the owner keys come from the rows. Loading 100 people with 1,000 such pets and reading them took 1.70 ms instead of 2.29 ms on MySQL 8.4 (medians of five runs), and 3.12 ms instead of 3.56 ms on SQLite. A load without such a modifier takes the same time as before. |
| Models of a narrow `select()` keep fast properties | `withGraphFetched()` on a query whose `select()` leaves out the columns its relations are loaded by, like `Person.query().select('name').withGraphFetched('pets')`. The query selects them too, and deleted them from the models after loading the relations, which made the models dictionaries. The models are now copied without them, before any hook sees them. Loading 1,000 people with 1,000 pets this way and reading them took 4.23 ms instead of 4.53 ms on MySQL 8.4 (medians of five runs), and 6.99 ms instead of 7.56 ms on SQLite. |
| No array of unread eager results | `withGraphFetched()` and `fetchGraph()` copied the related models of each relation into one more array after loading them, which nothing read: the queries assign the models to their owners themselves. Loading `[pets.toys, movies]` for 10,000 people allocated 368.5 MB per five loads instead of 380.2 MB. |
| `*AndFetch()` in one statement on PostgreSQL | `insertAndFetch()`, `patchAndFetchById()`, `patchAndFetch()`, `updateAndFetchById()` and `updateAndFetch()` read the written row back with `returning *` in the write, instead of a find query after it. On PostgreSQL 18 on the same machine, `patchAndFetchById()` took 182 µs instead of 306 µs, and `insertAndFetch()` 156 µs instead of 317 µs (medians of five runs of 3,000 calls); a server across a network saves a whole round trip more. The find query stays when it would do something the write doesn't, like a `$afterFind()` hook or a `select()`, see [insertAndFetch()](/api/query-builder/mutate-methods.md#insertandfetch). On SQLite, where a write to a file took about 6.5 ms either way, it stays too. |
| `= any(?)` lists on PostgreSQL | `findByIds()`, `whereInComposite()` of one column, and the queries of eager loading, relating and unrelating write a list of two or more numbers or strings as `column = any(?)` with one array, instead of `column in (?, ?, ...)` with a placeholder for each value. postgres plans both the same, with the same index, but has less to parse, and the SQL cache has one shape for every length. On PostgreSQL 18 on the same machine (medians of five runs), `findByIds()` of 100 ids took 256 µs instead of 299 µs and 1,000 ids 1,192 µs instead of 1,738 µs, and `withGraphFetched('pets')` of 1,000 owners 4,665 µs instead of 5,116 µs. With `useSqlCache`, 100 ids took 243 µs instead of 323 µs. One value stays `in (?)`, which postgres turns into `= ?`: `= any(?)` of one value took 3% more time. Values of mixed types, booleans, dates and `bigint`s keep the `IN` list, as do the other databases. |
| Graph inserts in batches on SQLite (5.14) | `insertGraph()` and `upsertGraph()` insert the new rows of a table 100 at a time on SQLite too, like on postgres and MySQL, instead of one statement per row. Rows that don't have the same columns go in statements of their own, since SQLite has no `DEFAULT` in the values of an insert. In a transaction on a file database, 200 people with 5 pets each, in two sets of columns, took 21 ms instead of 69 ms, and 10 people 8.2 ms instead of 10.2 ms. Eager loads fetch a relation for up to 10,000 owners a query instead of 999 with SQLite 3.32 and newer: the pets of 5,000 people took 25.0 ms instead of 26.3 ms in memory, and 25.6 ms instead of 27.3 ms in a file (medians of 11 rounds, alternating). |
| JSON paths that match an index on MySQL | `ref()` and the `whereJson*` methods bound the JSON path as `'$."year"'`, so no functional or multi-valued index matched it and MySQL scanned the table. A path of plain keys is now written as `'$.year'`: on 50,000 rows a `castInt()` comparison went from 19.9 ms to 1.0 ms. See [Indexes on JSON fields](mysql.md#indexes-on-json-fields). |
| Pages without a count | `page()` and `range()` leave out the query that counts the rows when the page has fewer rows than it asked for, which tells the total. A page of 10 with 7 rows took 301 µs instead of 588 µs on MySQL 8.4 |
| Counts without subqueries | On MySQL, the count of `page()`, `range()` and `resultSize()` leaves out the subqueries that the query selects, which MySQL ran for every counted row. With one, like the number of reactions of each message, a count of 20,000 rows takes 2.2 instead of 37.3 ms, and a page of 20 of them 14.4 instead of 49.5 ms. With two, it's 2.1 instead of 71.3 ms and 14.6 instead of 83.7 ms (the middle one of three medians of 25 runs each, on MySQL 8.4 on a GitHub runner, 5.22.0). MariaDB, PostgreSQL and SQLite don't run them for a count |
| Counts without unused joins | The count of `page()`, `range()` and `resultSize()` with `withGraphJoined()` leaves out the left joins when nothing else in the query uses a joined relation, which the SQL of the query without them shows. A count of 20,000 movies with two reviews each takes 2.2 instead of 24 ms on MySQL 8.4, 3.0 instead of 17 ms on MariaDB 13.1 and 3.1 instead of 8.5 ms on PostgreSQL 19. With the director of each movie it's 2.3 instead of 7.5 ms on MySQL, and the same as before on MariaDB and PostgreSQL, which skip that join themselves (medians of 25 runs on a GitHub runner, 5.22.0) |
| Writes with subqueries on MariaDB | Updates and deletes with a subquery, like `delete().whereExists(...)`, `relatedQuery('reviews').for(movies).patch()` and a many-to-many `movie.$relatedQuery('actors').delete()`. MariaDB before 11.1 read and locked the whole table for them, and later versions still did for an `exists`. They're now written so that it finds the rows by an index: with 20,000 people, deleting the two actors of a movie takes 0.8 instead of 59 ms on MariaDB 10.6. See [Updates and deletes with subqueries](./mysql.md#updates-and-deletes-with-subqueries). |
| Writes with a subquery and a limit | MySQL ran the subquery of an update or a delete with a `limit()` for each row, and read and locked the table until it had enough rows. The rows are now picked by a select with the same conditions, which finds them by an index: a `delete().whereIn(...).limit(100)` of which 6 rows match takes 0.7 instead of 38 ms with 40,000 reviews on MySQL 8.4. MariaDB gets it where it's faster too. See [Writes with a subquery and a limit](./mysql.md#writes-with-a-subquery-and-a-limit). |
| Graph writes without a `jsonSchema` (5.16.1) | `insertGraph()` and `upsertGraph()` copied each model to validate it, with a deep copy of its JSON values, also when the model class has no `jsonSchema` and no hook that sees the copy. On a real MySQL 8.4, an `insertGraph()` of a person with 2 pets with 2 toys each took 1.4% less time on one GitHub runner and 4.2% less on another, and 4.1% less with 1.7 kB of JSON in each row, 1.98 ms instead of 2.06 ms. |
| `updateBatchSize` of `upsertGraph()` (5.17) | Off by default. `{ updateBatchSize: 500 }` updates the changed rows of a table in one statement instead of one each: an upsert that changes 70 rows of three tables took 2.4 ms instead of 8.2 ms on MySQL 8.4. See [the batch size of graph updates](./mysql.md#the-batch-size-of-graph-updates), also for unique keys. |
| `stream()` without knex's second stream (5.19.1) | knex pipes the stream of the driver to one of its own, which copies each row to call the `postProcessResponse` of its config. `stream()` now reads the rows from the driver's stream and calls it itself, on MySQL, MariaDB and PostgreSQL. See [Streams](#streams). |
| JSON columns without a copy (5.19.3) | Inserts and updates of a model with [jsonAttributes](/api/model/static-properties.html#static-jsonattributes). Each object and array of the model was copied, and those of the JSON columns were then turned into strings, which left the copies unused. They're now turned into strings directly. An update also converted its model twice, the first time only to see whether it has anything to write, and now finds that out from the names of its properties. An update by id with a JSON value of 2 kB took 10.3 µs of objection's own time instead of 32.9 µs (`bench/compare.js` on a GitHub runner, medians of 5 rounds). On MySQL 8.4, an `insertGraph()` of 7 rows with 1.7 kB of JSON each took 2.16 ms instead of 2.30 ms, 6% less. A class with its own `$formatDatabaseJson()` still gets the copies, since it can change them, and converts twice for an update. |
| Transactions load their module once (5.19.4) | `Model.transaction()` and `Model.startTransaction()` called `require()` for objection's transaction module each time, and Node.js looks a loaded module up again on every call. It's kept now. An empty transaction on MySQL 8.4 took 267 µs instead of 285 µs, and 263 instead of 273 µs with a pool of one connection. `knex.transaction()` took 263 and 254 µs (`bench/real-db.js` with transactions, on a GitHub runner, medians of 5 rounds) |
| Many query builder classes | Apps with a query builder class for each model. V8 looks up each field and method of an object again when it meets more than four classes of them, and a find uses about 70 of its builder. The 29 fields, and the methods that only objection calls, are in one object of the same class now. With 60 builder classes, a find takes 16.9 instead of 42.4 µs without the database, a find by id 19.7 instead of 44.5, a patch 21.2 instead of 43.7, an insert 25.6 instead of 49.0 and a `withGraphFetched()` 56.9 instead of 92.0. With one class, they take as long as before: 12.2 and 12.5 µs for a find |
| `page()` counts while its relations load | `page()` and `range()` with `withGraphFetched()` started the count of a full page after the queries of its relations. They run at the same time now, except in a transaction, which has one connection. A page of 20 movies with their 4,000 reviews and a count of 200,000 rows takes 18.9 instead of 23.5 ms on MySQL 8.4, and 10.4 instead of 12.6 ms on PostgreSQL 19. A page that isn't full needs no count, as before |

## Benchmarks

Measured with the [benchmarks in the repository](https://github.com/abedmurrar/objection.js/tree/main/bench) on Node.js 24. They were run against 4.0.0-alpha.0, the release of the fork before these changes. That release has the same implementation of these parts as objection.js 3.1.5.

| Operation                                              |   Before |    After |     Change |
| ------------------------------------------------------ | -------: | -------: | ---------: |
| A validated insert in a new transaction (`bindKnex()`) |  1.44 ms | 122.7 µs | **−91.5%** |
| Validating 1000 models with default values             |  2.71 ms |  1.23 ms | **−54.8%** |
| `toJSON()` of 1000 models with JSON attributes         |  2.34 ms |  1.31 ms | **−44.0%** |
| `withGraphJoined('pets.toys')` of 100 persons          |  1.51 ms |  1.21 ms | **−19.5%** |
| `findById()`                                           |  34.4 µs |  27.7 µs | **−19.4%** |
| `insert()` of 1 row                                    |  14.4 µs |  11.8 µs | **−18.6%** |
| `upsertGraph()` of 20 persons with pets                |  3.97 ms |  3.38 ms | **−14.7%** |
| A find returning 1 row                                 |  18.0 µs |  15.6 µs | **−13.6%** |
| `insertGraph()` of 50 persons with pets, validated     |  1.17 ms |  1.02 ms | **−12.6%** |
| A batch `insert()` of 100 rows                         | 181.9 µs | 161.2 µs | **−11.4%** |
| Building a query with expressions                      |  56.9 µs |  52.1 µs |  **−8.4%** |

Cloning without lodash was measured separately, against the fork just before the change:

| Operation                                                                          |   Before |   After |     Change |
| ---------------------------------------------------------------------------------- | -------: | ------: | ---------: |
| `toJSON()` of 1000 models whose JSON attributes hold a class instance, Map and Set | 24.91 ms | 3.19 ms | **−87.2%** |

Models whose JSON attributes hold only plain objects, arrays and dates are cloned as before.

These measure objection's own work, against a mocked database. With a real database, the database's time comes on top: reading 1000 rows from SQLite, for example, is mostly SQLite's time and the `JSON.parse()` of the JSON columns, and is about 6% faster. The full results, including the end-to-end runs on SQLite, are in [bench/README.md](https://github.com/abedmurrar/objection.js/blob/main/bench/README.md).

### Since 4.1

Measured as the CPU instructions per operation (`bench/count.js`), which unlike times barely depend on what else runs on the machine:

| The change of 4.1.3, against 4.1.1 | Change     |
| ---------------------------------- | ---------: |
| `findById()`                    | **−27.2%** |
| `delete()` with a where clause  | **−14.2%** |
| A find returning 1 row          | **−11.5%** |
| `insert()` of 1 row             | **−10.5%** |
| `findById()` on SQLite          |  **−7.4%** |

The scenarios that are dominated by rows, graphs and validation are unchanged by it. On a real MySQL, the batched graph inserts of 4.1.2 made a nested `insertGraph()` (a person with 2 pets with 2 toys each, in a transaction) go from 29% slower than objection.js 3.1.5 to 16% faster: it runs 5 queries instead of 9.

## The SQL cache

`static useSqlCache = true` on a model class (off by default) caches the compiled SQL of its plain queries by their shape, and runs a query of a known shape with its new values, without building and compiling it in knex again. A shape is what the query does without its values: `findById(1)` and `findById(2)` have the same shape. Only `findById()`, `findByIds()` and the queries of eager loading by one column, `where()`, `whereIn()`, `whereNull()`, `whereBetween()` and their variants of columns with plain values, `select()` of columns, `orderBy()`, `limit()`, `offset()`, `first()`, `delete()`, `patch()` and `update()` of plain values and `insert()` of one row are cached, and the first run of each shape checks that knex bound exactly the values the cache read. See [useSqlCache](/api/model/static-properties.md#static-usesqlcache) for what is cached and what isn't.

On MySQL 8.4 through mysql2, with one connection, the median of 7 rounds of 3000 queries each, measured against knex building the same query:

| Query                                       | knex     | Without the cache  | With the cache     | Less in all |
| ------------------------------------------- | -------: | -----------------: | -----------------: | ----------: |
| `findById()`                                | 99.6 µs  | 103.7 µs (+4.1 µs) | 100.8 µs (+1.2 µs) |          3% |
| `where()`, `orderBy()`, `limit()` of 10 rows | 111.3 µs | 124.9 µs (+13.6 µs) | 117.7 µs (+6.5 µs) |          6% |

With the cache, a `findById()` takes 1.2 µs more than knex instead of 4.1 µs, 72% less; the find of 10 rows takes 53% less on top of knex. A first run of the same benchmark gave 4% and 7% less in all. The time of a query on a real database is mostly the round trip, so the cache matters most for many small queries.

With the round trip, through `bench/orms` with `--contenders fork,fork-sql-cache` on 4.17.0 (2026-12-20), median of 5 rounds, MySQL 8.4 and postgres 18 in Docker:

| Scenario         | MySQL, without | MySQL, with | postgres, without | postgres, with |
| ---------------- | -------------: | ----------: | ----------------: | -------------: |
| `findById()`     |       277.6 µs | 247.2 µs (-12%) |      187.4 µs | 173.0 µs (-8%) |
| Find 100 rows    |       441.3 µs | 384.7 µs (-13%) |      397.6 µs | 391.6 µs (-2%) |
| Find 1000 rows   |       941.2 µs | 876.3 µs (-7%) |       1.12 ms |  1.11 ms (-1%) |
| Update by id     |        3.74 ms | 3.69 ms (-1%) |        224.6 µs | 210.1 µs (-6%) |
| `deleteById()`   |       276.2 µs | 251.4 µs (-10%) |      184.9 µs | 173.1 µs (-6%) |
| `upsertGraph()`  |       16.33 ms | 15.43 ms (-6%) |        2.72 ms |  2.72 ms (0%) |

An `insert()` of one row took 270 µs instead of 277 µs with the cache, on a MySQL 8.4 that doesn't wait for the disk at a commit (`bench/real-db.js` in the benchmark workflow, medians of 5 rounds). The same run had 260 instead of 272 µs for `findById()` and 300 instead of 316 µs for a `patch()` by id. When MySQL waits for the disk, that hides what the cache saves on a write.

The queries of `withGraphFetched()` find the related rows of all the owners with `IN (...)`, one placeholder per owner, so each number of owners was SQL of its own and they weren't cached. The list is now padded by repeating its last value to one of 32 lengths, and each length is cached. With `useSqlCache` on every model, loading `pets.toys` of 91 to 100 people on MySQL 8.4, which pads the queries to 2 lengths each, took 6 to 11% less CPU time in Node per load: two builds in one process, alternating, 20 rounds of 100 loads each, in both orders (1.811 against 1.608 ms, and 2.034 against 1.919 ms). The machine was busy, so the exact figure is uncertain. On PostgreSQL the lists aren't padded since 5.14: they're one array, see `= any(?)` lists on PostgreSQL above.

The queries of many-to-many relations are cached too (5.19.5). They join the join table and select the owner's key from it, which takes knex longer to build than the query of another relation. With `useSqlCache` on the related class, loading the relation of one row took 167.9 µs instead of 195.2 µs on MySQL 8.4, and of ten rows 220.3 µs instead of 246.4 µs, with three related rows each (medians of 5 rounds on a GitHub runner). It takes 26.7% fewer CPU instructions on the mocked knex of `bench/count.js`.

So are the other common where clauses: `where({ ... })`, `whereNot()`, `whereNull()`, `whereBetween()`, `whereIn()`, a `null` and the `or` variants. A find with `where({ firstName, lastName })`, `whereIn()` of three values and `whereNotNull()` took 185.8 µs instead of 195.0 µs on MySQL 8.4, and one with `where()` and `orWhere()` 146.2 µs instead of 150.5 µs (medians of 15 rounds on a GitHub runner). The first kind takes 32% fewer CPU instructions on the mocked knex. How objection groups the clauses with an `or` depends on all of them, so 400 random queries are compared with the same query without the cache on each database (`tests/integration/misc/sqlCacheWhere.js`).

The query that counts the rows for `resultSize()`, `page()` and `range()` is cached when the query it counts is. knex wraps that query in `select count(*) from (...)`, which it built again for each page. A `resultSize()` took 224.6 µs instead of 240.6 µs on MySQL 8.4, and a page of 5 with 5 rows, which runs both queries, 428.0 µs instead of 470.2 µs (medians of 10 rounds on a GitHub runner).

So are `count()`, `max()` and the other aggregates of a column, and `groupBy()`. A `count()` of a filter took 266.0 µs instead of 277.1 µs on MySQL 8.4, and a `max()` for each group 215.6 µs instead of 237.1 µs (medians of 10 rounds on a GitHub runner). A query with `max()`, `count()` and `groupBy()` takes 31.6% fewer CPU instructions on the mocked knex.

So are `withGraphJoined()` and `joinRelated()` of relations without modifiers. The key has the tables, the compared columns and the selected columns of the joins, so objection still works those out, and knex no longer builds the query from them. Finding a row by id with one joined relation took 404.6 µs instead of 433.1 µs on MySQL 8.4, with two 452.4 µs instead of 481.6 µs, and a `joinRelated()` 297.6 µs instead of 318.3 µs (medians of 10 rounds on a GitHub runner).

And so are these clauses with a `ref()` of a column, like `where(Person.ref('age'), '>', 20)` (5.22.0). A query with one was built each time. Ten rows by a `where()` and an `orderBy()` with refs took 103.4 µs instead of 119.7 µs on MySQL 8.4, and a `whereIn()` of three ids 91.0 µs instead of 104.5 µs (medians of 10 rounds on a GitHub runner).

### Prepared statements

`static usePreparedStatements = true`, on top of the cache, runs the queries that the cache runs again with the driver's `execute()` on MySQL and MariaDB, so the server parses and plans each shape once for each connection. Measured on 2026-12-25 with one connection, the median of 7 rounds of 5,000 queries, each with the cache:

| Driver and server | `findById()` | `where()`, `orderBy()`, `limit(20)` | `patch()` by id |
| --- | --- | --- | --- |
| `mysql2`, MySQL 8.4 | 110 → 103 µs (-6%) | 143 → 135 µs (-6%) | 109 → 107 µs (-2%) |
| `mariadb`, MariaDB 10.6 | 125 → 113 µs (-10%) | 162 → 149 µs (-8%) | 110 → 99 µs (-10%) |
| `mysql2`, MariaDB 10.6 | 119 → 111 µs (-7%) | 154 → 141 µs (-8%) | 111 → 105 µs (-5%) |

See [Prepared statements](/recipes/sql-cache.md#prepared-statements) for what it changes and the server's limit on statements.

## Compared with other ORMs

`bench/orms` runs the same scenarios on a real MySQL 8.4 through the mysql2 driver with this fork, objection 3.1.5 and 4.4.2, raw knex, kysely, drizzle-orm, sequelize, typeorm and mikro-orm, each with its own API. These are the results of 5.19.2 (2026-12-27) from the [benchmark workflow](https://github.com/abedmurrar/objection.js/actions/workflows/benchmark.yml), on a GitHub runner with Node.js 24.24 and MySQL in Docker, median time per operation of 3 rounds, all from one run. The other contenders are knex 3.3.0, kysely 0.29.10, drizzle-orm 0.45.4, sequelize 6.37.8, typeorm 1.1.4 and mikro-orm 7.2.16. MySQL didn't wait for the disk at a commit (`innodb_flush_log_at_trx_commit = 0`, `sync_binlog = 0`), because on a server that does, the disk is most of the time of a small write and hides the difference between the libraries.

| Scenario                         | This fork | objection 3.1.5 | objection 4.4.2 | Fastest other ORM     | knex (no ORM) |    kysely |
| -------------------------------- | --------: | --------------: | --------------: | --------------------- | ------------: | --------: |
| Find by id                       |  345.4 µs |        358.4 µs |        385.7 µs | typeorm, 358.5 µs     |      294.2 µs |  250.8 µs |
| Find 100 rows                    |  434.8 µs |        456.2 µs |        516.6 µs | drizzle-orm, 459.7 µs |      366.4 µs |  334.8 µs |
| Find 1000 rows                   |  828.2 µs |        902.7 µs |         1.34 ms | drizzle-orm, 1.23 ms  |      714.1 µs |  683.5 µs |
| Insert one row                   |  358.0 µs |        366.0 µs |        389.1 µs | drizzle-orm, 324.2 µs |      296.9 µs |  281.6 µs |
| Batch insert of 100 rows         |   1.02 ms |    not on MySQL |    not on MySQL | mikro-orm, 1.04 ms    |      898.9 µs |  973.6 µs |
| Update by id                     |  403.1 µs |        423.6 µs |        451.6 µs | drizzle-orm, 344.4 µs |      333.7 µs |  304.5 µs |
| Delete by id                     |  309.3 µs |        333.5 µs |        360.1 µs | drizzle-orm, 262.8 µs |      257.2 µs |  231.1 µs |
| Eager loading, separate queries  |   2.85 ms |         3.06 ms |         3.72 ms | drizzle-orm, 3.29 ms  |       2.37 ms |   2.35 ms |
| Eager loading, one query         |   2.42 ms |         2.74 ms |         3.50 ms | typeorm, 2.96 ms      |       1.77 ms | 130.99 ms |
| Transaction, insert and update   |   1.27 ms |         1.28 ms |         1.33 ms | drizzle-orm, 1.08 ms  |       1.08 ms |  946.2 µs |
| Nested insert                    |   1.82 ms |         2.72 ms |         3.12 ms | mikro-orm, 1.73 ms    |       1.85 ms |   1.69 ms |
| `upsertGraph()`                  |   3.65 ms |         3.62 ms |         4.55 ms | none has one          |               |           |
| `upsertGraph()` in a transaction |   4.46 ms |         4.48 ms |         5.38 ms | none has one          |               |           |

The nested insert is a person with 2 pets with 2 toys each, in a transaction. The delete is of an id that doesn't exist, so that every round finds the same rows. kysely's and drizzle-orm's eager loading in one query build the graph from JSON aggregates, which is slow on MySQL.

Among the ORMs, the fork was the fastest at finding rows, at eager loading, with separate queries or with one, and at the batch insert, there by 2%, which is within the spread. It wasn't at the small writes. drizzle-orm took 9% less time to insert a row, 15% less to update one and 15% less to delete one, and 15% less for the transaction. typeorm was ahead at these four too, by 1% to 9%, mikro-orm at the insert, the transaction and, by 5%, the nested insert, and sequelize was even at the delete. [The next section](#with-the-cache-and-prepared-statements) shows what the fork's two settings change about that, and why it's behind.

Compared with objection.js 3.1.5 in the same run, the fork took 33% less time for the nested insert, 12% less for eager loading in one query and 7% less with separate queries, 8% less to find 1000 rows, 5% less to find 100 and 4% less to find one by id, 7% less to delete a row, 5% less to update one and 2% less to insert one. The transaction and `upsertGraph()`, with or without one, took the same time within 1%.

knex and kysely, which are query builders and don't create models, are faster than every ORM at the small queries. The fork builds on knex, so knex's own work per query is part of every query: a find by id took 51 µs more than knex (1.17 times knex) and 95 µs more than kysely. kysely also uses mysql2's connection pool, but that explains only a part of its lead. With mysql2's pool the fork took 12% less time to find a row by id, 6% less to update one and 9% less to delete one, in the run of the next section. See [mysql2's own connection pool](./mysql.md#mysql2-s-own-connection-pool) for what that pool changes.

The times of the rounds were within ±3.3% for every contender. Runs on other machines differ much more: in the next section's run, on another runner, the same find by id took 225 µs instead of 345. Compare the libraries within a run, and run the benchmark on your own setup before relying on these numbers.

### With the cache and prepared statements

[useSqlCache](/api/model/static-properties.html#static-usesqlcache) and [usePreparedStatements](/api/model/static-properties.html#static-usepreparedstatements) are off by default, and the table above is without them. They skip a part of knex's work for the small queries, where the other libraries are ahead. (Before 5.19.3, `usePreparedStatements` has [a security bug on MySQL](/release-notes/changelog.md).) From another run of `bench/orms` in the benchmark workflow (2026-12-27, medians of 5 rounds, MySQL 8.4 that doesn't wait for the disk at a commit):

| Scenario | This fork | With `useSqlCache` | With both | drizzle-orm | typeorm | knex (no ORM) | kysely |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Find by id | 225.3 µs | 196.4 µs | 184.2 µs | 230.6 µs | 250.6 µs | 165.7 µs | 131.8 µs |
| Update by id | 324.1 µs | 289.8 µs | 280.5 µs | 244.1 µs | 296.4 µs | 240.1 µs | 198.6 µs |
| Delete by id | 187.7 µs | 171.9 µs | 169.1 µs | 141.2 µs | 181.2 µs | 144.1 µs | 122.6 µs |

With both, the fork found a row by id in 20% less time than drizzle-orm, and was faster than typeorm at all three. drizzle-orm stays ahead at updates and deletes by id. A CPU profile of the update shows why: objection's own functions took about 30 µs and drizzle-orm's own 35 µs, but the fork also runs knex, its connection pool and lodash, about 36 µs, where drizzle-orm uses mysql2 directly. See [Caching the SQL of small queries](../recipes/sql-cache.md).

### Next to knex on a real database

What objection adds to a query of knex on MySQL 8.4, on the same knex instance and pool, from `bench/real-db.js` in the [benchmark workflow](https://github.com/abedmurrar/objection.js/blob/main/bench/README.md#on-a-github-runner) (2026-12-26, medians of 5 to 7 rounds). GitHub's runners differ, so these are three runs on three of them:

| Query | mysql2 alone | knex | objection | objection, `useSqlCache` |
| --- | ---: | ---: | ---: | ---: |
| Find by id, first runner | | 176.6 µs | 194.2 µs | 178.1 µs |
| Find by id, second runner | 201.9 µs | 245.7 µs | 271.2 µs | 259.6 µs |
| Find by id, third runner | 77.9 µs | 92.0 µs | 108.8 µs | 101.3 µs |
| Delete by id, first runner | | 147.5 µs | 169.2 µs | 162.5 µs |
| Delete by id, second runner | 182.8 µs | 219.3 µs | 245.7 µs | 237.2 µs |
| Delete by id, third runner | 69.8 µs | 80.6 µs | 94.8 µs | 90.2 µs |

So objection adds 14 to 26 µs to a small query of knex, and 2 to 18 µs with [the SQL cache](#the-sql-cache). knex itself adds 11 to 44 µs to mysql2. The statements are the same, except that objection writes the table's name before `id` and knex's `first()` adds a `limit`, so this is time in Node.js and not in MySQL.

The mocked scenarios above show less than that, since they run in a tight loop. After a wait of 1 ms, as for the answer of a database, the same code took 1.4 times to twice as long (`bench/cold.js`, two runners): 7.2 to 12.3 µs instead of 5.0 to 5.8 µs for `deleteById()`, and 14.4 to 29.9 µs instead of 10.4 to 14.5 µs for `findById()`.

An `insertGraph()` of a person with 2 pets with 2 toys each, in a transaction, took 1.14 ms, against 0.86 to 0.97 ms for knex with the same 3 inserts, and 1.16 ms for knex with an insert per parent, 5 in all (`bench/graph.js`, with MySQL not waiting for the disk at a commit). A CPU profile gives objection's own functions 130 µs of it, knex's 116 µs and mysql2's 39 µs.

### Streams

Reading every row of a result of 10,000 rows on MySQL 8.4, on one pool, from `bench/stream.js` in the same workflow (2026-12-27, medians of 5 rounds on one runner):

| Query | Time |
| --- | ---: |
| knex, awaited | 5.1 ms |
| objection, awaited | 6.0 ms |
| mysql2's `stream()` | 7.9 ms |
| objection's `stream()` | 7.9 ms |
| knex's `stream()` | 9.2 ms |
| objection's `stream()` before 5.19.1 | 10.4 ms |

A stream saves memory, not time: see [Streaming](../recipes/streaming.md).

## The TypeScript build

This is about objection's own code. For the time that `tsc` needs to check an app that uses it, see [How long the type check takes](./typescript.md#how-long-the-type-check-takes).

The source is TypeScript, compiled to CommonJS by `tsc`. The compiled code does the same work as the JavaScript it replaced, and it's as fast. Against the last JavaScript build, 7 rounds of every benchmark scenario, the largest differences were within noise:

| Operation                                   | JavaScript | TypeScript |  Change |
| ------------------------------------------- | ---------: | ---------: | ------: |
| A batch `insert()` of 100 rows              |   118.9 µs |   118.7 µs |  −0.2%  |
| `toJSON()` of 1000 models                   |   979.6 µs |   969.4 µs |  −1.0%  |
| Validating 1000 models with default values  |   919.3 µs |   919.7 µs |  +0.0%  |
| `withGraphJoined('pets.toys')` of 100 persons |   821.5 µs |   815.0 µs |  −0.8%  |
| Reading 1000 rows                           |    1.25 ms |    1.27 ms |  +1.2%  |

4.0.0-beta.6 to beta.8 were up to 20% slower, because two modules exported getters (see [Contributing](/guide/contributing) for why that matters); beta.9 fixed it.

## Eager loading on MySQL

4.0.0-alpha.0 ran every query of `withGraphFetched()` and `fetchGraph()` one at a time on MySQL, along with the graph writes, which deadlocked when they ran concurrently. Reads don't deadlock, so eager loading runs its queries 4 at a time again, as in objection.js 3.1.5. Since 4.1.2, graph writes insert the rows of a table in one query, and since 4.2.2 they run 4 queries at a time on MySQL too ([in a transaction](./mysql.md#writes-of-a-transaction-are-sent-one-at-a-time) they are sent one at a time since 5.21.0): with 1 ms per query, `upsertGraph()` of 20 persons with pets takes 32 ms instead of 101 ms (68% less), and on a real MySQL 8.4 an `upsertGraph()` of a person, 2 pets and 4 toys takes 14.0 ms instead of 28.2 ms without a transaction, and 6.6 ms instead of 7.5 ms in one. See [Graph operations run 4 queries at a time](./mysql.md#graph-operations-run-4-queries-at-a-time). With 1 ms per query, `withGraphFetched('[pets.toys, movies]')` takes 23.5% less time than in 4.0.0-alpha.0.

The number of queries doesn't change: eager loading runs one query per relation in the expression for all the models, not one per model.

### Batch size

A relation is fetched for at most 10,000 parents a query on MySQL and MariaDB (the `maxBatchSize` graph option). A smaller batch splits a large load into more queries, which run 4 at a time. Measured on 2026-12-25 on MySQL 8.4.13 in Docker with mysql2: the children of a number of parents, 5 each, by an indexed key, with the queries alone (no models). Each cell is the median of 11 loads, as the range over 2 or 3 runs of the benchmark:

| Parents | 4 at a time, batches of 500 | 2,500 | 10,000 | One at a time, batches of 500 | 2,500 | 10,000 |
| ------: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 5.3-5.9 ms | 7.0-8.8 ms | 7.1-7.5 ms | 8.0-8.3 ms | 7.5-7.7 ms | 7.5 ms |
| 5,000 | 18.6-20.3 ms | 22.5-25.0 ms | 32.8-35.1 ms | 41.4-42.2 ms | 35.3-35.6 ms | 32.9-33.1 ms |
| 10,000 | 34.6-36.5 ms | 33.3-38.2 ms | 67.1-73.7 ms | 82.5-84.1 ms | 69.1-70.3 ms | 63.5-63.7 ms |
| 30,000 | 101-120 ms | 99-141 ms | 107-146 ms | 246-247 ms | 204-205 ms | 190-194 ms |

So when each query of the 4 gets its own connection of the pool, batches of 2,500 take about 30% less time for 5,000 parents and half the time for 10,000, with no clear gain at 30,000. In a transaction, which has one connection, MySQL runs the queries one at a time, and smaller batches are up to 10% slower. The default stays at 10,000, which is the fastest in a transaction and doesn't take 4 connections of the pool for one load. For large loads outside a transaction, set it on the query or the model:

```js
const people = await Person.query().withGraphFetched('actedIn', { maxBatchSize: 2500 });
```

These times need the table's statistics, which MySQL keeps for a table in use. Right after a bulk load, before `ANALYZE TABLE` or MySQL's own update of the statistics, even 1,000 parents took 34 to 39 ms 4 at a time, and batches of 500 took up to 10 times as long as one batch of 10,000.

### Relations of 50 to 199 parents

MySQL looks up each value of an `in (...)` list in the index to choose its plan, before it reads the rows, for lists of up to 199 values. From 200 on (`eq_range_index_dive_limit`), it uses the statistics of the table instead. `SET_VAR(eq_range_index_dive_limit = 1)` makes a query never look the values up. The query that loads the 2 related rows of each parent, out of 50,000 by an indexed key, on MySQL 8.4 in the benchmark workflow (`bench/in-lists.js`, 10 runs of 40 queries each):

| Parents | As it is | Without looking the values up |
| ------: | ---: | ---: |
| 10 | 0.32 ms | 0.32 ms |
| 50 | 0.63 ms | 0.52 ms |
| 100 | 0.96 ms | 0.76 ms |
| 199 | 1.61 ms | 1.24 ms |
| 200 | 1.24 ms | 1.26 ms |
| 1,000 | 4.94 ms | 4.96 ms |

So a page of 50 to 199 rows loads such a relation in 17% to 23% less time. The plan was the same range of the index in every case. For a relation that is loaded often, put the hint in a modifier:

```js
class Review extends Model {
  static modifiers = {
    byStatistics: (query) => query.hintComment('SET_VAR(eq_range_index_dive_limit = 1)'),
  };
}

const movies = await Movie.query().limit(100).withGraphFetched('reviews(byStatistics)');
```

Objection doesn't add it on its own. The statistics have only the average number of rows of a value, so when a few values have most of the rows, MySQL can choose a worse plan with the hint than without it. Compare the plans of both on your data first, with [explain()](/api/query-builder/other-methods.md#explain). MariaDB reads the hint as a comment, so it changes nothing there.

### Joined or fetched

`withGraphFetched()` runs one query for the models and then one for each relation, and the queries of the relations of one level run at the same time, so a graph of one level takes 2 round trips. `withGraphJoined()` takes 1, but its rows repeat the columns of the parent for each related row. Measured on 2026-12-25 on MySQL 8.4.13 with mysql2, the movie schema with 1,000 movies, 50 directors, 2 studios and 3 reviews a movie, median of 300 to 500 queries, range of 3 runs:

| Query | `withGraphFetched()` | `withGraphJoined()` |
| --- | ---: | ---: |
| One movie, `[director, studio]` | 512-670 µs | 388-500 µs |
| 100 movies, `[director, studio]` | 660-694 µs | 729-803 µs |
| One movie, `[director, studio, reviews]` | 484-515 µs | 395-444 µs |
| 100 movies, `[director, studio, reviews]` | 1,409-1,438 µs | 1,648-1,941 µs |

So joining saves a round trip for one row, about 20% here, and fetching is faster for lists, where the joined rows grow. Joining the to-one relations and fetching the to-many ones after the query was slower than both (541-610 µs for one movie, 2,054-2,078 µs for 100), because it still takes 2 round trips and its first query is the larger one.

### Query plans

`tests/integration/misc/queryPlans.js` runs `EXPLAIN` on the statements that objection writes for eager loading, `page()` and `cursorPage()` on MySQL and MariaDB, for 10, 1,000 and 10,000 keys, on tables 5 times larger than the largest key list. It fails when a table, or a whole index, is read in full. Every relation finds its rows by an index:

| Statement | MySQL 8.4 | MariaDB 10.6 |
| --- | --- | --- |
| has-many, `parentId in (...)` | a range of the index on `parentId` | the same up to 1,000 keys; above, a join of the key list to the index |
| belongs-to-one, many-to-many | a range of the primary key | the same |
| composite key, `(a, b) in ((...), ...)` | a range of the index on `(a, b)` | the same up to 1,000 keys; above, a join of the key list to the index |
| `limitPerParent()` | the window query reads a range of the index, then its rows | the same |
| `page()`, `cursorPage()` | a range of the index of the `where` | the same |

Above 1,000 values, MariaDB turns an IN list into a table of the values, joined to the index (`in_predicate_conversion_threshold`). The plans need the table's statistics: see the note on `ANALYZE TABLE` above.

To check that the test finds a regression, a build that wrote `(parentId + 0) in (...)`, which hides the column from its index, failed 12 of its 18 tests on both servers.

## Graph operations in a Postgres transaction

A transaction has one connection. node-postgres runs the queries of a connection one at a time, so the 4 queries that eager loading and graph writes send at once wait in pg's queue. pg 8 prints a deprecation warning when more than one waits, and pg 9 will reject them. Since 4.4.7, objection sends the queries of a Postgres transaction one at a time, which is slower because objection builds the next query only after the last one returns. With pg's pipeline mode (`connection: { ..., pipeline: true }`, pg 8.23 or later), pg sends the queries without waiting, and objection keeps sending 4 at a time.

In one transaction, an `insertGraph()` of 4 persons with 2 pets, a car and a book each, a `withGraphFetched('[pets, cars, books]')` of them, an `upsertGraph()` that deletes the related rows, and a delete of the persons, median of 500 runs on postgres in Docker:

| | Time |
| --- | --- |
| 4.4.6, 4 queries at a time (pg warns) | 4.8-5.4 ms |
| 4.4.7, one query at a time | 5.7-6.0 ms |
| 4.4.7 with `pipeline: true`, 4 queries at a time | 3.8-4.4 ms |

## Running the benchmarks

```sh
npm run bench                                   # all scenarios
npm run bench -- --filter graph                 # scenarios whose name matches
npm run bench:compare -- --baseline ../other    # compare two checkouts
node bench/sql-check.js --baseline ../other     # check that the SQL and results are the same
node bench/count.js --baseline ../other         # CPU instructions, for busy machines
npm run bench:orms                              # against other ORMs on MySQL
```

[bench/README.md](https://github.com/abedmurrar/objection.js/blob/main/bench/README.md) explains how to set them up.
