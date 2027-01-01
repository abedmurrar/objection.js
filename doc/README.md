---
layout: home
title: '@abedmurrar/objection: the TypeScript SQL ORM for Node.js, built on knex'
titleTemplate: false
hero:
  name: '@abedmurrar/objection'
  text: The SQL ORM for Node.js that knows what your queries return
  tagline: Built on knex. Strictly typed, fast, and at home on Postgres, MySQL, MariaDB and SQLite. A fork of objection.js.
  actions:
    - theme: brand
      text: Get Started →
      link: /guide/installation
    - theme: alt
      text: What's new in the fork
      link: /fork/
    - theme: alt
      text: GitHub
      link: https://github.com/abedmurrar/objection.js
features:
  - title: Types that know what you loaded
    details: Relations are inferred from relationMappings, results only contain the relations a query fetched, and relation expressions (strings or objects, with typed $modify functions), modifiers and Model.ref() columns are checked at compile time.
    link: /fork/typescript
  - title: Fast
    details: 13% to 19% less of objection's own work per query than objection.js 3.1.5, toJSON() 44% less, validation 55% less, a validated insert in a new transaction 91% less. Same SQL, same results. On PostgreSQL, patchAndFetchById() and insertAndFetch() in one statement, about half the time, and lists of ids as one array. On SQLite, graph inserts 100 rows at a time, 70% less time for a graph of 1,200 rows. An opt-in SQL cache for plain queries like findById(), and prepared statements for them on MySQL and MariaDB.
    link: /fork/performance
  - title: MySQL and MariaDB, not just postgres
    details: JSON field expressions, the whereJson* methods, batch inserts (with INSERT ... RETURNING on MariaDB where the ids can't be computed, and the right ids on a Galera cluster that changes size or a MySQL group that changes its mode), the ids of a DEFAULT (uuid()), returning() on MariaDB deletes and updates, graph inserts with a batch size you choose (insertBatchSize), whereLike() that works on a utf8mb4 connection, a limit() in the subquery of a whereIn(), and an fn.* helper for every MySQL 8.4 function. MariaDB 10.6, 11.4 and 13.1 are tested in CI.
    link: /fork/mysql
  - title: Large results without the memory
    details: for await (const person of Person.query().stream()) yields the models one at a time as the database sends the rows, so memory stays flat however many rows a query finds.
    link: /recipes/streaming
  - title: Cursor pagination
    details: cursorPage(20, after) pages by the sort columns instead of an offset, with no count query. The page at row 50,000 took under 1 ms where page() took 31 to 69 ms on MySQL and MariaDB.
    link: /recipes/paging#cursor-pagination
  - title: The first related rows of each parent
    details: limitPerParent(3) in a withGraphFetched() modifier loads the first 3 related rows of each parent in one query, instead of all of them. 52 ms instead of 95 ms on MySQL for 100 parents of 500 rows each.
    link: /api/query-builder/find-methods#limitperparent
  - title: Isolation levels without raw SQL
    details: "Person.transaction(callback, { isolationLevel: 'serializable' }), and readOnly, in every way to start a transaction, with a clear error where knex would ignore the level or send SQL that MySQL rejects."
    link: /guide/transactions#setting-the-isolation-level
  - title: Transactions that run again after a deadlock
    details: "Person.transaction(callback, { attempts: 3 }) runs the callback again in a new transaction after a deadlock on MySQL and MariaDB, a write conflict on MariaDB 11.6.2+, or a deadlock or a serialization failure on Postgres. Other errors reject at once."
    link: /guide/transactions#running-again-after-a-deadlock
  - title: Transactions with a time limit
    details: "Person.transaction(callback, { signal: AbortSignal.timeout(5000) }) rolls back when the signal is aborted. Every query in the transaction gets the signal, and so does its wait for a connection."
    link: /guide/transactions#stopping-a-transaction
  - title: Transactions that end with their block
    details: "await using trx = await Person.startTransaction() rolls back at the end of the block when nothing committed it, after a return or an error too. It also ends a stream()."
    link: /guide/transactions#rolling-back-at-the-end-of-a-block
  - title: Tracing built in
    details: Every query is published on Node's diagnostics_channel with its model, relation and SQL, never its values, for OpenTelemetry and APM tools. Nothing to install or configure.
    link: /recipes/tracing
  - title: Queries that say which request ran them
    details: "withSqlTags({ route }, handler) adds the tags to every query of a request as an SQL comment in the sqlcommenter format, so the database's process list and monitoring tools show where a slow query comes from."
    link: /recipes/tagging-queries
  - title: Reads on replicas, writes on the primary
    details: "Model.replicas(replica) sends the queries that only read to read replicas and keeps writes, locking reads and transactions on the primary. usePrimary() and withPrimary(fn) read your own writes."
    link: /recipes/read-replicas
  - title: JSON paths
    details: "whereJsonPathExists('data', '$.studio.city') finds the rows with a value at a JSON path: @? on PostgreSQL, with jsonpath filters, json_contains_path() on MySQL and MariaDB, json_type() on SQLite."
    link: /api/query-builder/find-methods#wherejsonpathexists
  - title: Generated columns that stay out of writes
    details: "static generatedColumns = ['titleLower'] lists the columns the database computes. They're read as usual and never sent by an insert, update, patch or graph write, which MySQL, MariaDB, PostgreSQL and SQLite reject."
    link: /api/model/static-properties#static-generatedcolumns
  - title: Index hints
    details: "Movie.query().forceIndex('idx_year'), useIndex() and ignoreIndex() write MySQL and MariaDB index hints after the table, in selects, updates and patches, and keep the model's own select."
    link: /api/query-builder/find-methods#forceindex
  - title: Constraint errors as field errors
    details: "static constraintFields = { users_email_unique: 'email' } makes a duplicate email a ValidationError on email, like the model's own validation, with the database's error as its cause."
    link: /api/model/static-properties#static-constraintfields
  - title: The plan of a query
    details: "await query.explain({ format: 'tree' }) resolves to the rows of the database's EXPLAIN, with the values bound, on MySQL, MariaDB, PostgreSQL and SQLite. A write is explained, not run."
    link: /api/query-builder/other-methods#explain
  - title: Lateral joins
    details: "joinLateral() and leftJoinLateral() join a subquery that reads the rows before it, like the best reviews of each movie, on MySQL 8.0.14+ and PostgreSQL."
    link: /api/query-builder/join-methods#joinlateral
  - title: Settings for one transaction
    details: "{ settings: { 'app.tenant_id': 7 } } in the config of a transaction sets PostgreSQL settings for that transaction only, for row-level security and timeouts. They're bound, and end with the transaction."
    link: /guide/transactions#settings-for-one-transaction
  - title: Immediate transactions on SQLite
    details: "{ immediate: true } in the config of a transaction sends BEGIN IMMEDIATE on SQLite, so a transaction that reads and then writes waits for another writer instead of failing with SQLITE_BUSY."
    link: /guide/transactions#immediate-transactions-on-sqlite
  - title: JSON on SQLite
    details: "Field expressions like ref('data:a.b'), their patches and the whereJson* methods work on SQLite with its JSON functions, and find the same rows as on postgres and MySQL. whereJsonObject() compares by value there, not as text."
    link: /api/types/#on-sqlite
  - title: Queries that stop when nobody waits
    details: "query.signal(controller.signal) stops a query and the queries it starts when the signal is aborted, like fetch(). A query that waits for a connection stops waiting, and a running one is cancelled in the database on MySQL, MariaDB and PostgreSQL."
    link: /recipes/cancelling-queries
  - title: Typing mistakes that don't go unnoticed
    details: "A model with static jsonSchma or a beforeInsert() without its $ emits a Node.js warning that names the property you may have meant. Unknown options and relation mapping keys, like fitler, throw."
    link: /api/model/static-properties#mistyped-properties
  - title: A warning for what wasn't loaded
    details: "After select('id', 'firstName'), person.deletedAt is undefined without an error. With static warnAboutUnloadedProperties = true, for development and tests, a Node.js warning names the column or relation and the line that reads it."
    link: /api/model/static-properties#static-warnaboutunloadedproperties
  - title: Pages without repeated or missing rows
    details: "MySQL and MariaDB can sort rows with the same date in another way for each page. Of 35 such rows, page() showed 25 different ones on MySQL 8.4. With static orderPagesById = true, page() and range() end their sort with the id."
    link: /recipes/paging#rows-with-the-same-value
  - title: A warning for joins that multiply rows
    details: "withGraphJoined('[directedMovies, actedIn]') returns a row for each pair of the two relations' rows, 100 rows for 10 of each. The query emits a Node.js warning, OBJECTION_JOINED_TO_MANY, once, that names them and says how to load them."
    link: /api/query-builder/eager-methods#withgraphjoined
  - title: Expressions without raw SQL
    details: Movie.ref('runtimeMinutes').gte(120), fn.count().filter(...), fn.case(), null-safe comparisons, window functions with frames, JSON arrays as tables and more, all typed.
    link: /fork/expressions
  - title: Conditions on related joins
    details: leftJoinRelated('mentees', { on }) adds conditions to the join of the related table, so the rows can be filtered by their owner's columns and every owner stays.
    link: /fork/joins#conditions-on-the-join-of-joinrelated
  - title: Foreign keys with a tenant
    details: "setNull in the join of a relation names the columns that unrelate() and upsertGraph() clear, so a movie without a studio keeps its tenant."
    link: /recipes/composite-keys#a-tenant-in-the-foreign-keys
  - title: Named filters for every query of a request
    details: "Person.query().filters({ tenant: 7 }) applies the models' named filters to that query and every query it starts: eager loading, joins, upsertGraph() reads and writes, and subqueries. Explicit, never on by default."
    link: /recipes/named-filters
  - title: Trees with their relations
    details: "withGraphFetched('replies.^.author') loads whole threads, with the author of every reply on every level, in one query for each level and relation. ^3 stops after three levels, and allowGraph() checks what a request may load on each of them."
    link: /recipes/trees-and-hierarchies#the-tree-as-nested-objects
  - title: Graph upserts row by row
    details: "{ id: 2, '#delete': true } or '#unrelate': true in an upsertGraph() deletes or unrelates that row, whatever the options say for the rest of the graph, and only if the relation holds it. With updateBatchSize, the changed rows of a table are updated in one statement."
    link: /guide/query-examples#deleting-or-unrelating-one-row
  - title: Bulk updates
    details: "patchMany([{ id: 1, runtimeMinutes: 131 }, { id: 2, title: 'Northern Lights' }]) updates each row by its id with its own values, in one statement with every value bound, and runs each row's validation and update hooks. 10,000 rows took 130 ms on MySQL 8.4."
    link: /api/query-builder/mutate-methods#patchmany
  - title: Copy rows in one statement
    details: "insertSelect(['title', 'releaseYear'], query) runs insert into movies (title, releaseYear) select ..., with the columns escaped and the values bound, and resolves to the number of inserted rows."
    link: /api/query-builder/mutate-methods#insertselect
  - title: Safer queries
    details: Escaped JSON field keys (an SQL injection in objection.js 3.1.5), the nulls of orderBy() checked (knex writes it into the SQL on PostgreSQL), named bindings of raw SQL that stay quoted names, empty havingIn() lists that stay in HAVING, names with a ? checked on older MySQL drivers and kept on PostgreSQL, JSON values that can't pass for a model, objects as values that throw instead of becoming SQL on those drivers, null ids that throw in findById() and deleteById(), joins with empty conditions that throw instead of joining every row, a commit() that rejects when the database fails it or rolls it back, orWhere() that can't match other owners' rows, a for() that is no longer ignored, strict graph writes that throw instead of skipping models, patches with joins that only change the rows the joins match, and a groupBy() before a union() that groups the first query instead of the last, a whereLike() that is case-sensitive on SQLite too, fn.now(3) that keeps its milliseconds on SQLite.
    link: /fork/breaking-changes
  - title: Plugins for soft deletes, optimistic locking and DataTables
    details: "@abedmurrar/objection-soft-delete makes delete() set deletedAt, and leaves the deleted rows out of every find, also in relations and graphs. @abedmurrar/objection-optimistic-lock rejects a write with a stale version with a 409 error, so two people can't overwrite each other's changes. objection-datatables answers the server-side requests of DataTables 3 with one call. The community plugins are checked against this package too."
    link: /guide/plugins
  - title: A whole app to start from
    details: examples/movies is a movie database API on Express 5 and MySQL with the schema of these docs, laid out like a real project, with migrations, seeds, models, services, routes and tests against a real database. examples/tenants does the same with a database for each tenant, examples/jobs runs an export and a batch update over 200,000 movies, examples/admin is an admin list with the plugins, and examples/fastify-ts is a typed API on Fastify, TypeScript and PostgreSQL. CI runs them on every pull request.
    link: https://github.com/abedmurrar/objection.js/tree/main/examples/movies
  - title: Modern
    details: Written in strict TypeScript. Node.js 22+, ES modules and CommonJS from one package, knex 3.3, no lodash and no bluebird.
    link: /fork/
---

`@abedmurrar/objection` is an [ORM](https://en.wikipedia.org/wiki/Object-relational_mapping) for [Node.js](https://nodejs.org/), or more precisely **a relational query builder**: you get everything an SQL query builder gives you, plus models, relations, eager loading, graph inserts and upserts, transactions and validation. It's built on [knex](https://knexjs.org), so every database knex supports works. Postgres, MySQL, MariaDB and SQLite are tested in CI.

It started as a fork of objection.js 3.1.5 by Sami Koskimäki and its contributors, and keeps its API. The [guide](/guide/) and the [API reference](/api/objection/) of this site come from objection.js and apply as they are; the [fork section](/fork/) covers what this package adds and changes.

```sh
npm install @abedmurrar/objection knex
```

Coming from objection.js? Install it as `objection@npm:@abedmurrar/objection` and existing imports keep working. Then read the [breaking changes](/fork/breaking-changes) and the [migration guide](/release-notes/migration).

What you get:

- **A declarative way of [defining models](/guide/models.html) and the relations between them**
- **[Fetching, inserting, updating and deleting](/guide/query-examples.html) objects with the full power of SQL**
- **[Streaming](/recipes/streaming.html) large results as models, one at a time, and [cursor pagination](/recipes/paging.html#cursor-pagination)**
- **[Eager loading](/guide/query-examples.html#eager-loading), [inserting](/guide/query-examples.html#graph-inserts) and [upserting](/guide/query-examples.html#graph-upserts) object graphs**
- **Easy [transactions](/guide/transactions.html)**, at the [isolation level](/guide/transactions.html#setting-the-isolation-level) you choose, [run again after a deadlock](/guide/transactions.html#running-again-after-a-deadlock), with [callbacks that run after the commit or the rollback](/guide/transactions.html#after-commit-and-after-rollback)
- **[Strict TypeScript types](/fork/typescript)**
- **[Tracing](/recipes/tracing.html) of every query through Node's `diagnostics_channel`**
- **[snake_case columns with camelCase properties](/recipes/snake-case-to-camel-case-conversion.html)**, with options for JSON keys and digits
- **Optional [JSON schema](/guide/validation.html) validation**
- **A way to [store complex documents](/guide/documents.html) as single rows**, with their JSON keys kept as written under [snakeCaseMappers](/recipes/snake-case-to-camel-case-conversion.html#json-keys-in-field-expressions)

What you don't get:

- **A query language of its own.** SQL is the query language. You don't have to write SQL strings: the query builder is [knex](https://knexjs.org), and the [raw](/api/objection/#raw) helper is there for anything it can't express.
- **A database schema generated from the models.** That gets in the way as soon as things aren't trivial, so the schema is left to you. knex has a great [migration tool](https://knexjs.org/guide/migrations.html) for this job.

Looking for how to do something? [Find a recipe](/recipes/): upserts, [bulk loads with COPY](/recipes/upserts-and-bulk-writes.md#bulk-loads-with-copy-on-postgresql), soft deletes, [row history on MariaDB](/recipes/row-history.md), [locking and advisory locks](/recipes/locking-and-concurrent-updates.md), reports and [totals with WITH ROLLUP](/recipes/reports-and-totals.md#totals-with-with-rollup), trees, [full-text search](/recipes/full-text-search.md), [fetched or joined relations](/recipes/fetched-or-joined.md), [rows from JSON arrays](/recipes/rows-from-json-arrays.md), [what is bound and what is SQL](/recipes/values-and-structure.md), [hidden columns](/recipes/hidden-columns.md), [the settings that change results](/recipes/database-settings.md), [bundling an app](/recipes/bundling.md) and more, with code that is tested on every database.

The best way to get started is the [example project](https://github.com/abedmurrar/objection.js/tree/main/examples/movies), a movie database API on Express 5 and MySQL. There's also a [TypeScript version](https://github.com/abedmurrar/objection.js/tree/main/examples/fastify-ts), on Fastify and PostgreSQL.
