# Changelog

Releases of `@abedmurrar/objection`, a fork of objection.js 3.1.5. The versions before 4.0 are the releases of objection.js.

## Unreleased

### Behaviour changes

- The relations of a query that reads a [with()](/api/query-builder/find-methods.md#with) in `from()` read their own tables. See [breaking changes](/fork/breaking-changes.md#relations-of-a-query-that-reads-a-with)
- **A relation subquery with the name of the query around it is an error.** `Person.query().whereExists(Person.relatedQuery('mentor').whereExists(Person.relatedQuery('mentor').where('name', 'Ada Brook')))` found the wrong people without an error: both subqueries are named `mentor`, so the inner one compared its rows with themselves. The same happened when a table or an alias has the name of the relation. The error says to give the inner one another name with `alias()`. See [A relation in itself](/recipes/relation-subqueries.md#a-relation-in-itself)

### Fixes

- `withGraphFetched()` and `withGraphJoined()` load relations for a query that reads a `with()` in `from()`, like `Person.query().withRecursive('tree', ...).from('tree')`. `withGraphFetched()` failed when a relation led back to the model of the query, as the table `tree` doesn't exist outside of it, and `withGraphJoined()` always failed with "the id column(s) [id] of model Person are missing from the result"

### Docs

- [Common issues](/recipes/common-issues.md#a-union-fails-with-withgraphfetched) explains why a query with a union and `withGraphFetched()` needs the keys of the relations in each `select()`

### Internal

- Tests run random queries with a subquery or a union in `from()` and a join, which have to keep the model's own columns without a `select()`
- Tests run random queries that read their rows from a subquery, a union, raw SQL or a `with()`, which have to find the same as with the table
- Tests run random queries with `union()`, `unionAll()`, `intersect()` and `except()`, which have to find what their two queries find
- Tests run random filters by relations with `joinRelated()`, `withGraphJoined()` and `whereExists()`, which have to find the rows that JavaScript finds in the data. They also count the related rows in a `select()`, an `orderBy()`, a condition and a `patch()`
- Tests run random updates and deletes that choose their rows with a `with()`

## 5.27.1 (2027-01-02)

### Fixes

- MariaDB before 11.6: a `delete()` can have an [alias](/api/query-builder/find-methods.md#alias), like `Movie.query().alias('m').delete().where('m.releaseYear', '<', 1950)`. It failed with a syntax error. With `returning()`, an alias still needs MariaDB 11.6
- MariaDB before 11.1: a `delete()` with a join can have a condition with a subquery that reads the same table. It failed with "Table is specified twice"
- [page()](/api/query-builder/other-methods.md#page), `range()` and `resultSize()` count a query on MySQL and MariaDB that selects a column twice, like `select('id').select('movies.*')`. The count rejected with `Duplicate column name 'id'`, although the query itself finds the rows. So did the count of a query with a union or another subquery in `from()` and a join
- A query with a join whose `from()` is a subquery with the name of the table, like `Movie.query().from(recentMovies.as('movies')).joinRelated('studio')`, has the columns of the movies when both tables have one of the same name, like `id`. Without a `select()`, a movie had the id of its studio, and `withGraphFetched()` loaded the relations of another movie. The other columns of the joined table are still in the rows

### Docs

- [Common issues](/recipes/common-issues.md#the-wrong-id-after-a-join) warns that a model that was read with a joined table's `id`, like with `select('movies.*', 'studio.id')`, writes to the wrong row with `$query()`

### Internal

- Tests run random finds and writes with and without an alias, which have to do the same
- Tests compare the count of random queries with the rows that they find
- Tests run random queries with a join, with and without a joined column that has the name of one of the model's own. The rows, their relations and the pages have to stay the same

## 5.27.0 (2027-01-01)

### Features

- [warnAboutUnloadedProperties](/api/model/static-properties.md#static-warnaboutunloadedproperties) doesn't warn about a virtual attribute that is `undefined` without a column that the query didn't select: its getter handles the missing column, and the JSON leaves the attribute out. An attribute with another value still gets the warning. For a class without a name, as some build tools make them, the warning names the table

### Fixes

- [withGraphFetched()](/api/query-builder/eager-methods.md#withgraphfetched) in a query with a join loads the relations of the right rows when the select has a joined table's column with the name of a key, like `select('movies.*', 'studio.id')` or `select('movies.*', 'studio.*')`. The studio's id replaced the movie's in the rows, and the movie silently got the reviews of another movie, or none. The same happened in a `modifyGraph()` with a join. The query now selects the key once more under a name of its own, and the rows keep the values that they had. `select('movies.title', 'studio.id')` also keeps the studio's id, which was removed from the result

### Docs

- New page [Common issues](/recipes/common-issues.md): results that look like a bug and come from SQL, from a driver or from the design of objection, like the wrong `id` after a join, and what to write instead

## 5.26.1 (2027-01-01)

### Fixes

- [increment() and decrement()](/api/query-builder/mutate-methods.md#increment) work in a query with a join when a joined table has a column of the same name. They failed with "Column 'price' in field list is ambiguous", like `Item.query().increment('price').joinRelated('owner')` when owners have a price too
- [static orderPagesById](/api/model/static-properties.md#static-orderpagesbyid) and [cursorPage()](/api/query-builder/other-methods.md#cursorpage) sort by the id of the query's own table when [castTo()](/api/query-builder/other-methods.md#castto) makes the rows models of another class. They sorted by the id column of the other class, which failed with "Unknown column" when the table doesn't have it
- `cursorPage()` in a query with a join finds every row when the join's columns replace a sort column in the rows, like `select('movies.title', 'studios.id')`. The cursor got the id of the studio instead of the one of the movie, so the next pages left out rows or repeated them, without an error
- `increment()` and `decrement()` of an [extra column](/api/types/#type-relationthrough) of a many-to-many relation work when the column has another name in the model, like `extra: { linkPrice: 'price' }`. They failed with "Unknown column 'linkPrice'"

### Docs

- The recipe [Modifiers](/recipes/modifiers.md#an-orwhere-in-a-modifier) says what an `orWhere()` in a modifier does to the other conditions of a query, and how to keep them apart

### Internal

- A test calls the methods of random queries in another order, and compares what they find, count and write

## 5.26.0 (2027-01-01)

### Security

- The [plugin example](https://github.com/abedmurrar/objection.js/tree/main/examples/plugin) is safer to copy: with a session, a patch can't change who created a row

### Behaviour changes

- **[cursorPage()](/api/query-builder/other-methods.md#cursorpage) with a descending sort uses the index on MySQL and MariaDB**, like `orderBy('createdAt', 'desc').cursorPage(20)`. The ids that it adds to the sort go in the direction of the last sort column. They were always ascending, which no usual index has, so each page read and sorted all the rows that were left. The first page of 100,000 rows takes 0.4 instead of 21.5 ms on MySQL 8.4, and a page at row 50,000 takes 0.5 instead of 63.5 ms on MariaDB 10.6. Rows with the same value are in the opposite order now, and cursors of older versions keep the old order. See [the details](/fork/breaking-changes.md#cursorpage-sorts-the-ids-like-the-last-sort-column)

### Features

- **Pages without repeated or missing rows**: with `static orderPagesById = true`, the sort of [page()](/api/query-builder/other-methods.md#page) and `range()` ends with the id columns. Rows with the same value have no order of their own, and a database can sort them in another way for each page: of 35 rows with the same date, all pages of 10 together had 25 different ones on MySQL 8.4 and 16 on MariaDB 10.6. See [Rows with the same value](/recipes/paging.md#rows-with-the-same-value)
- **A warning for columns and relations that a query didn't load**: with `static warnAboutUnloadedProperties = true`, code that reads `person.deletedAt` after `select('id', 'firstName')` emits a Node.js process warning, `OBJECTION_UNLOADED_PROPERTY`, with the line that reads it. Before, it was `undefined` without a word. For development and tests, off by default. See [warnAboutUnloadedProperties](/api/model/static-properties.md#static-warnaboutunloadedproperties)
- A model class with a [mistyped property](/api/model/static-properties.md#mistyped-properties), like `static jsonSchma` or a `beforeInsert()` without its `$`, emits a process warning, once, with the code `OBJECTION_MODEL_PROPERTY`. The model was never validated, and the hook never ran, without a word

### Fixes

- **[cursorPage()](/api/query-builder/other-methods.md#cursorpage) has the right pages when it's called before `orderBy()`**, like `cursorPage(20, after).orderBy('title')`. The ids came before the title in the sort, so the pages left out rows and repeated others
- **An update that keeps an old value stores the right one on MySQL and MariaDB**, like `patch({ previousScore: ref('score'), score: 5 })`. They set the columns from left to right, and objection wrote SQL values like `ref()` and `raw()` after the plain ones, so `previousScore` got the new score. The columns are now set in the order that you write them, also in `update()`, `patchMany()`, `merge()` and `upsertGraph()`. See [Updates set the columns in your order](/fork/mysql.md#updates-set-the-columns-in-your-order)
- **An upsert with a raw condition updates every column on MySQL and MariaDB**, like `merge({ n: 60, name: 'x' }).whereRaw('n < 2')`. MySQL sets the columns from left to right, and the condition of the next ones read the new `n`, so they kept their values. objection puts such a column last, and now also finds it without quotes or in another case. See [merge()](/api/query-builder/mutate-methods.md#merge)
- **A condition with an invalid `Date` throws with the `mariadb` driver**, like `delete().where('createdAt', '>=', new Date('oops'))`. Every date was later than it, so the query found or deleted every row. See [an invalid date as a value](/fork/mysql.md#an-invalid-date-as-a-value), also for what the other drivers do
- [modifyGraph()](/api/query-builder/eager-methods.md#modifygraph) warns, once, when a name in its path is neither a relation of the model nor an alias in the graph, like `modifyGraph('reveiws', onlyPublic)`: the modifier is skipped, so the graph loads the rows that it would have left out. The warning has the code `OBJECTION_MODIFY_GRAPH_PATH`
- Types: `select('id', all ? 'name' : undefined)` is a type error. It compiled, and the query threw when it was built. The same for `columns()`, `column()`, `distinct()` and `distinctOn()`
- The error of [limitPerParent()](/api/query-builder/find-methods.md#limitperparent) in a modifier of `withGraphFetched()` says when the query has `withGraphJoined()` too, which joins all its relations
- [patchMany()](/api/query-builder/mutate-methods.md#patchmany), `updateMany()` and `upsertGraph()` update rows of a model whose `jsonSchema` has `additionalProperties: false` and doesn't list the id. They rejected with `id: must NOT have additional properties`, although the id only finds the row
- [page()](/api/query-builder/other-methods.md#page), `range()` and `resultSize()` count a query on MySQL and MariaDB that selects columns with the same name from joined tables, like `select('movies.id', 'director.id')`. The count rejected with `Duplicate column name 'id'`
- **`onConflict('email').merge()` leaves an existing row its id** when the row of the insert has `id: null`, or `id: 0` on MySQL and MariaDB, or no id next to rows that have one. The existing row got a new id, and the rows that relate to it lost it. An id that the app gives is still written. See [merge()](/api/query-builder/mutate-methods.md#merge)
- **`upsertGraph()` finds the row of a UUID that is written without dashes**, in a `uuid` column on PostgreSQL and MariaDB. The database takes both forms, but the row counted as one that the graph leaves out. See [upsertGraph()](/guide/query-examples.md#graph-upserts)
- **`upsertGraph()` keeps a row that one place of the graph relates and another one leaves out, also when they write its id in different ways**, like a UUID in upper case. It was deleted when the place that leaves it out was below a related row. With the id written as it's stored, it was kept already
- Types: the callback of [Model.traverse(Review, movies, callback)](/api/model/static-methods.md#static-traverse) gets a `Review`, and so do those of `traverseAsync()`, `$traverse()` and `$traverseAsync()`. It was a `Model`, without the properties of the class
- [patchMany()](/api/query-builder/mutate-methods.md#patchmany) and `updateMany()` throw for a UUID that is in the list with and without its dashes, in a `uuid` column on PostgreSQL and MariaDB, as for one in upper case. The values of the second one were left out without an error
- A foreign key error of MySQL is a [ForeignKeyViolationError](/recipes/error-handling.md) when its message is cut off, as MySQL does for long names of tables and constraints. It was a `ConstraintViolationError`, so [constraintFields](/api/model/static-properties.md#static-constraintfields) missed it too. `constraint` is null if the message ends before the end of its name
- **A duplicate empty string is a [UniqueViolationError](/recipes/error-handling.md)** on MySQL, MariaDB and PostgreSQL, like any other duplicate, and so is a value with a line break. They were a `ConstraintViolationError`, so a handler that answers a `UniqueViolationError` with a 409 missed them, and `constraintFields` didn't make them a `ValidationError`. The same for the errors of unique keys, missing values and foreign keys when `lc_messages` sets another language than English. On SQLite, a text in the values of the query can't change the class of a constraint error
- A `clone()` of the knex query that [toKnexQuery()](/api/query-builder/other-methods.md#toknexquery) returned has the same SQL, and so does one that `transacting(trx)` moves into a transaction. It lost what the fork writes itself: `forceIndex()` and the other index hints, `hintComment()` in writes, the tables of `forUpdate()` on MySQL, `returning()` of a delete on SQLite, and the place of a `groupBy()` next to a `union()`. An `onConflict().merge()` with a `where()` threw on MySQL and MariaDB. Queries that objection runs itself were right
- Types: the relations of `RelationsOf<typeof Person>` can be assigned, like `person.pets = []`, when the mappings come from [defineRelations()](/guide/relations.md). They were read-only
- Types: [getRelationNames()](/api/model/static-methods.md#static-getrelationnames), the names of a model's relations

### Performance

- **Writes with a `Date` use the [SQL cache](/recipes/sql-cache.md)**, as its docs say: an insert or a patch with one, like the `updatedAt` of a `$beforeUpdate()` hook, was built and compiled every time, and took longer than without `useSqlCache`. A patch of six columns with a date takes 41% fewer instructions, without the database. The date of a row is copied when the row is converted, and the cache took the copy for another value. A write with `raw()`, `ref()` or a subquery, which isn't cached, converts its row only once
- Queries in an app with a [query builder class](/recipes/custom-query-builder.md) for each model take less time: with 60 classes, a find takes 16.9 instead of 42.4 µs without the database, a patch 21.2 instead of 43.7 µs and an insert 25.6 instead of 49.0 µs. V8 looks up each field and method of an object again when it meets more than four classes of them, and a find uses about 70 of its builder. Those that objection uses are in one object of the same class now. With one builder class, nothing changes
- [page()](/api/query-builder/other-methods.md#page) and `range()` with `withGraphFetched()` count the rows of a full page while its relations load, not after that. A page of 20 movies with their reviews and a count of 200,000 rows takes 18.9 instead of 23.5 ms on MySQL 8.4, and 10.4 instead of 12.6 ms on PostgreSQL 19

### Docs

- The security problems that are fixed in 5.25.0 and older versions have [advisories](https://github.com/abedmurrar/objection.js/security/advisories), with the versions that have them and what to do without an update
- The recipe [What is bound and what is SQL](/recipes/values-and-structure.md#text-that-isn-t-a-number-or-a-date) warns about text in a filter of a number or a date. On MySQL and MariaDB, `where('score', '>=', '')` matches every row, also in a delete, and so does `where('createdAt', '>=', 'oops')` on MariaDB
- The recipe [What is bound and what is SQL](/recipes/values-and-structure.md#a-number-matches-text-on-mysql) says that `false` matches text on MySQL and MariaDB like the number `0`: a request with `{ "token": false }` finds the token of someone else
- [The primary key that MySQL generates](/fork/mysql.md#the-primary-key-that-mysql-generates), `my_row_id`: nothing changes for the models of a table that has it, and how to use it as the id of a model
- [toKnexQuery()](/api/query-builder/other-methods.md#toknexquery) says what is left out when you run the knex query yourself: the hooks, the tags, the signal and the checks for older MySQL drivers
- The recipe for the [latest rows of each parent](/recipes/latest-rows-per-parent.md#with-columns-of-another-table) shows how to load columns of another table with them, without a join that reads the other table for every row

### Internal

- The advisories of `tar`, `glob` and `minimatch` are fixed, which the tests and the build of `sqlite3` use. None of them is installed with objection
- The package is built in a job without any rights, and published by another one that runs no development packages. The actions of the workflows are pinned to commits
- [SECURITY.md](https://github.com/abedmurrar/objection.js/blob/main/SECURITY.md) says how to report a vulnerability in private
- The [speed check](/guide/contributing.md#checks-on-pull-requests) of pull requests measures a scenario over the limit ten times as long, also one of many instructions

## 5.25.0 (2026-12-31)

### Security

- **With [useSqlCache](/api/model/static-properties.md#static-usesqlcache), which is off by default, a query could run with its values in the wrong places**, since 5.19.5. It needed a condition of its own scope, like `findById()`, `findByIds()` or an `onBuild()` hook, between a `where()` and an `orWhere()`: `Doc.query().where('ownerId', userId).findById(id).orWhere('reviewerId', userId)`. When the first run of the query had the same value for two of them, later runs could find, change or delete another row than the one of `id`. Such a query isn't cached any more. If you use `useSqlCache` and have such a query, update, or put `findById()` first
- With `useSqlCache`, a `whereIn()` with the name of a column from a request could make `findByIds()` of the same model fail until the app restarted
- **A long text in a request can't block the process any more.** Some regular expressions took a time that grows with the square of the length of a text, so 100 KB could take from 3 to 13 seconds, in which Node.js answers no other request. The text could be an id of spaces in `upsertGraph()` or `patchMany()`, a text with many `#ref{` in any property of a graph, a number with many digits in `increment()`, a date in a composite id, or a column name in `select()`. For a graph, this happened before `allowGraph()` and the validation. If your models have a [propRefRegex](/api/model/static-properties.md#static-proprefregex) of their own, take over the new default
- **A relation expression from a request can't replace a method of the models any more**, which could send columns that [$formatJson()](/api/model/instance-methods.md#formatjson) hides. `allowGraph('actors')` allowed `{ actors: { $name: 'toJSON' } }`, which an Express 4 app gets from `?eager[actors][$name]=toJSON`, and `allowGraph('actors.*')` allowed `actors.agency as toJSON`. `allowGraph()` checks `$name`, and an alias that is the name of a property of every model, like `toJSON` or `$formatJson`, throws. Pass a relation expression from a request as a text, `String(req.query.eager)`, as the examples of `allowGraph()` do now
- A `toJSON` key in the JSON of a request isn't set to the model any more, for the same reason
- With `additionalProperties: false`, a key like `constructor` in the JSON of a request is a `ValidationError`. It was a `TypeError`, so a server error instead of a bad request
- **[filters()](/api/query-builder/other-methods.md#filters) apply to the [merge()](/api/query-builder/mutate-methods.md#merge) of an insert.** `Movie.query().filters({ tenant: 7 }).insert(movie).onConflict('id').merge()` updated the movie of another tenant that has the id. Now that row stays as it is, and the model doesn't get its id
- **The `where()` and the `filters()` of a [relate()](/api/query-builder/mutate-methods.md#relate) apply to belongs-to-one and many-to-many relations too.** They were ignored, so `relate(id).where('tenantId', 7)` related the row of another tenant. Only has-many relations had them. See [A where() of relate() applies to every relation](/fork/breaking-changes.md#a-where-of-relate-applies-to-every-relation)
- [patchMany()](/api/query-builder/mutate-methods.md#patchmany) with many spellings of one text id, like `anna`, `Anna` and `aNNa`, asks the database once for each, and so does `withGraphFetched()` for foreign keys. They asked for each two of them, so 1,000 ids in one request could start 2,500 queries
- **A text like `write #ref{a.b} here` doesn't make a graph fail any more.** `insertGraph()` and `upsertGraph()` threw for it, also without `allowRefs`, and a stored one made every later `upsertGraph()` of its parent fail. Without `allowRefs`, it's a text now, unless a model of the graph has that `#id`
- `Movie.relatedQuery('studio').for(1).withSchema('tenant7')` looks movie 1 up in that schema. It read the movies of the default schema, so it could find the studio of another tenant's movie
- `upsertGraph()` with `relate` and `insertMissing` takes a time that grows with the number of rows, and not with its square
- The names that a model class converts between columns and properties are kept for 10,000 names at most, as the keys of a patch from a request are among them
- [explain()](/api/query-builder/other-methods.md#explain) checks the placeholders on the `mysql` driver and on mysql2 before 3.17, like the query itself
- Docs: which keys of a request get past a [jsonSchema](/api/model/static-properties.md#static-jsonschema), what [filters don't check](/recipes/named-filters.md#what-they-don-t-do), and an [error handler](/recipes/error-handling.md) that doesn't send the messages of database errors
- The [example apps](https://github.com/abedmurrar/objection.js/tree/main/examples) are safer to copy: the admin page escapes what it shows, as DataTables writes the cells as HTML. A request can't set a column that the schema doesn't name, or the id of a movie with a patch. And the databases for development only listen on `127.0.0.1`

### Behaviour changes

- `orderBy([{ title: 'desc' }])` throws, as it sorted by nothing. So do `ref('a').plus(1, 2)`, which left out the `2`, and a `raw()`, a `ref()` or a query inside a JSON value, which was stored as an object of its own properties. See [Arguments that were left out are errors](/fork/breaking-changes.md#arguments-that-were-left-out-are-errors)
- The methods of `ref()`, `raw()`, `val()` and `fn()`, like `as()`, `filter()` and `when()`, return a copy. They changed the object, so `select(count.filter(a).as('a'), count.filter(b).as('b'))` selected `b` twice, with both conditions. Code that ignores the returned value needs it now. See [ref(), raw(), val() and fn() can be used twice](/fork/breaking-changes.md#ref-raw-val-and-fn-can-be-used-twice)
- An option that a method doesn't have throws, like `$fetchGraph('actors', { trx })`, which ran outside of the transaction, or `transaction(callback, { isolation: 'serializable' })`, which used the default level. See [Unknown options are errors](/fork/breaking-changes.md#unknown-options-are-errors)
- A relation mapping with a typing mistake in `filter`, `modify`, `beforeInsert`, `extra` or `setNull` throws, like `fitler: { active: true }`, which loaded every row. So do these keys in the wrong place, and `modify` together with `filter`, whose `filter` was ignored. See [Unknown options are errors](/fork/breaking-changes.md#unknown-options-are-errors)

### Features

- `onConflict().merge().where()` works on MySQL and MariaDB, where knex throws. Each column gets the condition in the update, see [merge()](/api/query-builder/mutate-methods.md#merge)

### Fixes

- **`insertGraph()` and `upsertGraph()` on MySQL and MariaDB relate the rows to the right ones when their `AUTO_INCREMENT` ids are SQL**, like `{ id: raw('? + 1', 100), children: [...] }` for several rows. Since 4.1.2, the ids were counted on from one of them, so children were related to another parent. An `insert([...])` gave its models such ids too
- **`insertGraph()` and `upsertGraph()` on MySQL and MariaDB relate the children of new rows with `id: 0` to them.** The databases give a row with 0 in its `AUTO_INCREMENT` column the next id. Since 4.1.2, two such rows in a graph kept the 0, and their children were stored with a `parentId` of 0, without an error. `insert([{ id: 0 }, { id: 0 }])` returns the real ids too, and so do inserts with a composite id like `{ tenant: 1, id: 0 }`. See [batch inserts](/fork/mysql.md#batch-inserts)
- `insertGraph({ id: raw('uuid()'), children: [...] })` works on MySQL, also with `uuid_to_bin(uuid(), 1)` and `fn.uuid()`: the UUID is read before the insert, as for a [default](/fork/mysql.md#ids-that-aren-t-auto-increment). It threw `can't relate the new row`, and the model of an `insert()` had no id
- **`onConflict('id').merge('title')` updates that column alone**, like `merge(['title'])`. It updated every column of the insert, as knex does for a string
- [whereInComposite()](/api/query-builder/find-methods.md#whereincomposite) takes a `ref()` or a `raw()` in its values, like `whereInComposite(['a', 'b'], [[ref('c'), 1]])`. The driver got the builder itself as the value
- Types: the functions of `$modify` in `movie.$fetchGraph({ actors: { $modify: (query) => ... } })` get the query builder of the related model, as in `withGraphFetched()`. `query` was an implicit `any`
- A `#ref{movie.title}` inside a longer text copies a title with a `$&` or `$'` as it is. JavaScript's `replace()` gives them a meaning
- A reference to an `#id` that no model has throws a [ValidationError](/api/types/#class-validationerror) of the type `InvalidGraph`, not an `Error`

## 5.24.0 (2026-12-31)

### Security

- **[Named filters](/recipes/named-filters.md) reach the subqueries in a callback**, like `where((group) => group.whereExists(Movie.relatedQuery('reviews')))`, also in `orWhere()`, `whereNot()` and the callback of a join. Those subqueries read the rows that the filters leave out, so with a filter by tenant, a condition could match by a row of another tenant. The rows of the query itself were always filtered

### Behaviour changes

- MySQL and MariaDB: the first insert into a table without an id runs one more query, `show full columns from ... where Field = 'id'`, once for each table and knex config. See [The first insert into a table reads its id column](/fork/breaking-changes.md#the-first-insert-into-a-table-reads-its-id-column-on-mysql)

### Features

- `fn.jsonTable(json, path, columns)` is `JSON_TABLE()` of MySQL, MariaDB and PostgreSQL 17+: a table with a row for each item of a JSON array, for `join()` and `from()`. It needed raw SQL. See [Rows from JSON arrays](/recipes/rows-from-json-arrays.md)
- `ref('title').collate('utf8mb4_bin')` compares or sorts by another collation, on `ref()`, `val()`, `fn()` and `raw()`
- [Tracing](/recipes/tracing.md): each query has `sqlFromCache`, whether its SQL came from the [SQL cache](/recipes/sql-cache.md). [A few lines](/recipes/sql-cache.md#finding-the-queries-that-aren-t-cached) list the queries that the cache never takes
- Types: a query of a model can be used as a query of its base class, like `Dog.query()` for a parameter of the type `QueryBuilder<Animal>`
- [withGraphJoined()](/api/query-builder/eager-methods.md#withgraphjoined) warns when a modifier of a joined relation calls `withGraphFetched()`, `runBefore()` or `runAfter()`. A join runs no query for the relation, so they do nothing, and the rows came without the relations that the modifier loads. It's a Node.js warning with the code `OBJECTION_JOINED_MODIFIER`, once for each relation

### Fixes

- **`distinct()` of a `raw()`, an object or a callback only selects those columns**, as in knex. `Movie.query().distinct(raw('lower(title)'))` and `distinct({ name: 'title' })` also selected `movies.*`, so the rows were as many as without `distinct()`
- `onExists()`, `onNotExists()` and their `or` variants in a join take a function, like `join.onExists(function () { this.select('id').from('reviews') })`. It failed with `this.select is not a function`
- A query that was a subquery of another one can be used on its own afterwards. Its SQL, `resultSize()` and the total of `page()` kept the [named filters](/recipes/named-filters.md) of the query it was in, and without a bound model it kept the transaction, so it failed with `Transaction query already complete`
- **`context()` in a callback is the context of the query**: in `where((group) => group.modify('ofUser'))`, a modifier that reads `query.context()` got an empty one, so a condition like `if (query.context().userId) query.where(...)` was left out without an error. Upstream does the same
- `insertGraphAndFetch()` and `upsertGraphAndFetch()` of an array return the models in the order of the array, as `insertAndFetch()` does. It was the order in which the database found the rows, which is random for UUIDs
- [upsertGraph()](/api/query-builder/mutate-methods.md#upsertgraph) of a graph with one row in two places, when all foreign keys share a column like `tenantId`: the second place gets the key of the new row that the first one relates. The rows below it that are related by that key, like the movies of the same studio, stayed with the old one. A `#ref{}` in such a graph could fail with "the object graph contains cyclic references"
- MariaDB with the `mariadb` driver: a database user without the `SELECT` right can insert rows with a [composite id](/fork/mysql.md#ids-that-aren-t-auto-increment) that the database completes, and batches with `onConflict().ignore()`. They failed with `SELECT command denied`, as objection read the ids back with `returning`
- **MySQL and MariaDB: a row whose id is a UUID from the database, like `DEFAULT (uuid())`, has that id in its model**. It was `0`, so `insertGraph()`, `upsertGraph()`, and `insert()` through a belongs-to-one or many-to-many relation wrote `0` as the foreign key, without an error, and `insertAndFetch()` could return another row. The first insert without an id reads the id column of the table, one query per table and knex config. An id that a trigger or another default sets isn't known on MySQL: the model has no id, and relating a row by it throws. See [Ids that aren't AUTO_INCREMENT](/fork/mysql.md#ids-that-aren-t-auto-increment)
- MySQL, and MariaDB with the `mysql2` driver: a batch insert into a table with a composite id returns the ids too when the `postProcessResponse` of the knex config renames the columns of every result, like the `humps` package does
- **The errors keep their names in a bundled app**: `err.name` is `ValidationError`. A bundler renames classes, so it was `ValidationError2` with esbuild, or a letter or two in a minified file, and code that compares or logs `err.name` didn't know the errors. `instanceof` always worked. See [Bundling an app](/recipes/bundling.md)
- MariaDB with the `mariadb` driver: `insert().onConflict().merge()` of one row [returns its id](/fork/mysql.md#ids-that-aren-t-auto-increment) when it isn't `AUTO_INCREMENT`, like a UUID, and so does `ignore()` when it inserted the row. They only did for several rows
- `withGraphJoined()` and [fetchTableMetadata()](/api/model/static-methods.md#static-fetchtablemetadata) look for the columns again when the table didn't exist the first time, like before its migration ran. The empty list was kept, so `withGraphJoined()` failed with "the id column(s) are missing from the result" until the process restarted
- [castTo(Object)](/api/query-builder/other-methods.md#castto) works with `withGraphFetched()`, in a modifier of a graph, and with `cursorPage()`, which failed with `modelClass.getConcurrency is not a function` and similar errors. It also works in Jest with the `sqlite3` driver, whose rows aren't instances of the `Object` that Jest gives an app
- **[having()](/api/query-builder/find-methods.md#having) with a callback keeps the `having()` conditions in it.** knex leaves them out without an error, so `having((group) => group.having('n', '>', 1).orHaving('n', '=', 0))` returned every group. `orHaving({ n: 1 })` lost its condition the same way. knex's own query builder still does this
- `having(column, value)` and `having({ column: value })` work, like in `where()`, with a `null` too. They threw `(value || "").toLowerCase is not a function` or `The operator "undefined" is not permitted`
- `groupBy()` groups by every argument when the first one is a `ref()`, a `raw()` or an `fn`. It left out the others, without an error
- A `ref()` works in the `whereJson*` methods, like `whereJsonSupersetOf(Movie.ref('metadata:genres'), ['drama'])`, and uses the alias of the table. As the first argument it threw `input.charAt is not a function`, and as the second it was compared as JSON text of the builder
- An object as an argument of [fn](/api/objection/#fn) is a JSON value, as in `val()`: `fn.coalesce(ref('metadata'), {})`. Alone it threw `Expected 0 bindings, saw 1`, and with others the driver got the object, which mysql2 writes as `[object Object]`
- The `orderBy` of [over()](/fork/expressions.md#window-functions) and `fn.groupConcat()` takes `{ column, order }`, like a query's `orderBy()`
- Types: `this.withGraphFetched<Movie>({ reviews: true })` compiles in a method of a generic query builder class, with the functions of `$modify` typed, and so do `withGraphJoined()` and `allowGraph()`. An object in the call gave `Type instantiation is excessively deep and possibly infinite`. `joinRelated<Movie>('reviews')` and its variants take the model too
- Types: the results of `fn` no longer have `castText()`, `castTo()` and the other cast methods, and `val()` no longer has `castType()` and `castArray()`. They didn't exist, so calling them failed. `fn.cast()` casts any expression

### Performance

- Types: `tsc` checks an app in less time and memory. For a generated app with 200 models, it takes 4.2 instead of 8.1 s and 0.9 instead of 1.7 GB with TypeScript 5.9, and 0.7 instead of 1.8 s with 7.1. With a [custom query builder class](/fork/typescript.md#custom-query-builders-need-one-declaration), 5.7 instead of 8.7 s and 0.8 instead of 1.7 s. See [How long the type check takes](/fork/typescript.md#how-long-the-type-check-takes)
- Types: calls of `insertGraph()` and `upsertGraph()` take less memory to check when each model has a query builder class of its own. For a generated app with 100 of them that all write graphs, `tsc` needs 3.1 instead of 4.3 GB with TypeScript 7.0, and 1.8 instead of 2.8 GB with [base classes for that](/fork/typescript.md#a-query-builder-class-for-each-model)

### Docs

- The [requirements](/fork/#requirements) say which TypeScript versions the types work with: 5.4 and newer. They needed 5.4 before too
- [The rights of the database user](/fork/mysql.md#the-rights-of-the-database-user) on MySQL and MariaDB: which queries objection runs on its own, and what a user who may only insert can use
- Recipe: [Bundling an app](/recipes/bundling.md) with esbuild and in Next.js
- [Bun and Deno](/fork/#requirements) work: the integration tests pass on both, with MySQL, and on Bun with MariaDB and SQLite too
- [Testing in Jest](/recipes/testing-sql.md#in-jest): the `sqlite3` driver stores a `Date` as `[object Object]` there, and which drivers don't

### Internal

- CI checks the types with TypeScript 5.4, 5.9, 6.0 and 7.0 too, next to 7.1, which compiles the source now. The compiled code is the same
- The tests run with `ajv` 8.21, which new installs get
- CI runs the integration tests on MariaDB 11.8 and 12.3 too

## 5.23.0 (2026-12-30)

### Behaviour changes

- **[upsertGraph()](/api/query-builder/mutate-methods.md#upsertgraph) with `relate` rejects an id without a row in a has-many relation** with a [NotFoundError](/api/types/#class-notfounderror). It wrote nothing, and the returned graph had the model as if it was related. The same goes for a row that a [filter](/recipes/named-filters.md) hides. See [Relating a row that isn't there is an error](/fork/breaking-changes.md#relating-a-row-that-isn-t-there-is-an-error)
- **`insertGraph()` and `upsertGraph()` reject a new row whose related row would change its id**, like a movie of tenant 7 with a studio of tenant 8 when the ids are `['tenantId', 'id']`. The movie was inserted for tenant 8. Since 5.22.2, `upsertGraph()` rejects it for an existing movie; now both do for a `#ref` too. See [A graph can't change the id columns of a new row](/fork/breaking-changes.md#a-graph-can-t-change-the-id-columns-of-a-new-row)
- `upsertGraph()` rejects removing a belongs-to-one relation whose whole key is part of the id, like `tenant: null` for `idColumn = ['tenantId', 'id']`, with the error of [unrelate()](/api/query-builder/mutate-methods.md#unrelate). It wrote nothing for it, and returned the model without the relation. For a has-many relation, the error comes before the first write now
- **Postgres: a transaction of `knex.transaction()` rejects when a query in it failed and its code caught the error**, as the ones that objection starts do since 5.18.0. It does from the first query of a model in it on. PostgreSQL saves nothing of such a transaction, and it resolved. See [A PostgreSQL transaction that saved nothing rejects](/fork/breaking-changes.md#a-postgresql-transaction-that-saved-nothing-rejects)

### Features

- **[setNull](/recipes/composite-keys.md#a-tenant-in-the-foreign-keys) in the `join` of a relation names the columns of a composite foreign key that removing the relation clears**, like `setNull: 'movies.studioId'` for the key `['movies.studioId', 'movies.tenantId']`. `unrelate()` and `upsertGraph()` cleared both, so the movie lost its tenant too, or failed when `tenantId` is `NOT NULL`. Without `setNull`, they still do

### Fixes

- `insertAndFetch()` and `insertGraphAndFetch()` of a new has-many row, whose owner is found by a query and whose id has the foreign key, like `Studio.relatedQuery('movies').for(query)` with `idColumn = ['tenantId', 'id']`, on MySQL, MariaDB and SQLite. The first one returned the row as it was given, without the tenant or the defaults of the database, and the second one threw after it had inserted the row. The models of `insert()` and `insertGraph()` have their whole id now too, as on PostgreSQL. A small query reads the key of the owner before the insert, only for such ids

## 5.22.2 (2026-12-30)

### Fixes

- **[upsertGraph()](/api/query-builder/mutate-methods.md#upsertgraph) with a graph that went to a client as JSON** and came back doesn't write its unchanged dates. It took a text like `2026-01-02T00:00:00.000Z` for a new value of a `Date`: MySQL and MariaDB rejected it, and PostgreSQL wrote it, which lost the microseconds of a timestamp, and moved a `date` column to the day before when the time zone of the app is ahead of UTC
- MySQL and MariaDB: [insertAndFetch()](/api/query-builder/mutate-methods.md#insertandfetch) returns the values that the database gave the row, like the default of a column, also when the row has its id in another way than the model, like the date of `{ userId: 1, day: '2026-01-02' }`
- `patchMany()` and `updateMany()` reject a list that has one id in two spellings, like `us` and `US` on MySQL, a UUID in upper and lower case on PostgreSQL, or a date and its text. They used the values of the first row for both and dropped those of the second, without a word
- **[for()](/api/query-builder/other-methods.md#for) with an object, like `Movie.relatedQuery('studio').for({ id: 1, studioId: 2 })`, finds the owner by its id** when the relation starts from another column than the id, as every belongs-to-one relation does. It took the `studioId` for the id, so it found, patched or deleted the studio of the movie 2, without an error. Models and ids weren't affected. `{ id: 1 }`, and a composite id for a relation from one other column, threw an error, and work now
- `for()` and `relate()` take an id that is a `Buffer`, like a UUID in a `BINARY(16)` column, or a `Date`. They took it for an object with the id in it, and threw an error
- **Relations by a key with a date are found when the driver returns dates as texts**, as with `dateStrings: true` of MySQL and MariaDB, or a type parser of PostgreSQL. An owner with a `Date`, like `Day.fetchGraph({ day: new Date(2026, 0, 2) }, 'entries')`, got no related rows, without an error. The same goes for an owner whose text is written in another way, like `2026-1-2`
- `patchMany()` and `updateMany()` also find one id in two forms of dates with such a driver, and in two texts, like `2026-1-2` and `2026-01-02`
- **[relate()](/api/query-builder/mutate-methods.md#relate) of a has-many relation relates nothing when the owner isn't there**, like `Person.relatedQuery('directedMovies').for(Person.query().where('name', 'Nobody')).relate(1)`. It wrote `null` as the owner of movie 1, which took the movie from the person who had it, and returned 1. It returns 0 now, as `unrelate()` and `patch()` do. The same goes for an owner without the key of the relation
- **`relate()` and `insert()` of a belongs-to-one relation write the row of the model when they change its id**, like `role.$relatedQuery('movie').relate(2)` for a role with the id `['movieId', 'personId']`, or a relation by `['tenantId', 'studioId']` to a studio of another tenant. The row was looked for by the new id: no row was written, or the one that already had that id
- **`upsertGraph()` rejects relating a row by a key that would change its id**, like `{ tenantId: 7, id: 2, studio: { tenantId: 8, id: 1 } }` for a movie with the id `['tenantId', 'id']` and the key `['tenantId', 'studioId']`. It doesn't write ids, so it wrote only `studioId`, and the movie got studio 1 of tenant 7. It writes nothing now
- **A many-to-many relation doesn't relate rows of two tenants** when both keys of its join table have the same `tenantId` column. `Movie.relatedQuery('actors').for([[7, 1]]).relate([8, 5])` wrote the join row of person 5 and movie 1 of tenant 8, a movie that the query didn't name. `relate()`, `insert()`, `insertGraph()` and `upsertGraph()` reject it now, before any write. For an owner that a query finds, like `.for(Movie.query().findById([7, 1]))`, the database compares the tenants, and the insert of the join row fails with a `NotNullViolationError`
- `insert()` and `relate()` take an owner query with an [alias](/api/query-builder/find-methods.md#alias) when the relation has a composite key. `Movie.relatedQuery('reviews').for(Movie.query().alias('m').findById([7, 1])).insert(review)` failed with an unknown column
- **A model keeps its id when its belongs-to-one relation is removed and the key shares a column with the id**, like a `tenantId` that both start with. `upsertGraph({ tenantId: 7, id: 1, studio: null })` and `movie.$relatedQuery('studio').delete()` gave a model with `tenantId: null`, and the next query of that model failed. The row in the database was right
- `upsertGraph()` with `relate` and `unrelate` swaps the rows of a has-one relation also when its unique key shares a column with the id of the rows, like `['tenantId', 'movieId']` and `['tenantId', 'id']`. It failed with a unique violation
- The errors of `upsertGraph()` about a model that it didn't find name an id that is a `Buffer` by its hex text, like `id=0x0188…`, not by its bytes

### Docs

- [Composite keys](/recipes/composite-keys.md#a-tenant-in-the-ids) says what `relate()` and `upsertGraph()` do with rows of two tenants when the tenant is part of the id
- New: [UUIDs as ids](/recipes/custom-id-column.md#uuids-as-ids), made by the app, and stored as `BINARY(16)` on MySQL and MariaDB
- MySQL and MariaDB: which settings to use for keys with dates in time zones whose [days can start at 01:00](/recipes/database-settings.md#mysql-and-mariadb)

### Internal

- The random tests and the tests of query plans have two minutes, not 15 seconds, so a slow machine doesn't fail them

## 5.22.1 (2026-12-30)

### Fixes

- **[upsertGraph()](/api/query-builder/mutate-methods.md#upsertgraph) finds a row whose id is written in another way than the stored one**, like a UUID in upper case, as iOS writes them, when the database takes the ids as equal. That's a `uuid` column on PostgreSQL, and text by the default collations of MySQL and MariaDB. With `relate: true` the row was deleted, without an error, and with `insertMissing: true` it was deleted and inserted again, without the columns that the graph leaves out. A `#unrelate` marker deleted it too. The models get their ids as they are stored
- **`upsertGraph()` finds a row by a composite id with a date**, like `{ userId: 1, day: '2026-01-02' }`. The drivers return the date as a `Date`, and the row wasn't found by its text: `upsertGraph()` threw a `NotFoundError`, deleted the row with `relate: true`, without an error, and deleted and inserted it again with `insertMissing: true`, without the columns that the graph leaves out. The JSON of the `Date`, like `2026-01-02T00:00:00.000Z`, finds the row too, and so does a number written like `'01'`
- PostgreSQL: `whereJsonSupersetOf()`, `whereJsonSubsetOf()`, `whereJsonHasAny()`, `whereJsonHasAll()`, `whereJsonNotArray()`, `whereJsonNotObject()` and their variants work with [knexSnakeCaseMappers()](/api/objection/#knexsnakecasemappers) and other name conversions of knex. They wrote the column as it was given, so `whereJsonHasAny('contactInfo', 'phone')` failed with `column "contactInfo" does not exist`. objection.js 3.1.5 has this bug too
- An update on MySQL or SQLite whose value is a subquery like `Model.query().from(Job.query().as('jobs')).sum('jobs.months')`, on the `Model` class itself, threw "Model Model must have a static property tableName" since 5.21.0. Such a subquery in the conditions of a write on MySQL threw it too, also in objection 3
- An update on MySQL or SQLite whose value reads the updated table in a subquery in `from()`, on another model, could read rows that the update had changed already. It reads the rows first, as it does when the subquery is of the updated model
- Types: `withGraphFetched()`, `withGraphJoined()` and `modify()` on an `AnyQueryBuilder<M>` returned a union of query builders, so the next `modifyGraph()`, `runAfter()` or `orderBy()` couldn't be called (TS2349). They return one query builder. The same goes for `modify()` with a modifier that returns the query builder or `undefined`, or query builders that load different relations: these are optional in the result
- `upsertGraph()` with existing rows that relate each other, like `[{ id: 1, parent: { id: 3 } }, { id: 3, parent: { id: 1 } }]` with `relate: true`, rejected with "the object graph contains cyclic references" since 4.16.2. It writes both foreign keys
- [cursorPage()](/api/query-builder/other-methods.md#cursorpage) on a query with `union()`, `unionAll()`, `intersect()` or `except()` throws an error that says what to do instead. The database rejected such a query, with an error about the number of columns
- Types: a function of `$modify` in object notation, or of `modifyGraph()`, can take the query builder of one or of many models, like `(query: QueryBuilder<Movie, Movie[] | Movie>) => ...`. It was refused, although `modify()` takes it
- Types: a wrong argument of `modify()` is reported for the modifier that was given. `modify(byName, 1)`, where `byName` takes a string, says that a `number` isn't a `string`. Before, TypeScript said that the function isn't the name of a modifier
- **MySQL and MariaDB: [withGraphFetched()](/api/query-builder/eager-methods.md#withgraphfetched) and `fetchGraph()` give a model the related rows whose key is written in another case**, with other accents or with spaces at the end, when the database takes the keys as equal. The default collations do, also in a foreign key, so `us` can refer to `US`. The query found such rows, but no model got them, without an error. `withGraphJoined()` did load them. The same goes for `collate nocase` on SQLite and `citext` on PostgreSQL
- `$fetchGraph()` and `fetchGraph()` give a model its related rows by a key with a date that the model has as a text, like one that was just inserted with `day: '2026-01-02'`. It got none, without a word, as the drivers return the dates of the rows as `Date`s
- Loading a relation logs a warning, once, when the related rows don't have the column of the relation mapping under that name, like `ownerId` instead of `owner_id` with [knexSnakeCaseMappers()](/api/objection/#knexsnakecasemappers). Every model got an empty relation, without a word
- [knexSnakeCaseMappers({ upperCase: true })](/api/objection/#knexsnakecasemappers) with `onConflict().merge()` on MySQL, and with [fn.excluded()](/api/objection/#fn) on PostgreSQL, no longer looks for the inserted row under the name `EXCLUDED`, which gave an error
- MySQL and MariaDB: a batch insert into a table with a composite id returns the generated part of the ids with [knexSnakeCaseMappers()](/api/objection/#knexsnakecasemappers) too, when the name of the table is converted, like `movieActors`. objection looked for the table by its unconverted name. `insertGraph()` and `upsertGraph()` put such rows in one insert again, instead of one insert per row
- A foreign key error of MySQL or MariaDB in the `sql_mode` `ANSI` is a `ForeignKeyViolationError` with its `table` and `constraint`, so `static constraintFields` finds it too. It was a `ConstraintViolationError` without them

### Docs

- The recipe for [advisory locks on MySQL](/recipes/locking-and-concurrent-updates.md#mysql-and-mariadb) works with mysql2's `bigNumberStrings: true`, which returns `'1'` for the lock. It threw then, and kept the lock

### Internal

- The tests on MySQL and MariaDB run in the `sql_mode` of the server, like the strict mode, and not without it

## 5.22.0 (2026-12-29)

### Security

- Two [allowGraph()](/api/query-builder/eager-methods.md#allowgraph) calls that give two relations the same alias don't mix what they allow. `allowGraph('actors as people').allowGraph('director as people.agency')` also allowed `actors as people.agency`, the agencies of the actors. Now the first of the two relations is allowed with what its own call allows below it, and a request for the second one is still rejected: give each relation an alias of its own.

### Behaviour changes

- **MySQL and MariaDB: a transaction of `knex.transaction()` rejects when its code caught a deadlock**, as the ones that objection starts do since 5.21.0. It does from the first query of a model in it on. Before, it did from the first `insertGraph()` or `upsertGraph()` on. See [A MySQL transaction that a deadlock ended rejects](/fork/breaking-changes.md#a-mysql-transaction-that-a-deadlock-ended-rejects)

### Features

- A query that waits for a `stream()` of its transaction gives a warning, `OBJECTION_QUERY_BEHIND_STREAM`, when the loop over the stream has taken no row for 5 seconds. A loop that awaits a query of the same transaction hangs, as both need the one connection, and nothing said why. With few rows it works, so tests can miss it. See [Streaming in a transaction](/recipes/streaming.md#in-a-transaction)

### Fixes

- **The queries of a transaction of `knex.transaction()` take turns like those of `Person.transaction()`**, from the first query of a model on. On MySQL and MariaDB, the writes of a `Promise.all()` in one were sent behind each other. When one failed with a deadlock, the server ran the others outside of the transaction, and MySQL 8.4 and MariaDB 13 kept what they wrote. On PostgreSQL and CockroachDB, pg 8 warned about queries that started at the same time, and pg 9 will reject them
- `stream()` in a transaction that is over rejects with knex's "Transaction query already complete", as other queries do. The loop waited for its first row forever, as knex refused the query without telling the stream. It happened to a `stream()` that nobody awaited, or that started after a `trx.commit()`
- PostgreSQL: a transaction with `attempts` runs again after every deadlock and serialization failure. It didn't when its callback had caught the error, or when the error of another query came first: PostgreSQL fails the queries after the deadlock with "current transaction is aborted" (`25P02`), and one next to a nested transaction rejected before the nested transaction did
- PostgreSQL: the "current transaction is aborted" errors in a transaction that objection starts have the error of the query that failed first as the `cause` of their `nativeError`. The error of a commit that saved nothing has the code `25P02`
- **A query with a union and a `groupBy()` or a `having()` is grouped right in a subquery too**, and when `page()`, `range()` and `resultSize()` count it. knex writes the `group by` after the unions, where it belongs to the last query. objection corrected that only for the outer query, so a subquery could return other rows, and a count be wrong
- MySQL and MariaDB: `forceIndex()`, `useIndex()` and `ignoreIndex()` work in a subquery, like `whereIn('movieId', Movie.query().select('id').forceIndex('idx_year'))`. They were left out without an error. On MySQL, `forShare().skipLocked()` and `forShare().noWait()` in a subquery failed with a syntax error
- **MySQL and MariaDB: writes of the same rows at once don't deadlock while they pick them.** Patches and deletes through a many-to-many relation, writes that read their own table and those with joins and a limit pick their rows in a derived table on MySQL, some of them on MariaDB too. The picked rows got a shared lock first, so two connections that wrote the same ones both waited for the other. They're picked with `for update` now. Of 360 deletes of the same actors by 6 connections, 209 failed with `ER_LOCK_DEADLOCK` on MySQL 8.4, and none do now. See [Writes lock the rows that they pick](/fork/mysql.md#writes-lock-the-rows-that-they-pick)
- MySQL: `forUpdate('movies')` and `forShare('movies')` lock only the rows of that table, with `for update of`. knex 3.3 leaves the tables out on MySQL, so a query with joins locked the rows of every table
- `asFindQuery()` in a static `beforeUpdate()` finds the rows of a many-to-many patch with join table columns and a `limit()`, like `Movie.relatedQuery('actors').for([1, 2]).patch({ characterName: 'Extra' }).limit(10)`. The limit of the patch counts the actors, and the find query counted the joined rows, so it missed some of them when the movies share actors
- [limitPerParent()](/api/query-builder/find-methods.md#limitperparent) works in a query with a `groupBy()`, a `having()` or a union. `Movie.relatedQuery('reviews').for([1, 2]).select('movieId').count().groupBy('movieId').limitPerParent(10)` counts the first 10 reviews of each movie. It gave wrong counts on MySQL, MariaDB and SQLite, like 1 for each movie, and an error on PostgreSQL, as the query that numbers the rows was grouped too. A union was an error on every database.

### Performance

- The [SQL cache](/recipes/sql-cache.md) takes columns given with `ref()`, like `Person.ref('name')`, in `where()`, `whereIn()`, `whereNull()`, `whereBetween()`, their variants, `orderBy()` and `groupBy()`. It only took them in `select()`, and a query with one anywhere else was built each time. On MySQL 8.4, a `where()` and an `orderBy()` with refs take 14% less time with the cache on, and a `whereIn()` 13% less
- MySQL: the count of [page()](/api/query-builder/other-methods.md#page), [range()](/api/query-builder/other-methods.md#range) and [resultSize()](/api/query-builder/other-methods.md#resultsize) leaves out the subqueries that the query selects, like `Movie.relatedQuery('reviews').count().as('reviewCount')` or `fn.exists(...)`. MySQL ran them for every row that it counted, not only for the rows of the page. A count of 20,000 rows takes 2.2 instead of 37.3 ms with one selected subquery, and 2.1 instead of 71.3 ms with two. A page of 20 of them takes 14.4 instead of 49.5 ms, and 14.6 instead of 83.7 ms. A query with `distinct()`, `groupBy()`, `having()` or a union keeps them, since they can change the number of rows there, and so do subqueries in `raw()` and those with an aggregate of an expression, like `sum(price * amount)`. The other databases left them out themselves
- The count of `page()`, `range()` and `resultSize()` with [withGraphJoined()](/api/query-builder/eager-methods.md#withgraphjoined) leaves out the joins when nothing else in the query uses a joined relation. A left join doesn't change which root models there are, but the database read the related rows of each of them. The count of 20,000 movies with their directors takes 2.3 instead of 7.5 ms on MySQL. With two reviews each it takes 2.2 instead of 24 ms on MySQL, 3.0 instead of 17 ms on MariaDB and 3.1 instead of 8.5 ms on PostgreSQL. A query that filters by a relation, like `where('director.name', 'Ann')`, keeps the joins, and so does one with inner joins or SQL functions
- **MariaDB: updates and deletes with a subquery find their rows by an index.** For `delete().whereIn('movieId', movies)`, `Movie.relatedQuery('reviews').for(movies).patch()` or a many-to-many `movie.$relatedQuery('actors').delete()`, MariaDB before 11.1 read and locked the whole table, and later versions still did for a `whereExists()`. With 20,000 people, deleting the two actors of a movie takes 0.8 instead of 59 ms on MariaDB 10.6. A delete of 10 movies by the name of their director takes 0.9 instead of 41 ms there, and 0.7 instead of 31 ms on MariaDB 13.1. The SQL of these writes on MariaDB is `delete reviews from reviews where ...` and `update reviews inner join (select 1) ... set ...` now. See [Updates and deletes with subqueries](/fork/mysql.md#updates-and-deletes-with-subqueries)
- **MySQL: updates and deletes with a subquery and a `limit()` find their rows by an index**, like `delete().whereIn('movieId', movies).limit(100)`. MySQL ran the subquery for each row, and read and locked the table until it had enough rows, so the whole table when fewer matched. The rows are now picked by a select first. With 40,000 reviews of which 6 match, the delete takes 0.7 instead of 38 ms on MySQL 8.4. MariaDB does the same for the writes that it's faster for. Without an `orderBy()`, the limit can take other matching rows than before. See [Writes with a subquery and a limit](/fork/mysql.md#writes-with-a-subquery-and-a-limit)

### Docs

- A query of the outer transaction that runs while a nested one does is undone too when the nested one rolls back, although its promise resolved: see [Going on after a query that failed](/guide/transactions.md#going-on-after-a-query-that-failed)

## 5.21.0 (2026-12-28)

### Behaviour changes

- **MySQL and MariaDB: a transaction rejects when its code caught a deadlock.** The server rolls back the whole transaction for a deadlock, but `Model.transaction()` resolved: the rows from before the deadlock were gone, and those from after it were saved without a transaction. Now the queries after it fail without being sent, and the commit rejects. Both errors have the code of the deadlock and the deadlock as their `cause`, so a transaction with [attempts](/guide/transactions.md#running-again-after-a-deadlock) runs again. The same goes for `ER_CHECKREAD` of MariaDB 11.6.2 and later, see [A MySQL transaction that a deadlock ended rejects](/fork/breaking-changes.md#a-mysql-transaction-that-a-deadlock-ended-rejects)

### Fixes

- **MySQL and MariaDB: the writes of a transaction are sent one at a time.** `insertGraph()` and `upsertGraph()`, the hooks of several models and a `Promise.all()` sent theirs behind each other. When one failed with a deadlock, the server rolled back the whole transaction, and ran the queries behind it outside of it: MySQL 8.4 and MariaDB 13 kept what they wrote, and with [attempts](/guide/transactions.md#running-again-after-a-deadlock) it was written twice. Now those queries fail without being sent, also when the transaction rolls back for another reason while they wait, see [Writes of a transaction are sent one at a time](/fork/mysql.md#writes-of-a-transaction-are-sent-one-at-a-time)
- **When a hook or a query of a graph fails, nothing of it runs on.** The hooks of the other models, like `$beforeInsert()`, `$beforeUpdate()` and `$afterFind()`, and on MySQL and MariaDB the other rows of an `upsertGraph()` with has-one rows, could still run queries after the error was thrown. Now it is thrown once they have finished, also by [traverseAsync()](/api/model/static-methods.md#static-traverseasync)
- **MySQL 8.0.19 and later: [merge([columns])](/api/query-builder/mutate-methods.md#merge) can list a column that the insert leaves out**, like `Movie.query().insert({ id: 1, title }).onConflict('id').merge(['title', 'rating'])`. The column gets its default, as on the other databases. Since 5.13.1 it failed with "Unknown column 'excluded.rating' in 'field list'"
- **MySQL and MariaDB: a model that is inserted with an id gets the id of the row that a [merge()](/api/query-builder/mutate-methods.md#merge) updated**, when that row was found by another unique key and keeps its own id, as on Postgres and SQLite. The model kept the id it was inserted with, which no row has, so `insertAndFetch()` didn't find the row. Several rows get theirs on MariaDB with knex's `mariadb` client. See [The id of a MySQL upsert](/fork/knex.md#the-id-of-a-mysql-upsert)
- **A write that runs again, or whose [clone()](/api/query-builder/other-methods.md#clone) runs, does the same as the first time.** The runs shared the models of the write, which each run changes. After `const archive = Movie.query().patch({ 'metadata:archived': true })`, only the first of `archive.clone().findById(1)` and `archive.clone().findById(2)` wrote the JSON field, and the second did nothing without an error. A second run of an `insert()` inserted the id that the first one got, and hooks ran on what they had already changed, so a `$beforeInsert()` that hashes a password hashed the hash, also when the first run had failed. Each run now makes its models from the input again. The `*AndFetch()` writes, which threw on a second run, can run again too. See [execute()](/api/query-builder/other-methods.md#execute)
- **What the modifier of a relation sets stays in that relation.** The queries of the relations shared one set of settings, and `from()`, `alias()`, `withSchema()`, `context()`, `sqlTags()`, `transacting()` and `usePrimary()` in the modifier of one relation changed them for all. With `withGraphFetched('[movies(archived), reviews]')` and a modifier `archived` that calls `withSchema('archive')`, the reviews were read from the schema `archive` too, and with `from('old_movies')` another relation of the same model read `old_movies`. Each relation now gets its own copy of the settings of the query. A `withSchema()` in the modifier of a joined relation, which did nothing, joins the table of that schema
- [withSchema()](/api/query-builder/find-methods.md#withschema): the last call sets the schema, as in knex. The first one did, so the `withSchema()` of a clone or of a relation did nothing when the query had a schema already
- The `transaction` of the [context](/api/query-builder/other-methods.md#context) that hooks get is the connection of the query after `query.clone().transacting(trx)`. It was the one of the query that was cloned, so a hook that used it wrote outside of the transaction. In a relation to a model of another database, it is the connection to that database
- MySQL and MariaDB: when an [upsertGraph()](/api/query-builder/mutate-methods.md#upsertgraph) unrelates many-to-many rows of several parents, a setting that the `modify` of the join table changes, like the context, stays in that query. It reached the rest of the graph write and the hooks after it
- An [onConflict()](/api/query-builder/mutate-methods.md#onconflict) without `ignore()` or `merge()` after it throws `onConflict() needs ignore() or merge() after it.` instead of `knexBuilder.table is not a function`
- An insert of several rows without any column, like `Movie.query().insert([{}, {}])`, or a many-to-many row in a graph that only sets a column of the join table, inserts them with their defaults. It failed with "The query is empty": knex has no SQL for it
- **The [signal()](/api/query-builder/other-methods.md#signal) of a query in a transaction stops only that query.** MySQL, MariaDB and PostgreSQL cancel whatever the connection runs. When a transaction had started several queries at once, an abort could cancel another one, and the aborted query ran after it: an aborted `patch()` rejected and still changed its row. Now a query with a signal of its own runs while no other one does, and never runs when it's aborted before its turn. When the [signal of a transaction](/guide/transactions.md#stopping-a-transaction) is aborted, its queries that wait don't run either
- PostgreSQL and CockroachDB: queries that start at the same time in a transaction of `Person.transaction()` or `Person.startTransaction()`, with `Promise.all()` or in the hooks of several models, are sent one at a time. pg 8 sent the next one itself, but printed "Calling client.query() when the client is already executing a query is deprecated", and pg 9 will reject it. With [pipeline mode](/fork/performance.md#graph-operations-in-a-postgres-transaction) they are still sent at once

## 5.20.0 (2026-12-28)

### Features

- **A recursive relation can load others on each of its levels**, like the movies of everyone in a tree of mentees, or the author of each comment in a thread: `Person.query().withGraphFetched('mentees.^.actedIn')`, or `{ mentees: { $recursive: true, actedIn: true } }`. Such relations were left out without an error. [allowGraph()](/api/query-builder/eager-methods.md#allowgraph) checks them on each level, and rejects a request with relations inside the recursive one that aren't allowed. See [Trees and hierarchies](/recipes/trees-and-hierarchies.md#the-tree-as-nested-objects)

### Fixes

- **MySQL and SQLite: a value of [patchMany()](/api/query-builder/mutate-methods.md#patchmany) or [updateMany()](/api/query-builder/mutate-methods.md#updatemany) that reads their own table is read before the write.** A row like `{ id: 3, score: Person.relatedQuery('children').max('score') }` could get the new score of a child that the same call had changed. See [Writes that read their own table](/fork/mysql.md#writes-that-read-their-own-table)
- **[alias()](/api/query-builder/find-methods.md#alias) and [from()](/api/query-builder/find-methods.md#from) of a [clone()](/api/query-builder/other-methods.md#clone) don't change the query it was cloned from.** After `const people = Person.query().alias('p')`, a `people.clone().alias('q')` made `people` name its columns `q.id` too. On Postgres and SQLite, a `patch()` with an alias and a join failed for the same reason, with "no such column"
- MySQL: a `delete()` can have an alias and a join, like `Person.query().alias('p').delete().joinRelated('pets')`. It failed with a syntax error
- Postgres: a `patch()` with a join takes a subquery as a value, like `Person.query().patch({ score: Person.relatedQuery('children').max('score') }).joinRelated('pets')`. It failed with a syntax error
- **MySQL: a value of an `insert()` of one row can be a subquery of its own table**, like `Person.query().insert({ name, score: Person.query().max('score') })`. MySQL rejected it with "You can't specify target table 'people' for update in FROM clause". See [Writes that read their own table](/fork/mysql.md#writes-that-read-their-own-table)
- **`patchAndFetchById()`, `patchAndFetch()`, `updateAndFetchById()` and `updateAndFetch()` resolve to the updated row when the update changes its id or moves it out of the relation.** `Tag.query().patchAndFetchById('sci-fi', { slug: 'science-fiction' })` and `ann.$relatedQuery('children').patchAndFetchById(2, { parentId: 7 })` updated the row and resolved to `undefined`, which means that there is no such row. PostgreSQL returned it, except with a `select()` or a find hook
- PostgreSQL: `patchAndFetchById()` and `updateAndFetchById()` of a many-to-many relation return the extra columns of the join table, as on the other databases. They were missing, except those in the patch
- MariaDB 13: a `patch()` or `update()` with [returning()](/api/query-builder/find-methods.md#returning) and a subquery in its conditions, like `whereIn('id', Pet.query().select('ownerId'))` or a patch through a many-to-many relation, returns the updated rows. It updated them, but resolved to the status object of the driver. See [RETURNING on MariaDB](/fork/mysql.md#returning-on-mariadb)
- MariaDB: a `delete()` or `patch()` with [returning()](/api/query-builder/find-methods.md#returning) resolves to an empty array when its conditions can't match any row, like `Person.query().delete().whereIn('id', []).returning('*')`. It resolved to the status object of the driver, `{ affectedRows: 0, ... }`, which a `for...of` can't loop over

## 5.19.6 (2026-12-28)

### Security

- **A condition that a [filter](/recipes/named-filters.md) or an `onBuild` hook of the [query context](/api/query-builder/other-methods.md#context) only adds to writes applies to every write.** On Postgres and SQLite, `patch()`, `update()` and `delete()` left it out without an error when they had a join (since 4.9.2), or a `limit()` or an `offset()` (since 5.1.0). With a filter like `(query, userId) => query.isFind() || query.where('ownerId', userId)`, which lets everyone read a row and only its owner change it, such a write changed the rows of others. Conditions that also apply to finds, like a tenant filter, weren't affected. On MySQL and MariaDB the condition applied, but the limit picked from the rows without it, so too few were written.
- **[upsertGraph()](/api/query-builder/mutate-methods.md#upsertgraph) applies such a condition to the join rows of a many-to-many relation too.** With a filter that lets a user read all people and only change their own, `Movie.query().filters({ writes: userId }).upsertGraph({ id: 1, actors: [{ id: 9, role: 'Extra' }] })` changed the `role` of person 9 in the movie, also when they belong to someone else. On MySQL and MariaDB, a graph that unrelated rows from two or more parents at once removed their join rows too. The rows of the people themselves were safe, and so were filters that also apply to finds

### Fixes

- **MySQL: `patch()`, `update()` and `delete()` change the right rows when a condition reads their own table.** MySQL ran the subquery again for each row, after it had changed the rows before it. So `Person.query().delete().whereNotExists(Person.relatedQuery('children'))` deleted a person without children, then the parent whose only child that was, and so on, and `whereExists()` could leave rows out. The rows are picked before the write now, also with a join or a `limit()`. A value that reads the table, like `patch({ score: Person.relatedQuery('children').max('score') })`, is read before the write too: it could be the new value of another row. That also happened on SQLite, and on MariaDB from 11.4 on with an `orderBy()` and a `limit()`. On SQLite, so did a value of a joined row, like `patch({ score: ref('mentor.score') }).joinRelated('mentor')`, when the write joins its own table or a condition reads it. Such a subquery also works in `raw()` and `ref('id').in()`, where it failed with "You can't specify target table". See [Writes that read their own table](/fork/mysql.md#writes-that-read-their-own-table)
- **Postgres: `patch()` and `update()` with [joinLateral()](/api/query-builder/join-methods.md#joinlateral) only change the rows of the join.** Since 5.14.0, they left the join out without an error, so `Movie.query().patch({ runtimeMinutes: 130 }).joinLateral(best)` changed every movie, also those that the subquery has no rows for. `delete()` with `joinLateral()` works there too, and on MySQL such a write can have a `limit()`
- **The conditions of an [onBuild()](/api/query-builder/other-methods.md#onbuild) after a many-to-many `unrelate()` or a `patch()` of join table extras apply to the join rows.** `person.$relatedQuery('actedIn').unrelate().onBuild(query => { query.where('releaseYear', 1999) })` unrelated every movie of the person. An `onBuild()` before the write, the filters of [filters()](/recipes/named-filters.md) and the hooks of the [query context](/api/query-builder/other-methods.md#context) were not affected
- **A to-one `$relatedQuery()` resolves to a model or `undefined` when the static [afterFind()](/api/model/static-methods.md#static-afterfind) returns an array**, like the filter that its documentation shows. `review.$relatedQuery('movie')` resolved to `[movie]`, and to `[]` for a movie that the hook filtered out, which `if (movie)` takes for a movie. Without a row, the hook got `[null]` as its `result`, and gets `[]` now. If your code unpacks that array, as in `const [movie] = await review.$relatedQuery('movie')`, take the model itself. `findById()` and eager loading were not affected
- `asFindQuery()` in a [static hook](/guide/hooks.md#static-query-hooks) like `beforeDelete()` finds the rows that the write changes when a filter or an `onBuild` hook only adds its condition to writes. It left that condition out, so a hook that deletes the files of the deleted rows got the rows of others too
- **The conditions that a [static hook](/guide/hooks.md#static-query-hooks) adds to `asFindQuery()` apply to all rows of a write with an `orWhere()`.** With the `asFindQuery().whereNull('deletedAt')` of a [soft delete](/recipes/soft-deletes.md), `Review.query().delete().where('score', 9).orWhere('score', 7)` ran `score = 9 or score = 7 and deletedAt is null`, which deleted the deleted reviews with a score of 9 again, with a new date. A hook that added a condition on who may delete a row had it apply to the last clause only. The conditions are now a group of their own, so an `orWhere()` that a hook adds can't find rows that the write doesn't change
- A write that finds its rows with a subquery keeps the settings of a [custom query builder](/recipes/custom-query-builder.md), like the `withDeleted()` of a soft delete: `patch()` and `delete()` of a many-to-many relation, `unrelate()` with a condition, and, on Postgres and SQLite, writes with a `limit()` or a join. The subquery started without them, so `movie.$relatedQuery('actors').restore()` of the [soft delete plugin](/guide/plugins.md#objection-soft-delete) restored no one
- An empty list of ids is of no row when the ids have more than one column, as with one column: `Person.relatedQuery('pets').for([])` finds nothing, and `person.$relatedQuery('pets').relate([])` relates nothing. Both threw "composite identifier [] should have 2 values"
- [insert()](/api/query-builder/mutate-methods.md#insert) of an empty array resolves to an empty array, like `insertGraph([])`, and `relate([])` of a many-to-many relation to `0`. Both failed with "The query is empty"
- `asFindQuery()` resolves to an empty array when a to-one relation has no row, like that of `movie.$relatedQuery('director').patch({ name: 'Ann' })` of a movie without a director. It resolved to `[undefined]`, so `rows.map(row => row.id)` in the hook threw
- [unrelate()](/api/query-builder/mutate-methods.md#unrelate) respects `orderBy()`, `limit()` and `offset()`, as `patch()` and `delete()` do. It left them out without an error, so `person.$relatedQuery('directed').unrelate().orderBy('releaseDate').limit(1)` unrelated every movie of the person.
- [unrelate()](/api/query-builder/mutate-methods.md#unrelate) of a belongs-to-one relation respects a join without a where clause, like `movie.$relatedQuery('director').unrelate().innerJoinRelated('actedIn')`. It left the join out, and unrelated the director without a role too.
- MariaDB: `patch()` and `delete()` of a many-to-many relation work with a `limit()`, like `person.$relatedQuery('actedIn').delete().limit(1)`. They failed with "This version of MariaDB doesn't yet support 'LIMIT & IN/ALL/ANY/SOME subquery'".
- `patch()` and `delete()` of a relation resolve to `0` when the owner has no key, like `movie.$relatedQuery('director').patch({ name: 'Ann' })` of a movie without a director. They resolved to an empty array.
- MySQL: `patch()` and `delete()` with a `limit()` work when a filter is a subquery of the same table, like `Movie.query().delete().whereIn('id', oldMovies).orderBy('id').limit(100)`. They failed with a syntax error. A subquery that a write used, like `oldMovies` here, can also be used again in other queries, which failed the same way.
- MySQL and MariaDB: [cursorPage()](/api/query-builder/other-methods.md#cursorpage) returns every row once when it sorts by an `ENUM`, `SET`, `FLOAT` or large `BIGINT` column. The cursor had the value that the driver returns, and the database sorts by another one, like the position of the `ENUM` value. So `orderBy('status').cursorPage(20)` skipped rows, and pages by a `FLOAT`, or by a `BIGINT` from 2^53 on, never came to an end. Cursors of older versions still work as they did; start with the first page again for the fix. The first page of a process that sorts a table by some columns takes one more query, which reads their types. See [sorting by these columns](/fork/mysql.md#sorting-by-enum-set-float-and-large-bigint-columns)
- **MySQL and MariaDB: [patchMany()](/api/query-builder/mutate-methods.md#patchmany) and [updateMany()](/api/query-builder/mutate-methods.md#updatemany) wrote the values of one row to another when two ids from 2^53 on were strings, like `'9007199254740992'` and `'9007199254740993'`.** The statement compares each id with the id column, and the database compares a number column and a string as doubles, which are the same for these two. Apps with ids of this size, like Snowflake ids, that `mysql2` or the app gives as strings should update. It happened with `BIGINT` ids on MySQL 8.4 and with `DECIMAL` ids on MySQL and MariaDB, since 5.3.0, and in `upsertGraph()` with the `updateBatchSize` option, since 5.17.0. Ids that are numbers or `BigInt`s, `patch()`, and the other databases were right
- `patchMany()` and `updateMany()` take two ids that are bytes, like a `BINARY(16)`, or `Date`s within the same second. Two such ids could be rejected as the same id
- MySQL and MariaDB: a row of `patchMany()` that doesn't set a `FLOAT` column keeps its exact value when another row sets the column to a string, like `'1.5'`. It was written again with six digits
- **`insert()` of several rows with [onConflict()](/api/query-builder/mutate-methods.md#onconflict) finds the model of each returned row when the database returns the key in another form**, like a `DATE` key given as `'2026-01-01'`, which Postgres returns as a `Date`. When some rows were ignored, Postgres and SQLite had written the others, and then the query threw "Could not match the rows returned by an insert", since 4.1.1. On MariaDB with the `mariadb` driver, the models of the written rows got no ids, since 4.9.9. It happened with dates and decimals, with `UUID`s in upper case, `CHAR`s and timestamps as strings on Postgres, booleans on SQLite and MariaDB, and `BIGINT`s from 2^53 on as strings on MariaDB. The database compares the keys of these rows now, in a query of its own; keys that match as before need none
- [limitPerParent()](/api/query-builder/find-methods.md#limitperparent) of a many-to-many relation returned too many rows when an owner has the same related row more than once through the join table, like an actor with two parts in a movie: `limitPerParent(1)` returned the actor twice. It counts each row of the join table now. A query with joins of its own, or one that selects all the columns of the join table, still counts such rows as one
- SQLite: [whereJsonNotSupersetOf()](/api/query-builder/find-methods.md#wherejsonnotsupersetof) finds the rows whose JSON doesn't have a key of the value, like `whereJsonNotSupersetOf('metadata', { year: 2005 })` for a movie without a `year`, as on the other databases. It left them out. With an array in the value, it returned the rows that don't have the field, which it leaves out now
- MySQL and MariaDB: [whereJsonHasAny()](/api/query-builder/find-methods.md#wherejsonhasany) and [whereJsonHasAll()](/api/query-builder/find-methods.md#wherejsonhasall) compare the whole string when the field is a string. `'drama'` also found `'drama '`, and on MariaDB 10.6 also `'Drama'`, and a string with an emoji was never found. On MySQL, `whereJsonHasAll()` no longer finds the strings of an array in the array, like `[["drama"]]`
- Postgres: `whereJsonHasAny(field, [])` finds no rows, and `whereJsonHasAll(field, [])` the rows that have the field, as on the other databases. Both threw "cannot determine type of empty array"
- Postgres: [merge()](/api/query-builder/mutate-methods.md#merge) takes [field expressions](/api/types/#type-fieldexpression), like `insert(movie).onConflict('id').merge({ 'metadata:boxOffice': 98000000 })`, as on the other databases. It failed with "column reference is ambiguous"
- A patch of several items of a JSON array keeps them all when some are values and some are SQL, like `patch({ 'metadata:genres[0]': ref('mainGenre'), 'metadata:genres[1]': 'drama' })` of an empty array. The values were written before the SQL ones, so `'drama'` became the first item and was then replaced. A field inside another one that the same patch sets is written after it too
- SQLite: a patch that copies a JSON field to another one, like `patch({ 'metadata:inCinemas': ref('metadata:isReleased') })`, copies `true` and `false`. They became `1` and `0`
- **MySQL and MariaDB: a query with a `limit()` can be the subquery of [whereIn()](/api/query-builder/find-methods.md#wherein)**, `whereInComposite()`, `ref('id').in()` and the like, and the owners of [relatedQuery()](/api/model/static-methods.md#static-relatedquery), like `Person.relatedQuery('pets').for(Person.query().orderBy('id').limit(10))`. It failed with "This version of MySQL doesn't yet support 'LIMIT & IN/ALL/ANY/SOME subquery'". The subquery is written as a derived table, where they have a limit
- `insert()` through a has-many relation whose owner isn't a model, like `Person.relatedQuery('pets').for(query).insert(pet)`, returned the pet with a query builder as its `ownerId`. The key is left out now when only the database knows it. [insertAndFetch()](/api/query-builder/mutate-methods.md#insertandfetch) returns it
- Postgres and SQLite: `insert()` of several rows with `onConflict()` takes a SQL value as the key, like a `raw()` or a subquery, when some of the rows are ignored. So does `relate()` of a many-to-many relation whose owner is a query. The rows were written, and then the query threw "Converting circular structure to JSON"
- `unrelate()` of a belongs-to-one relation works with [filters()](/api/query-builder/other-methods.md#filters), like `Movie.relatedQuery('director').for(1).filters({ tenant: 7 }).unrelate()`. It failed with an unknown column when the related model declares the filter
- `patch()` of a many-to-many relation that sets a column of the join table works with `filters()`, or a plugin like [soft delete](/recipes/soft-deletes.md), when it has a `limit()`. It failed with an unknown column
- MySQL: a `patch()` or `delete()` can join a subquery of its own table, like `Person.query().patch({ ... }).join(Person.query().as('mentor'), ...)`, or `joinRelated('mentor')` with a filter. It lost the name of the subquery, and failed with a syntax error

### Performance

- objection does less work in every query: it walks the parts of a query with a plain loop, and asks each part for its class once. An `insert()` of one row, a `patch()` by id and a `delete()` take about 3% fewer CPU instructions, and a find with [useSqlCache](/api/model/static-properties.md#static-usesqlcache) 2.9% to 6.9%
- MySQL: [whereJsonHasAny()](/api/query-builder/find-methods.md#wherejsonhasany) and [whereJsonHasAll()](/api/query-builder/find-methods.md#wherejsonhasall) check the items of an array with `MEMBER OF()`. In 20,000 rows, `whereJsonHasAll()` with 3 keys took 10.8 ms instead of 31.3 ms on MySQL 8.4, and `whereJsonHasAny()` with 1 key 10.7 ms instead of 24.4 ms. With 20 keys it takes the same time as before
- [limitPerParent()](/api/query-builder/find-methods.md#limitperparent) of a many-to-many relation is faster on Postgres and MariaDB, as it no longer looks up the rows of the join table twice. The first 3 of 100 tags for each of 200 owners took 13.5 ms instead of 20.4 ms on Postgres, 31.2 ms instead of 51.5 ms on MariaDB 10.6, and 27.6 ms instead of 26.6 ms on MySQL 8.4
- MySQL and MariaDB: a page of [cursorPage()](/api/query-builder/other-methods.md#cursorpage) far into a result that is sorted by an `ENUM` or `SET` column first is as fast as the first one, with an index on the sort columns. On 100,000 rows, the page after row 90,000 took 1.1 ms instead of 57 ms on MySQL 8.4, and 0.8 ms instead of 49 ms on MariaDB 11.4. These databases have no index ranges for such columns, so the page reads the rest of the rows with the cursor's value first, and a page where the value changes takes a second query. See [sorting by these columns](/fork/mysql.md#sorting-by-enum-set-float-and-large-bigint-columns)

### Docs

- The [MySQL page](/fork/mysql.md#json-field-expressions) says what a JSON `null` is in a cast of a JSON field on MySQL and MariaDB: `castInt()` gives `0` and `castText()` gives `'null'`, where PostgreSQL and SQLite give `NULL`. It shows how to leave those rows out, and how to get `NULL`
- MariaDB can compute a [window function](/fork/expressions.md#window-functions) in the order of another one when a select has three different windows, also in plain SQL. The [MySQL page](/fork/mysql.md#what-is-different) says which ones, and how to write the query instead

## 5.19.5 (2026-12-28)

### Fixes

- [upsertGraph()](/api/query-builder/mutate-methods.md#upsertgraph) writes every value that changed. It leaves out the columns that have their new value already, and took some changes for none, without an error: a date of a class of its own, like the `UTCDate` of date-fns, was never written over another date, and neither was an object without keys like a `URL` in a JSON column. In a JSON column, `['a']` wasn't changed to `'a'`, `[]` to `''`, nor `0` or `1` to `false` or `true`, and in a text column, an empty string wasn't changed to `0`. A number that the driver reads as a string, like a `DECIMAL`, is still the same as the number.

### Performance

- [useSqlCache](/api/model/static-properties.md#static-usesqlcache) also caches the `insert()` of one row through a relation, like `$relatedQuery('pets').insert()`, which writes the same SQL as `Pet.query().insert()`. The setting is read from the class of the related row.
- [useSqlCache](/api/model/static-properties.md#static-usesqlcache) also caches the queries that `withGraphFetched()` and `fetchGraph()` load a many-to-many relation with, unless its `join.through` has a `modify` or a filter applies to the join table. Loading the relation of one row took 168 µs instead of 195 µs on MySQL 8.4, and of ten rows 220 µs instead of 246 µs. With [usePreparedStatements](/api/model/static-properties.md#static-usepreparedstatements), these queries run as prepared statements too. A `select()` with an alias, like `select('name as title')`, is also cached.
- [useSqlCache](/api/model/static-properties.md#static-usesqlcache) also caches the common where clauses: `where({ ... })`, `whereNot()`, `whereNull()`, `whereBetween()`, `whereIn()`, `where('column', null)` and their `or` variants. Only a `where()` of a column with a value and `findByIds()` were cached. A find with three of them took 186 µs instead of 195 µs on MySQL 8.4. With the setting, the list of a `whereIn()` is padded by repeating its last value, as `findByIds()` does.
- [page()](/api/query-builder/other-methods.md#page) and [range()](/api/query-builder/other-methods.md#range) no longer count the rows when the page tells the total. A page with fewer rows than you asked for is the last one, so the total is the rows before it plus its own. A page of 10 with 7 rows took 301 µs instead of 588 µs on MySQL 8.4, one query instead of two. A full page and an empty page after the first one are counted as before, and so are pages with `withGraphJoined()` and of a query builder class with its own `resultSize()`. A test that expects the count query of such a page, or mocks its result, needs a change.
- [useSqlCache](/api/model/static-properties.md#static-usesqlcache) also caches the query that counts the rows for [resultSize()](/api/query-builder/other-methods.md#resultsize), `page()` and `range()`, when the query it counts is cached. A page that needs the count took 428 µs instead of 470 µs on MySQL 8.4.
- [useSqlCache](/api/model/static-properties.md#static-usesqlcache) also caches `count()`, `max()` and the other aggregates of a column, and `groupBy()` of columns. A `count()` of a filter took 266 µs instead of 277 µs on MySQL 8.4, and a `max()` for each group 216 µs instead of 237 µs.
- [useSqlCache](/api/model/static-properties.md#static-usesqlcache) also caches [withGraphJoined()](/api/query-builder/eager-methods.md#withgraphjoined) and [joinRelated()](/api/query-builder/join-methods.md#joinrelated) of relations without modifiers. Finding a row by id with a joined relation took 405 µs instead of 433 µs on MySQL 8.4.

## 5.19.4 (2026-12-27)

### Security

- With [usePreparedStatements](/api/model/static-properties.md#static-usepreparedstatements) on MariaDB with the `mariadb` driver, a query could run another one's statement. When the server had no room for another prepared statement (`max_prepared_stmt_count`, 16,382 by default), it ran the last statement of the connection with the values of the new query, which then failed: a `findById(2)` after a `delete().where('id', 1)` deleted row 2. The queries now wait until their statement exists, and run without one when there's no room. If you can't update, turn `usePreparedStatements` off for this driver. MySQL and `mysql2` weren't affected.

### Fixes

- [usePreparedStatements](/api/model/static-properties.md#static-usepreparedstatements) reads the same rows as without it on a connection with a `typeCast` function. With `mysql2`, a `typeCast` that calls `field.string()` for an integer column made the query fail, or could read another value. The queries of such a connection now run without prepared statements, and so do those that select a `FLOAT` column, where `0.1` was read as `0.10000000149011612`, or a `TIME(3)` column with `mariadb`, where `12:34:56.789` was read as `12:34:56.789000`. See [Prepared statements](/recipes/sql-cache.md#prepared-statements).
- With [usePreparedStatements](/api/model/static-properties.md#static-usepreparedstatements) and `mysql2`, a query no longer fails with `Can't create more than max_prepared_stmt_count statements` when the server has no room for another prepared statement. It runs without one.

### Performance

- A transaction of `Model.transaction()` or `Model.startTransaction()` starts faster. Each one asked Node.js to load objection's transaction module again, which looks it up even when it's loaded. An empty transaction took 10 to 18 µs less on MySQL 8.4, of 273 and 285 µs. The [expression methods](/fork/expressions.md#expression-methods), like `plus()`, and `limitPerParent()` did the same for their modules.
- [useSqlCache](/api/model/static-properties.md#static-usesqlcache) also caches the `insert()` of one row, and a `patch()` that sets a column to `null`. An insert took 270 µs instead of 277 µs on MySQL 8.4. With [usePreparedStatements](/api/model/static-properties.md#static-usepreparedstatements), they run as prepared statements. An insert of several rows, or with a `raw()`, a subquery or an object that knex writes in its own way, is built as before.

## 5.19.3 (2026-12-27)

### Security

- [usePreparedStatements](/api/model/static-properties.md#static-usepreparedstatements) on MySQL, which is off by default, could match rows that it shouldn't, since 5.9.0. MySQL keeps the type of a value from one run of a prepared statement to the next: after `where('name', 0)`, a `where('name', 'x')` on the same connection compared the names as numbers too, and found every name that isn't a number. So did the `where()` of a patch or a delete. A request that puts a number from a JSON body into a `where()` could do that to the queries of other requests. Strings and numbers now have a prepared statement each. MariaDB wasn't affected. If you can't update, turn `usePreparedStatements` off.

### Fixes

- A `patch()` with `usePreparedStatements` stores the same as without it. Integers from 1e15 on became `1e15` in a text column, a string after a number could become another value of an `ENUM` column or fail for a `JSON` column on MySQL, and with `mysql2` on MariaDB a `bigint` in a `BIT` column was stored as text. A `where()` that compares a text column with a `Date` finds the same rows too. See [Prepared statements](/recipes/sql-cache.md#prepared-statements).
- A class instance inside the value of a JSON column, like `{ price: new Money() }`, is written with its own `toJSON()`, not with that of a copy. The copy had no private fields, so a `toJSON()` that reads one threw. A model inside the value now leaves out what `$omitFromJson()` was called with on it.

### Performance

- A JSON column is written without a copy of its value. Inserts and updates copied every object and array of a model, and then turned those of the JSON columns into strings, which left the copies unused. An update also converted its model twice, the first time only to see whether it has anything to write. The strings are the same as before. A class with its own `$formatDatabaseJson()` still gets a copy that it can change. See [What is faster](/fork/performance.md#what-is-faster).

### Docs

- [Compared with other ORMs](/fork/performance.md#compared-with-other-orms) has the results of 5.19.2, now with inserts, updates and transactions of single rows. The fork is the fastest ORM there at finding rows and at eager loading, and drizzle-orm and typeorm are faster at writing a single row. [With the cache and prepared statements](/fork/performance.md#with-the-cache-and-prepared-statements) shows what the two settings change about it.

### Internal

- The benchmark workflow compares the fork with the other ORMs, with `-f script=orms`.
- Updates of development dependencies with security fixes: `vite`, `minimatch`, `glob` and `semver`. None of them is installed with the package.

## 5.19.2 (2026-12-27)

### Fixes

- [explain()](/api/query-builder/other-methods.md#explain) resolves to one row per table on MySQL 9.5 and newer too. The server made a tree its default format there, so `explain()` resolved to one row with the plan as text. `explain({ format: 'tree' })` still does that on every version.

### Docs

- [MySQL 9.6 and newer](/fork/mysql.md#mysql-9-6-and-newer): what an upgrade from 8.4 changes. MySQL 9.7.4 and 26.10.0 store a row whose parent doesn't exist, in spite of its foreign key, when an index like `(movieId, deletedAt)` has a `NULL` in the row. The section has the setting that prevents it, and queries that find such indexes and rows. `fn.md5()` and `fn.sha1()` need a component of the server.
- [Numbers in text columns](/recipes/database-settings.md#sqlite) with `better-sqlite3`, which stores a `7` there as `'7.0'`. `fn.jsonValue()` needs MySQL 8.0.21, not 8.0.17.

### Internal

- The integration tests also run on MySQL 8.0, on 9.7, the long-term release after 8.4, on 26.10, on PostgreSQL 15 and with `better-sqlite3`.

## 5.19.1 (2026-12-27)

### Security

- The docs name the [driver versions with security fixes](/fork/mysql.md#driver-versions-with-security-fixes): `mysql2` 3.26.5 and `mariadb` 3.5.6. Older ones have SQL injections in how they escape a value, for connections in a charset other than UTF-8, like `latin1`, or with the SQL mode `NO_BACKSLASH_ESCAPES`. They are bugs of the drivers, and nothing changed in objection, whose tests now run with `mysql2` 3.27.0 and `mariadb` 3.5.6. Update the driver of your app.

### Performance

- [stream()](/api/query-builder/other-methods.md#stream) reads the rows straight from the stream of the driver on MySQL, MariaDB and PostgreSQL. knex copies each row to a second stream first, only to call the `postProcessResponse` of its config, which objection now calls itself. Reading 10,000 rows from MySQL 8.4 took 7.9 ms instead of 10.4 ms, which is also less than the 9.2 ms of knex's own `stream()` (medians of 5 rounds on a GitHub runner).

## 5.19.0 (2026-12-27)

### Features

- `await using trx = await Person.startTransaction()` rolls the transaction back at the end of the block when it's still open, after a `return` or an error too. It works for `transaction.start()`, the nested `await trx.transaction()` and [stream()](/api/query-builder/other-methods.md#stream) as well. The syntax needs Node.js 24, or TypeScript 5.2 or newer. See [Rolling back at the end of a block](/guide/transactions.md#rolling-back-at-the-end-of-a-block).
- `signal` in the config of a transaction takes an `AbortSignal`, like `Person.transaction(callback, { signal: AbortSignal.timeout(5000) })`. An abort stops the wait for a connection and the queries of the transaction, without a [signal()](/api/query-builder/other-methods.md#signal) on each of them, and rolls it back. See [Stopping a transaction](/guide/transactions.md#stopping-a-transaction).

## 5.18.2 (2026-12-27)

### Fixes

- A [stream()](/api/query-builder/other-methods.md#stream) gives its connection back once, and only when the server has answered its whole query:
  - After a loop that read every row, knex gave the connection back twice. With other queries waiting for a connection, the pool could then lend it to two of them at once, also to two transactions. On MySQL and MariaDB, the `begin` of the second one commits what the first one wrote so far.
  - After a loop that stopped early, the next query of the connection waited until the server had sent all the other rows. With knex's `mariadb` client it waited forever. Now the rest of the query is cancelled when it takes longer than 50 milliseconds.
  - An abort of the [signal()](/api/query-builder/other-methods.md#signal) of a stream stops its query on the server, as for other queries. It only ended the loop, and the query ran on.
  - With mysql2, an error that the server found in the rest of the rows failed the next query of the connection. Now it's dropped with the rows.

  See [Stopping early](/recipes/streaming.md#stopping-early).
- A [stream()](/api/query-builder/other-methods.md#stream) rejects when its connection is lost, as when the server restarts or an admin ends the connection. mysql2 only tells the connection, and PostgreSQL's stream waited for an answer of the server, so the loop waited forever, and its place in the pool was lost too.

## 5.18.1 (2026-12-27)

### Fixes

- Batch inserts give the models the right ids after a MySQL group (Group Replication, InnoDB Cluster) is switched to multi-primary mode while the app runs, or back. The switch changes `@@auto_increment_increment` from 1 to 7 for new connections only, and objection read it once per knex instance. So models got ids of other rows, and `insertGraph()` saved children below the wrong parent, until the process restarted. On a member of a group, objection reads it once per connection now. Other servers get no extra query. If you made such a switch, check the rows that were inserted after it. See [Batch inserts](/fork/mysql.md#batch-inserts).
- `{ attempts: 3 }` in the config of a transaction also runs the callback again after `ER_CHECKREAD`, "Record has changed since last read". MariaDB 11.6.2 and newer fail a transaction with it, by default, when it writes a row that another transaction changed after its first read, where older versions wrote the row. The same for `ER_TRANSACTION_ROLLBACK_DURING_COMMIT`, with which MySQL's Group Replication fails the commit of a transaction when another member changed the same rows. See [Running again after a deadlock](/guide/transactions.md#running-again-after-a-deadlock).

## 5.18.0 (2026-12-27)

### Behaviour changes

- On PostgreSQL, a transaction rejects when the database rolled it back instead of committing it. That happens after a query in it failed and the callback caught the error: PostgreSQL saves nothing then, and doesn't call that an error, so `Model.transaction()` resolved and the rows were gone. The new error has the one of the query as its `cause`. To go on after an error, run the query in a nested transaction, see [Going on after a query that failed](/guide/transactions.md#going-on-after-a-query-that-failed).

### Fixes

- [withGraphJoined()](/api/query-builder/eager-methods.md#withgraphjoined) works again after a migration dropped or renamed a column while the app runs. It selects the columns of its tables by name, and looks them up once. So every query of the table failed with an unknown column until the process restarted. Now one query fails, and the next one looks the columns up again. See [fetchTableMetadata()](/api/model/static-methods.md#static-fetchtablemetadata).
- [cursorPage()](/api/query-builder/other-methods.md#cursorpage) rejects a cursor of a query with other sort columns, as its docs say. It only compared how many columns there were, so a cursor of `orderBy('title')` that was sent after the order had changed to `orderBy('releaseYear')` compared the title with the year, and the page started at a wrong row, without an error. A cursor has a short hash of its columns now. Cursors from before still work.
- [whereJsonPath()](/api/query-builder/find-methods.md#wherejsonpath) with `null` finds the rows without a value at the path, JSON `null` included, and with `!=` the others. knex compared with `= null`, which is never true, so both found nothing. The same bug is described for knex in [knex #6649](https://github.com/knex/knex/pull/6649).
- A query of [withGraphJoined()](/api/query-builder/eager-methods.md#withgraphjoined) no longer fails with the error of another query. The first one that needs the columns of a table looks them up, in its transaction if it has one, and the queries that start meanwhile wait for the answer. When that transaction had failed or ended, they all rejected with its error. Now they look the columns up themselves.
- [signal()](/api/query-builder/other-methods.md#signal) stops a query that waits for a connection. The abort was only noticed once the query had one, so with every connection of the pool in use, the query waited on, and rejected with knex's "Timeout acquiring a connection" instead of the signal's reason. On SQLite it even ran before it rejected.
- With mysql2 on MariaDB, JSON columns are read as they were written after a first query that got no connection. objection asks the server once how the driver returns JSON columns, and took a failed question for a "no" until the process ended. In a JSON column whose `jsonSchema` allows strings, the text `"123"` was then parsed twice and read as the number 123. Now the next query asks again. The queries that wait for the question of another query ask it themselves when it fails: on MariaDB, they were built with the JSON SQL of MySQL.
- Batch inserts give the models the right ids after a node joins or leaves a Galera cluster (MariaDB Galera Cluster, Percona XtraDB Cluster). MySQL only returns the id of the first row, and objection computes the others from `@@auto_increment_increment`, which it read once per knex instance. A Galera cluster sets it to the number of its nodes, so after a change the models got ids of other rows until the process restarted, and `insertGraph()` wrote them to the related rows. objection reads it for every insert of several rows on a cluster now, or reads the ids with `RETURNING` with knex's `mariadb` client. Without a cluster it's still read once. See [Batch inserts](/fork/mysql.md#batch-inserts).

## 5.17.0 (2026-12-27)

### Security

- [offset()](/api/query-builder/find-methods.md#offset) throws for an object or an array that isn't a `raw()` or a query, as `limit()` does. knex left it out of the query, so a page that a JSON body sends as `{ "offset": {} }` got the first rows instead of an error.

### Behaviour changes

- [join()](/api/query-builder/join-methods.md#join) and its variants throw when their conditions are empty: `{}`, `null`, or a callback that adds none, like one with an `if`. knex writes the join without an `on`, and MySQL, MariaDB and SQLite run `inner join pets` as a cross join: a find returned each row once per pet, and a patch or a delete with the join could change every row. PostgreSQL rejected it. Use `crossJoin()` to join every row with every row. A table alone, like `join(raw('pets on ...'))`, works as before.

### Features

- `upsertGraph()` takes an `updateBatchSize` option: how many rows of a table one update statement writes. An upsert that changes 70 rows of three tables took 2.4 ms instead of 8.2 ms on MySQL 8.4. The default stays 1, a statement per changed row, as a statement of many rows updates them in the database's order, which can break a unique key whose values move between rows. Rows whose own update could do more are still updated one at a time, like those of models with update hooks or of the optimistic lock plugin. See [the batch size of graph updates](/fork/mysql.md#the-batch-size-of-graph-updates).

### Fixes

- `trx.commit()` of a transaction from [startTransaction()](/api/model/static-methods.md#static-starttransaction) or `transaction.start()` rejects when the database fails the commit: after a lost connection, a conflict in a Galera cluster or with MySQL's Group Replication, or a deferred constraint that doesn't hold. It resolved, as knex's does, so the code went on as if its rows were saved. `Model.transaction(callback)` rejected already. The idea came from [knex #6653](https://github.com/knex/knex/pull/6653).
- A commit that fails on SQLite no longer leaves its transaction open on the connection. The next transaction failed with "cannot start a transaction within a transaction", and what other queries wrote belonged to the open one. This holds for every transaction that objection starts.
- [stream()](/api/query-builder/other-methods.md#stream) gives its connection back when it's closed while the query still waits for one: when its [signal()](/api/query-builder/other-methods.md#signal) is aborted, or when what reads it stops, like a response whose client is gone. knex ran the query anyway and kept the connection, so each such stream took one from the pool for good. This happens when the pool is busy, which it made worse. The idea came from [knex #6652](https://github.com/knex/knex/pull/6652).

## 5.16.2 (2026-12-26)

### Security

- [allowGraph()](/api/query-builder/eager-methods.md#allowgraph) checks `*` and other expressions without a relation name at the root. They were taken for an empty expression, so `Movie.query().allowGraph('actors').withGraphFetched('*')` loaded every relation, and the relations of those, without an end where they lead back. If you pass a relation expression from a request to `withGraphFetched()` or `withGraphJoined()` and rely on `allowGraph()`, update. The object notation had two more ways around it, `{ $allRecursive: true }` and `{ $relation: 'secret', $recursive: 2 }`, and so did an object with the marker of a parsed expression.
- `allowGraph('actors.*')` doesn't allow another relation with the name `actors`. A request for `secrets as actors` loaded `secrets`, because everything was allowed below a `*` before the relation of the name was compared.
- `allowGraph('children.^3')` allows three levels in every spelling. A request for `children.children.children.^3` got five, because the levels before the `^` weren't counted.
- A JSON value that has the name of one of objection's own markers, like `{ "$isObjectionModel": true }`, isn't taken for a model, a query builder or a knex `raw()` any more. A request could store one in a JSON column that has no schema, as text with MySQL and PostgreSQL. From then on, `toJSON()` threw "value.$toJson is not a function" for every result with that row, so one row could break a list for everyone. Writing such an object threw too, and validating one threw a `TypeError` or left its property out of the validation.
- With the `mysql` driver or mysql2 before 3.17.0, an object as a value of a query throws instead of becoming SQL. Those drivers write `{ name: 1, isAdmin: 1 }` as `` `name` = 1, `isAdmin` = 1 ``, and the JSON body of a request can have an object where an app expects a string: with it, `patch({ name: body.name })` of a model without a `jsonSchema` also set `isAdmin`. knex checks the values of `where()` and `whereRaw()`, and writes the objects of inserts and `whereIn()` lists as JSON text, but it passes on those of `patch()`, `patchMany()`, `whereBetween()`, `having()` and `raw()`. JSON columns, dates, buffers and arrays work as before, and newer drivers and the other databases aren't affected. See [an object as a value, with older drivers](/fork/mysql.md#an-object-as-a-value-with-older-drivers), also for queries that you run with knex itself.

### Fixes

- [cursorPage()](/api/query-builder/other-methods.md#cursorpage) returns the rows whose sort column is `null`. Where nulls sort last, with `desc` on MySQL, MariaDB and SQLite and with `asc` on PostgreSQL, those rows were on no page, without an error: the next page asks for `column <= value`, which is never true for null. Elsewhere it threw when the last row of a page had the null. The `nulls` of `orderBy('rating', 'desc', 'last')` work too. They were ignored for the next page, which skipped or repeated rows. A page that ends where the nulls start or end takes a second query, and so does the last page when nulls sort last.
- `hasWithGraph()` returns `true` and `graphExpressionObject()` returns the expression after `withGraphFetched('*')`. They said that there was none.
- A query whose relations `allowGraph()` rejects isn't built. With `withGraphJoined()`, it asked the database for the columns of the tables first, and an error of an expression that can't be built could hide the `UnallowedRelation` one. `resultSize()` of such a query rejects too, instead of joining the relations to count.

### Docs

- [What is bound and what is SQL](/recipes/values-and-structure.md#a-number-matches-text-on-mysql) shows how a number finds rows by text on MySQL and MariaDB: `where('resetToken', 0)` matches every token that doesn't start with a digit, so check the type of what a request sends.

## 5.16.1 (2026-12-26)

### Fixes

- [distinctOn()](/api/query-builder/find-methods.md#distincton) on PostgreSQL works with eager loading. Its columns choose the rows, but objection took them for selected ones: `Movie.query().distinctOn('studioId').withGraphFetched('actors')` returned movies without their columns, and a `distinctOn()` of the key that a relation is loaded by, next to a `select()` of other columns, loaded no related rows.

### Performance

- A model without a `jsonSchema` isn't copied to be validated any more when nothing would see the copy: no `$beforeValidate()`, `$afterValidate()` or `$set()` of its own, and the default validator. `insertGraph()` and `upsertGraph()` made a deep copy of every JSON value of each model for it. The models they return now hold the JSON objects that you gave, as `insert()` returns them, instead of copies.
- Inserts, updates and deletes don't get the default `select table.*` of finds, which knex never wrote into their SQL.
- `withGraphFetched()` doesn't look for the columns that its relations are loaded by in a query without selects, which selects them all.

### Internal

- The manual `benchmark` workflow has a third script, `graph`, which times `insertGraph()` of a small graph on MySQL 8.4 against knex and lists its CPU time by package and by function (`bench/graph.js`), and `real-db` compares with mysql2 alone, and lists the statements that each query sends and its CPU time by package.

### Docs

- [Next to knex on a real database](/fork/performance.md#next-to-knex-on-a-real-database): what objection adds to a find, a delete and an `insertGraph()` on MySQL 8.4, with and without the SQL cache.

## 5.16.0 (2026-12-26)

### Behaviour changes

- [whereLike()](/api/query-builder/find-methods.md#wherelike), `andWhereLike()` and `orWhereLike()` are case-sensitive on SQLite, as on the other databases and as knex documents them. knex wrote them as a `LIKE`, which ignores the case of ASCII letters on SQLite, so `whereLike('name', 'alice%')` also found `Alice`. objection writes a `GLOB` there, with `%` and `_` turned into `*` and `?`, and a `*`, `?` or `[` of the pattern in brackets. Use `whereILike()` to find a value in any case, as before. See [whereLike() is case-sensitive on SQLite](/fork/breaking-changes.md#wherelike-is-case-sensitive-on-sqlite).
- `fn.now(precision)` keeps a precision of 1 to 3 on SQLite, from `strftime('%Y-%m-%d %H:%M:%f', 'now')`, like `'2026-11-12 09:30:00.123'`, and throws for 4 to 6, which SQLite can't give. SQLite dropped any precision before and gave whole seconds, so `fn.now(3)` lost its milliseconds without a word. `fn.now()` without a precision is `CURRENT_TIMESTAMP` there, to the second, as before. See [fn.now() with more than 3 digits throws on SQLite](/fork/breaking-changes.md#fn-now-with-more-than-3-digits-throws-on-sqlite).

### Features

- `immediate: true` in the config of a transaction starts it with `BEGIN IMMEDIATE` on SQLite, instead of knex's `BEGIN`. A transaction that read and then wrote failed with `SQLITE_BUSY` at once when another connection wrote in between; now it takes the write lock at the start, and waits for the other writer up to the driver's busy timeout. Every way to start a transaction takes it. It throws on the other databases and in a transaction in a transaction. See [Immediate transactions on SQLite](/guide/transactions.md#immediate-transactions-on-sqlite).

### Fixes

- [whereJsonObject()](/api/query-builder/find-methods.md#wherejsonobject) on SQLite compares the JSON by value, as postgres does: the same keys in any order, and arrays with the same items in the same order. knex compared it as text, so `whereJsonObject('meta', { lang: 'fr', year: 2005 })` didn't find `{"year":2005,"lang":"fr"}`, without an error. `whereNotJsonObject()` found every row, and now finds the other values. Every row that matched before still matches. MySQL and MariaDB are knex's `json_contains()`, which also finds objects with more keys. See [On SQLite](/api/types/#on-sqlite).

## 5.15.1 (2026-12-26)

### Fixes

- A `?` in a column name or an alias stays a `?` on PostgreSQL. knex sends `$1`, `$2` and so on in place of each `?` of the SQL, also one inside a quoted name, so `select('name as n?x')` came back with the key `n$1x`, a query with a value in it failed with `could not determine data type of parameter $1`, and a column named `a?b` couldn't be inserted, patched, filtered or sorted. The knex client now quotes such a name as `"n\?x"` for objection's queries, and knex sends the `\?` as a `?`: objection replaces the client's `wrapIdentifierImpl()` once per client, so a query costs one property read. A name or a string with a `?` in raw SQL takes `\\?`, as knex documents. Found by the test of hostile names. See [a ? in a name on PostgreSQL](/fork/knex.md#a-in-a-name-on-postgresql).

### Internal

- `npm run release` no longer runs lint, the typings check and the unit tests on the machine that makes the release: the `release` workflow runs them all, with the integration tests, before it publishes.
- A manual `benchmark` workflow times two branches against each other on a GitHub runner: small queries on MySQL 8.4, knex against objection (`bench/real-db.js`), and objection's time for a query hot and after a pause (`bench/cold.js`). See the [benchmarks README](https://github.com/abedmurrar/objection.js/blob/main/bench/README.md#on-a-github-runner). The docs site is built on pull requests too, without publishing it.

### Docs

- The [timestamps recipe](/recipes/timestamps.md#dates-on-sqlite) has a section on dates on SQLite: knex's SQLite clients store a `Date` as its milliseconds and a `CURRENT_TIMESTAMP` default as text, which SQLite sorts after every number, so `where('createdAt', '>', date)` found every row with a default. It shows how to keep milliseconds or ISO text in a column, with defaults in the same form, tested on SQLite.

## 5.15.0 (2026-12-26)

### Behaviour changes

- [findById()](/api/query-builder/find-methods.md#findbyid), [deleteById()](/api/query-builder/mutate-methods.md#deletebyid), `patchAndFetchById()` and `updateAndFetchById()` throw "null was passed to ..." for a `null` id, or a `null` part of a composite id, as they do for `undefined`. `where id = NULL` matched no row, so an id that a request sent as `null` resolved to `undefined`, or deleted and patched nothing, without a word. No query is sent, and `deleteById(null)` throws before a static `beforeDelete` hook runs. `findByIds()` still leaves out a `null` of its list. See [A null id is an error](/fork/breaking-changes.md#a-null-id-is-an-error).

### Docs

- [Compared with other ORMs](/fork/performance.md#compared-with-other-orms) has the results of 5.14.0, from 5 rounds on MySQL 8.4 against the same versions of the other contenders as the run of 5.2.5. The fork found a row by id 9% faster than objection.js 3.1.5 and in 1.26 times knex's time, and was again the fastest ORM at finds and at eager loading.

### Internal

- A test gives 21 hostile names and options, with quotes, backticks, `?`, `$'`, `$&`, comment markers and backslashes, to 68 query builder methods on MySQL, PostgreSQL and SQLite, and checks that each query throws or keeps the whole string inside its quotes. Another runs such aliases through `select()`, `withGraphJoined()` and `joinRelated()` on every database. On 5.14.0 it fails for the `nulls` of `orderBy()` and for `:name:` bindings, the injections fixed in 5.14.1.

## 5.14.1 (2026-12-26)

### Security

- The `nulls` of [orderBy()](/api/query-builder/find-methods.md#orderby), `orderBy(column, direction, nulls)` or the `nulls` of an object in the array form, is `'first'` or `'last'`, and anything else throws when `orderBy()` is called. knex writes it into the SQL as it is on PostgreSQL ([knex #6627](https://github.com/knex/knex/issues/6627)), so `orderBy('name', 'asc', 'last, (select ...)')` ran the select, and an app that took the value from a request ran the request's SQL. MySQL, MariaDB and SQLite dropped such a value without a word. See [nulls first and last](/fork/knex.md#nulls-first-and-last).
- A `:name:` binding of [raw()](/api/objection/#raw) or of a `*Raw` method, like `whereRaw(':col: = 1', { col })`, keeps the name inside its quotes when it has `$'`, `` $` `` or `$&` in it. knex put the quoted name into the SQL with `String.replace()`, which reads those patterns ([knex #6636](https://github.com/knex/knex/issues/6636)): on MySQL and SQLite the closing quote was lost, and the rest of a name from a request ran as SQL. On postgres the name changed, and a `:name` value that is raw SQL with `$&` changed everywhere. objection turns named bindings into `??` and `?` now, with the same SQL for every other name and value. See [named bindings](/fork/knex.md#named-bindings-of-raw-sql).
- With the `mysql` driver or mysql2 before 3.17.0, a `?` in a name, like the alias of `select('name as n?x')`, no longer takes the first value of the query into the SQL. knex leaves the `?` inside the quoted name ([knex #6632](https://github.com/knex/knex/issues/6632)), and those drivers put the values into the SQL with `sqlstring`, which doesn't skip quoted names: with the alias and a `where()` value from a request, the query read other tables. objection asks the driver once whether it formats across quoted names, and on those drivers checks the SQL of each query before it is sent and throws when a value would land inside a quoted name, a string or a comment. mysql2 3.17.0 and newer, the mariadb driver, postgres and SQLite aren't checked. See [a ? in a name](/fork/mysql.md#a-in-a-name-with-older-drivers).

### Fixes

- [havingIn()](/api/query-builder/find-methods.md#havingin) and its `or`, `and` and `not` forms with an empty array write their condition in `HAVING`. knex wrote it in `WHERE` ([knex #6603](https://github.com/knex/knex/issues/6603)): `.having(raw('count(*)'), '>', 1).orHavingIn('sku', [])` returned no group instead of the groups with more than one row, and `orHavingNotIn('sku', [])` added `or 1 = 1` to the where clause, which matched every row, those of other tenants too. See [empty havingIn() lists](/fork/knex.md#empty-havingin-lists).

## 5.14.0 (2026-12-26)

### Features

- On PostgreSQL, `findByIds()`, `whereInComposite()` of one column, and the queries of eager loading, relating and unrelating write a list of two or more numbers or strings as `column = any(?)` with one array, instead of `column in (?, ?, ...)` with a placeholder for each value. postgres plans both the same way, with less to parse: `findByIds()` of 100 ids took 256 µs instead of 299 µs, 1,000 ids 1,192 µs instead of 1,738 µs, and `withGraphFetched('pets')` of 1,000 owners 4,665 µs instead of 5,116 µs, on a local PostgreSQL 18. With `useSqlCache`, the array is the same SQL for any length, so it isn't padded and isn't limited to 512 values: 100 ids took 243 µs instead of 323 µs. One value stays `in (?)`, which postgres turns into `= ?`. Values of mixed types, booleans, dates and `bigint`s keep the `IN` list, and so do the other databases. A `whereIn()` that you write yourself is unchanged. See [What is faster](/fork/performance.html#what-is-faster).
- `insertGraph()` and `upsertGraph()` insert the new rows of a table 100 at a time on SQLite too, like on postgres and MySQL, instead of one statement per row. In a transaction on a file database, 200 people with 5 pets each took 21 ms instead of 69 ms. `{ insertBatchSize: 1 }` keeps one row per statement. Eager loads fetch a relation for up to 10,000 owners a query with SQLite 3.32 and newer, which the `sqlite3` driver tells, instead of 999: the pets of 5,000 people took 25.0 ms instead of 26.3 ms. See [the batch size of graph inserts](/fork/mysql.html#the-batch-size-of-graph-inserts).
- On PostgreSQL, `insertAndFetch()`, `patchAndFetchById()`, `patchAndFetch()`, `updateAndFetchById()` and `updateAndFetch()` read the written row back with `returning *` in the write itself, instead of a find query after it: `patchAndFetchById()` took 182 µs instead of 306 µs, and `insertAndFetch()` 156 µs instead of 317 µs, on a local PostgreSQL 18. The find query stays whenever it would do something the write doesn't: a `$afterFind()`, `afterFind` or `beforeFind` hook of the model class, a `runBefore()`, `runAfter()` or `onBuild()` hook of the query, its context or its query builder, a `select()`, `onConflict()`, a `returning()` of the query, `castTo()` or eager loading. The `afterUpdate` hooks still get the number of updated rows. On SQLite, MySQL and MariaDB nothing changes. See [insertAndFetch()](/api/query-builder/mutate-methods.html#insertandfetch).
- `whereJsonPathExists(column, path)` and `orWhereJsonPathExists()` find the rows whose JSON has a value at a JSON path, like `$.studio.city`, JSON `null` included: `@?` on PostgreSQL, where the path can filter, like `$.tags[*] ? (@ == "horror")`, `json_contains_path()` on MySQL and MariaDB, and `json_type()` on SQLite. The path is bound. See [whereJsonPathExists()](/api/query-builder/find-methods.html#wherejsonpathexists).
- `static constraintFields`, like `{ users_email_unique: 'email' }`, makes the violations of a model's unique, foreign key and check constraints a `ValidationError` on the fields, like `email: must be unique` with status 400, instead of a database error, with the database's error as its `cause`. It matches the constraint names of MySQL, MariaDB and PostgreSQL, MySQL 8's `table.name` too, and the columns that SQLite names for a unique violation. See [constraintFields](/api/model/static-properties.html#static-constraintfields).
- `hintComment()` in updates, patches, deletes and inserts: knex 3.3 writes the optimizer hints only in selects ([knex#6640](https://github.com/knex/knex/issues/6640)), so `patch().hintComment()` sent none. They now go right after the first keyword, `update /*+ SET_VAR(foreign_key_checks=OFF) */ movies set ...`, where MySQL reads them. See [hintComment()](/api/query-builder/find-methods.html#hintcomment).
- `static generatedColumns`: columns that the database computes, like `generated always as (lower(title)) stored`. They're read as usual and left out of every insert, update, patch, upsert and graph write, where MySQL, MariaDB, PostgreSQL and SQLite reject any value for them. Before, `$query().update()` of a fetched model sent the computed value back and failed. The soft-deletes recipe uses it for its `activeName` column on MySQL. See [generatedColumns](/api/model/static-properties.html#static-generatedcolumns).
- `forceIndex()`, `useIndex()` and `ignoreIndex()`: MySQL and MariaDB index hints, written after the table and its alias, in selects, updates and patches. The query keeps its `` `movies`.* `` select, which `from(raw(...))` lost, so a join overwrote the model's `id` with the joined one. They throw on other databases, and in deletes and inserts. See [forceIndex()](/api/query-builder/find-methods.html#forceindex).
- Window frames in `over()`: `rows: [start, end]` and `range: [start, end]`, like `fn.avg(ref('runtimeMinutes')).over({ orderBy: 'releaseYear', rows: [-1, 0] })` for `ROWS BETWEEN 1 PRECEDING AND CURRENT ROW`. A negative number is before the current row, 0 the current row, a positive number after it, and `null` unbounded. Only integers and `null` are accepted. On postgres, MySQL 8, MariaDB and SQLite. See [window functions](/fork/expressions.html#window-functions).
- `explain(options)` resolves to the plan of a query: the rows of `EXPLAIN` on MySQL, MariaDB and PostgreSQL, and of `EXPLAIN QUERY PLAN` on SQLite, with the values bound, on the query's connection or transaction. `{ analyze: true }` runs the query (selects only) and `{ format: 'tree' }` picks one of the database's formats. A write is explained, not run. See [explain()](/api/query-builder/other-methods.html#explain).
- `isDistinctFrom(value)` and `isNotDistinctFrom(value)` on `ref()`, `val()`, `fn()` and `raw()`: comparisons where `null` is a value, so `Movie.ref('rating').isDistinctFrom(7.5)` keeps the movies without a rating, which `ne(7.5)` and `whereNot()` leave out. `<=>` on MySQL and MariaDB, `IS` on SQLite and `IS DISTINCT FROM` elsewhere, picked when the query is built. See [null-safe comparisons](/fork/expressions.html#null-safe-comparisons).
- `joinLateral(subquery, on)` and `leftJoinLateral(subquery, on)` join a subquery that reads the columns of the rows before it, like the best reviews of each movie: `inner join lateral (select ...) as best on true`. On MySQL 8.0.14+ and PostgreSQL. They throw on MariaDB and SQLite, which have no `LATERAL`. See [joinLateral()](/api/query-builder/join-methods.html#joinlateral).
- `settings` in the config of a transaction, like `{ settings: { 'app.tenant_id': 7, statement_timeout: '5s' } }`, sets settings of PostgreSQL for that transaction only, for row-level security and timeouts. objection sends `select set_config(name, value, true)` after `BEGIN`, with the names and values bound, so they end with the transaction and don't reach the next user of the connection. A setting that PostgreSQL rejects rolls the transaction back. It throws on the other databases and on a savepoint. See [Settings for one transaction](/guide/transactions.html#settings-for-one-transaction).
- JSON field expressions and the `whereJson*` methods work on SQLite 3.38 and newer, where they threw that they're only supported on postgres and MySQL. `ref('data:a.b')` is `json_extract()`, a patch of `'data:a.b'` is `json_set()`, and `whereJsonSupersetOf()`, `whereJsonSubsetOf()`, `whereJsonIsArray()`, `whereJsonHasAny()` and the others find the same rows as on postgres and MySQL, with `json_type()` and `json_each()`. The right side of `whereJsonSupersetOf()` and `whereJsonSubsetOf()` must be a JSON value there, and a field that holds an object is selected as JSON text. `val(object)` and `castJson()` are `json(?)` on SQLite, where `CAST(? AS jsonb)` gave 0. See [On SQLite](/api/types/#on-sqlite).

### Fixes

- An `insert([...])` on SQLite of rows that don't all have the same columns, like `[{ name: 'a' }, { name: 'b', age: 3 }]`, wrote `NULL` into the columns that some rows leave out, instead of their defaults, or failed on `not null`, with `useNullAsDefault`. Without it, knex threw. SQLite has no `DEFAULT` in the values of an insert, so the rows are now inserted in one statement for each set of columns, after their `$beforeInsert()` hooks, and the models come back in their order with the ids of their rows. The ids follow the statements: in `[{ name: 'a' }, { name: 'b', age: 3 }, { name: 'c' }]`, `c` gets id 2 and `b` id 3.
- Inserting a row through a many-to-many relation, like `post.$relatedQuery('tags').insert(tag)`, wrote the join row twice on PostgreSQL when the related class has a JSON attribute whose schema allows strings. Reading the returned row ran the work of the relation's insert a second time.
- `fullOuterJoin()` and `fullOuterJoinRelated()` compiled `full outer join` on MySQL and MariaDB, which have none, and the query failed with a bare "error in your SQL syntax" when it ran. They throw when the query is built there now, with the union of a left and a right join that gives the same rows, which [the docs](/api/query-builder/join-methods.html#fullouterjoin) show.
- `withGraphJoined()` returned the `INVISIBLE` columns of MySQL 8.0.23+ and MariaDB 10.3+, which `select *`, `findById()` and `withGraphFetched()` leave out, like a password hash made invisible to keep it out of the rows. It selects the columns of each table by name from the table metadata, which knex's `columnInfo()` gives with the invisible ones. The metadata leaves them out now, with one more query for each table, once. `columnInfo()` itself still lists them, as in knex.
- `columnInfo('email')` returned every column of the table: the argument was read as `{ table }`. It returns the info of that column now, as in knex, and its type in the typings is that of one column. The type of `columnInfo()` without a column is an object of the columns now, as it returns, instead of one column. Anything other than a column name throws.
- A CHECK violation on SQLite has the name of its constraint in `constraint`, as on the other databases, when the constraint has one. SQLite names it in the message, which db-errors didn't read.
- `whereLike()`, `andWhereLike()` and `orWhereLike()` failed on MySQL and MariaDB with a utf8mb4 connection, mysql2's default: knex writes `COLLATE utf8_bin`, which both servers reject there. objection writes `like convert(? using utf8mb4) collate utf8mb4_bin`, which works with any connection and column charset, stays case-sensitive, and matches one character with `_`. See [whereLike() on MySQL and MariaDB](/fork/knex.html#wherelike-on-mysql-and-mariadb).
- The `groupBy()` and `having()` of a query with `union()`, `unionAll()`, `intersect()` or `except()` grouped the last query of the union instead of the first: knex writes them after the unions (knex#913, knex#1630), which returned wrong rows without an error, or failed with `wrap`. They're written with the first query, inside its parentheses with `wrap`, on MySQL, MariaDB, PostgreSQL and SQLite. See [Group by with unions](/fork/knex.html#group-by-with-unions).
- JSON field expressions and the `whereJson*` methods on MySQL can use a functional or multi-valued index on the field, like `((cast(metadata->>'$.year' as signed)))`. They bound the path as `'$."year"'`, which no index matches, so MySQL scanned the whole table, also with prepared statements. A path of plain keys and indexes is now written into the SQL as `'$.year'`; a path with any other key is still quoted and bound. The same on SQLite, where `ref('metadata:year')` now uses an index on `json_extract(metadata, '$.year')`. On 50,000 rows with MySQL 8.4, a `castInt()` comparison went from 19.9 ms to 1.0 ms and a `whereJsonSupersetOf()` from 33.3 ms to 0.97 ms. See [Indexes on JSON fields](/fork/mysql.html#indexes-on-json-fields).
- `limit()`, `offset()`, `page()` and `range()` throw for a value that isn't a count, like `page('abc', 20)` from a query string. knex left such a limit and offset out of the query with only a warning, so the query read every row of the table. What knex reads stays valid: numbers, and strings that start with digits. See [A limit that isn't a number is an error](/fork/breaking-changes.html#a-limit-that-isn-t-a-number-is-an-error).
- `updateFrom()` on MySQL, MariaDB and SQLite, where knex doesn't have it, crashed with `Cannot read properties of undefined (reading 'apply')`. It now throws `updateFrom() can't be used with mysql: knex doesn't have it for that database.`, and so does any other knex method that a database lacks. `patch().ignore()` without `onConflict()` throws a clear error since #319.
- `delete().returning()` on SQLite returned the number of deleted rows: knex 3.3 leaves `returning` out of deletes there. It now returns the deleted rows as models, as on Postgres, also for `$query().delete().returning()`. It needs SQLite 3.35 or newer.
- `orderBy(column, direction, 'first' | 'last')`, and the `nulls` of the objects of `orderBy([...])`, sorted only by whether the value is null on MySQL, MariaDB, SQLite and SQL Server, not by the column, and `desc` put the nulls on the wrong side: values 1, null, 3, 2 came back as 1, 3, 2, null. knex 3.3 compiles `order by (v is not null) desc` there. The fork now sorts by whether the value is null, then by the column. postgres, which has `nulls first` and `nulls last`, is unchanged. See [Nulls first and last](/fork/knex.md#nulls-first-and-last).
- `forShare().skipLocked()` and `forShare().noWait()` on MySQL compile to `for share skip locked` and `for share nowait`. knex 3.3 writes `lock in share mode skip locked`, which MySQL rejects as a syntax error: it takes a wait mode only after `for share`. MariaDB, which has no `for share` and takes the wait mode after `lock in share mode`, and a shared lock without a wait mode compile as before. See [forShare()](/api/query-builder/find-methods.md#forshare).
- On SQLite, `insert()` of one row without an id gave the model the rowid of the row, which is the id only if the id column is an `integer primary key`. A table with another key, like a text id with a database default, got a wrong id, so `insertAndFetch()` could fetch another row and `insertGraph()` wrote the children with a wrong foreign key. Such an insert now reads the id with `returning`, as inserts of several rows already did, so it needs SQLite 3.35 or newer. An insert of a row that has its id is unchanged.
- Many-to-many `patch()`, `update()` and `delete()` of related rows on SQLite threw `no such column: _rowid_` when the related table is `WITHOUT ROWID`. They filtered the related rows by `_rowid_`. They now filter them by the ids of the related model, as on the other databases, with row values for a composite id.
- 20 `fn` helpers that SQLite doesn't have, like `fn.lpad()`, `fn.greatest()` and `fn.stddev()`, compiled on SQLite and failed there with `no such function`. They now throw `fn.lpad() doesn't exist on SQLite.` when the query is built, as the MySQL-only helpers do on other databases. See [Portability](/fork/mysql.md#portability).
- A second `onConflict()` in a query threw nothing and broke the insert: knex compiled invalid SQL on postgres, kept only the second columns on SQLite, and wrote `insert ignore ... on duplicate key update` on MySQL. It now throws `onConflict() can only be used once in a query.`. `ignore()` and `merge()` without `onConflict()` before them, or after another one, throw a clear error too, where `ignore()` crashed with `Cannot read properties of undefined (reading 'apply')`.
- `fn.grouping()` works on PostgreSQL, which has `GROUPING()` with the same meaning, instead of throwing that it's a MySQL function. `fn.bitAnd()`, `fn.bitOr()` and `fn.bitXor()` still throw there: over no rows they return all ones or 0 on MySQL and `null` on PostgreSQL.
- Upserts with `onConflict().merge()` and `merge([columns])` on MySQL 8.0.19 and later name the inserted row with a row alias, `insert ... values (...) as excluded on duplicate key update col = excluded.col`. knex writes `col = values(col)`, which MySQL deprecated in 8.0.20, with a warning on every upsert. MariaDB, older MySQL, and MySQL whose version isn't known yet keep `values(col)`. An object of updates and `fn.excluded()` keep it too, because MySQL rejects an update that names a column without a table, like `ref('hits')`, as ambiguous once the row has an alias. See [Upserts](/fork/knex.md#upserts).

### Docs

- [Hidden columns](/recipes/hidden-columns.html): a column like a password hash kept out of every response with `$formatJson()`, and out of the queries with `INVISIBLE` on MySQL and MariaDB, read with `select()` when it's needed.
- [Bulk loads with COPY on PostgreSQL](/recipes/upserts-and-bulk-writes.html#bulk-loads-with-copy-on-postgresql): a helper on `pg-copy-streams` that streams rows as CSV in a transaction, 100,000 rows in 145 ms instead of 568 ms with `insert()` in batches of 1,000 on a local PostgreSQL 18, validated with `fromJson()` and mapped with `$toDatabaseJson()`, an upsert through a temporary table, and what `COPY` leaves out: hooks, returned ids, and `ON CONFLICT`.
- [Fetched or joined](/recipes/fetched-or-joined.html): when to load relations with `withGraphFetched()` and when with `withGraphJoined()`, with times on MySQL 8.4, MariaDB 10.6 and PostgreSQL 18. Two to-many relations joined side by side took 2.5 times as long as fetched on MySQL and 5.6 times on PostgreSQL. Also filtering by a relation with `whereExists()`, joining one relation and fetching another, how `limit()` counts joined rows, and the batch size.
- [Transactions that are never finished](/guide/transactions.md#transactions-that-are-never-finished) in the transactions guide: a `startTransaction()` left open holds a connection until the pool runs out, keeps its row locks, and makes a query without `trx` wait for itself. It shows a `finally` with `trx.isCompleted()`, and how to find open transactions on MySQL, MariaDB and PostgreSQL. After `idle_in_transaction_session_timeout` ends one, PostgreSQL's pool keeps its connection until `trx.rollback()`.
- [Settings that change results](/recipes/database-settings.md): the database and driver settings that change what a query returns, checked on MySQL 8.4, MariaDB 10.6, PostgreSQL and SQLite: mysql2's local time zone and the mariadb driver's `timezone` option, `DECIMAL` and `BIGINT` values, strict mode, utf8mb4, fractional seconds, and SQLite's foreign keys, busy timeout, dates and `LIKE`.
- [Totals with WITH ROLLUP](/recipes/reports-and-totals.md#totals-with-with-rollup) in the reports recipe: `with rollup` on MySQL and MariaDB, with the outer query that MariaDB needs to sort it and the `coalesce()` that stands in for its missing `GROUPING()`, `rollup`, `grouping sets` and `fn.grouping()` on PostgreSQL, and a `unionAll()` with the total on SQLite and everywhere.
- [Soft deletes with a view](/recipes/soft-deletes.md#with-a-view-instead): a view of the rows that aren't deleted, read by one model while another writes the table, so raw SQL and other apps don't see the deleted rows either. It covers `checkOption()` on MySQL, MariaDB and PostgreSQL, SQLite's read-only views, and columns added after the view.
- [Row history on MariaDB](/recipes/row-history.md), a new recipe: system-versioned tables, a row as it was with `for system_time as of`, all its versions, and a query builder that reads a whole graph as of a time from the context. Many-to-many relations read their join table as it is now, and the page shows how to read the cast as it was. It covers the time zone of the `Date` (mysql2's `timezone: 'Z'`, the mariadb driver's `timezone: 'auto'`), `system_versioning_alter_history` for migrations, and `truncate`. Checked on MariaDB 10.6, 11.4 and 13.1.
- The upserts recipe shows [conflicts on part of a table](/recipes/upserts-and-bulk-writes.md#conflicts-on-part-of-a-table): an `onConflict(raw('(??) where ?? is null', ...))` for a unique index with a condition, on PostgreSQL and SQLite, and `on constraint` on PostgreSQL. It also shows [MERGE on PostgreSQL](/recipes/upserts-and-bulk-writes.md#merge-on-postgresql), with `merge_action()`, and why `onConflict().merge()` stays the one for requests that race: a second `MERGE` of the same new key fails with a unique violation. The returning recipe shows [old and new values](/recipes/returning-tricks.md#old-and-new-values) on PostgreSQL 18.
- A recipe of what is bound and what is SQL: values, names, operators, directions, types, counts, JSON keys, modifier names, relation expressions and raw SQL, each with a test of the SQL. See [What is bound and what is SQL](/recipes/values-and-structure.html).
- [Advisory locks](/recipes/locking-and-concurrent-updates.md#advisory-locks) in the locking recipe: `GET_LOCK()` on MySQL and MariaDB, which belongs to the connection and stays after the commit, counts once per row in a model query, and has names shared by the whole server, and `pg_try_advisory_xact_lock()` on PostgreSQL, which ends with the transaction.
- [Full-text search](/recipes/full-text-search.md), a new recipe: a `FULLTEXT` index and `fn.match()` on MySQL and MariaDB, a generated `tsvector` column with a GIN index on PostgreSQL, and an FTS5 table kept by triggers on SQLite. It covers what each one does with what a user types, with word stems and short words, and with rows of the same transaction, which InnoDB doesn't find until the commit.
- [Rows from JSON arrays](/recipes/rows-from-json-arrays.md), a new recipe: `JSON_TABLE()` on MySQL, MariaDB and PostgreSQL 17+, `jsonb_array_elements_text()` on older PostgreSQL and `json_each()` on SQLite, to group the items of a JSON column, and a list of ids as one JSON value, which MySQL and MariaDB still look up by primary key. The function helper docs no longer suggest `fn()` for `JSON_TABLE()`, which it can't write.

### Internal

- The hidden checks of the MERGE section of the upserts recipe ran only when the knex client was named `pg`. CI names it `postgres`, so they never ran there. They check the dialect now.
- `pg-copy-streams` is a dev dependency, for the tests of the COPY recipe.
- A test checks the plans of the SQL of eager loading (has-many, belongs-to-one, many-to-many, composite keys and `limitPerParent()`), `page()` and `cursorPage()` on MySQL and MariaDB for 10, 1,000 and 10,000 keys, and fails when a table is read in full. See [Query plans](/fork/performance.html#query-plans).
- The doc tests drop the views a page creates, before its tables, and keep dropping MariaDB's system-versioned tables. A page that failed before dropping its view made the next pages fail on PostgreSQL, which doesn't drop a table that a view reads, and on MySQL and MariaDB, where creating the view again failed.
- The test that two unique and required keys of `upsertGraph()` can't be swapped runs in a transaction. Its two updates are sent at once, and on two connections of the pool, PostgreSQL could end them with a deadlock instead of the unique violation, which failed CI now and then.

## 5.13.0 (2026-12-25)

### Features

- [Model.replicas()](/api/model/static-methods.md#static-replicas) gives a model class the knex instances of read replicas of its database. A query that only reads runs on a replica, and the replicas take turns. Everything else runs on the primary, the class's `knex()`: writes, the queries that a write starts, like the fetch of `insertAndFetch()` and the reads of `upsertGraph()`, reads that lock rows with `forUpdate()` and the like, transactions, and queries with a knex instance of their own. Subclasses inherit the replicas, unless they have a knex instance of their own, like classes bound with `bindKnex()`. For reads right after a write, [usePrimary()](/api/query-builder/other-methods.md#useprimary) runs a query and the queries it starts on the primary, and [withPrimary(fn)](/api/objection/#withprimary) every query of a function, also after awaits, with Node's `AsyncLocalStorage`. Classes without replicas run as before. New recipe: [Read replicas](/recipes/read-replicas.md).

## 5.12.0 (2026-12-25)

### Features

- [withSqlTags()](/api/objection/#withsqltags) and [sqlTags()](/api/query-builder/other-methods.md#sqltags) add tags to the SQL of queries as a comment in the [sqlcommenter](https://google.github.io/sqlcommenter/spec/) format, `select ... /*action='list',route='%2Fmovies'*/`, so that the database's process list and monitoring tools show which request ran a query. `withSqlTags(tags, fn)` tags every query that `fn` runs, also after awaits and in transactions, with Node's `AsyncLocalStorage`; `sqlTags()` tags a query and the queries it starts, like those of `withGraphFetched()`. Keys and values are percent-encoded, everything but letters, digits and `-_.~`, so a tag can't end the comment, or make it SQL that MySQL runs (`/*!`) or an optimizer hint. The comment is added after the SQL cache. Queries without tags run as before. New recipe: [Tagging queries with the request](/recipes/tagging-queries.md).

### Plugins

- [@abedmurrar/objection-optimistic-lock](/guide/plugins.md#objection-optimistic-lock), a new package in `packages/objection-optimistic-lock`: every update raises a version column, and a write that gives the version it read rejects with an `OptimisticLockError` (status 409) when the row no longer has it. It checks `$query()` writes, patches and updates with a version in their data, the rows that `upsertGraph()` patches, and `$query().delete()`, typed for TypeScript. Two writes of the same version at once on MySQL let exactly one through.

## 5.11.0 (2026-12-25)

### Features

- [signal()](/api/query-builder/other-methods.md#signal) stops a query when its `AbortSignal` is aborted, like `fetch()`, and rejects with `signal.reason`. A running query is cancelled in the database on MySQL, MariaDB (both drivers) and PostgreSQL with `pg`, with `KILL QUERY` or `pg_cancel_backend()`; a `sleep(2)` aborted after 200 ms rejected after 208 to 219 ms on all four, and left nothing running on the server. On SQLite the query finishes, then rejects. The signal reaches the queries that a query starts, like those of `withGraphFetched()`, `insertGraph()` and `resultSize()`, and the ones that haven't started don't run. `stream()` ends its query. The connection of a cancelled query is closed instead of being lent again. Queries without a signal run as before. New recipe: [Cancelling queries](/recipes/cancelling-queries.md).

### Docs

- [Joined or fetched](/fork/performance.md#joined-or-fetched) compares `withGraphJoined()` and `withGraphFetched()` on MySQL: joining was about 20% faster for one movie with its director and studio, and fetching was faster for 100 movies. The `withGraphJoined()` and `withGraphFetched()` docs link to it.
- New recipe, [Caching lookup tables](/recipes/lookup-tables.md): keep the rows of a small table that rarely changes in memory, read them again after a time, and clear them on the model's writes, right away and after the commit. It says what such a cache can't see: other processes, its own transaction, and other tenants' databases. Its code runs in the tests.
- [Batch size](/fork/performance.md#batch-size) measures the `maxBatchSize` of eager loading on MySQL: outside a transaction, batches of 2,500 loaded the relation of 10,000 parents in half the time and of 5,000 in about 30% less, and in a transaction they were up to 10% slower. The default stays at 10,000 parents a query.

## 5.10.0 (2026-12-25)

### Features

- [withGraphJoined()](/api/query-builder/eager-methods.md#withgraphjoined) warns when it joins two to-many relations side by side, like `[directedMovies, actedIn]` or `[mentor.directedMovies, actedIn]`. The database then returns a row for each pair of their related rows, so a person with 10 of each comes back as 100 rows. The warning is a Node.js process warning with the code `OBJECTION_JOINED_TO_MANY`, emitted once for each pair of relations by a query that runs. It names the two relations and says to use `withGraphFetched()`, or to load one of them with `fetchGraph()` after the query. `node --disable-warning=OBJECTION_JOINED_TO_MANY` turns it off, and `process.on('warning')` receives it. A chain like `directedMovies.actors` and to-one relations don't warn.

## 5.9.0 (2026-12-24)

### Features

- [usePreparedStatements](/api/model/static-properties.md#static-usepreparedstatements): on MySQL and MariaDB with the `mysql2` or `mariadb` driver, `static usePreparedStatements = true` runs the queries that the [SQL cache](/recipes/sql-cache.md#prepared-statements) runs again with the driver's `execute()`, so the server parses and plans each shape once for each connection. A `findById()` took 6% to 10% less, a `patch()` by id 2% to 10% less. Every column type tested returned the same values as without it, on both drivers and both servers. Other databases and drivers ignore it. A CI run of the integration suite on MySQL and MariaDB has it on.

### Fixes

- With the `mysql2` driver on MariaDB, a string in a JSON column whose schema allows strings, like `'123'`, was read as the number `123`, and `'{"a":1}'` as an object. mysql2 3.23 and newer returns MariaDB's JSON columns parsed, and objection parsed them a second time. objection now asks, once for each knex config and before its first query, how the driver returns them: `select json_extract('["x"]', '$[0]')` comes back as `x` when it parses them. Older mysql2 versions, and MariaDB before 10.5, return the text, which is parsed as before.
- mysql2's `jsonStrings` option, which returns JSON columns as text, had the same effect on MySQL the other way around: `'123'` was read as `'"123"'`. objection reads the option from the connection settings of the knex config and parses the text.

### Docs

- New recipe, [Finding N+1 queries](/recipes/n-plus-one-queries.md): count the queries of a test or a request with the tracing channel and `AsyncLocalStorage`, fail a test when a query runs once for each row of another, and warn about it in development. Its code runs in the tests.

### Internal

- The test of the paging recipe awaited nothing from its cursor pagination example, which then ran after the page's database was gone and printed "no database connection". It now awaits the route and checks the movies it sends.

## 5.8.1 (2026-12-24)

### Fixes

- `withGraphFetched()`, `fetchGraph()` and `upsertGraph()` failed on PostgreSQL when they loaded a relation with a key of more than one column for more than about 7,700 owners. PostgreSQL ran out of stack on the list of tuples (`stack depth limit exceeded`). SQLite failed the same way above 997 owners (`Expression tree is too large`). A relation with such a key is now fetched for at most 4,000 owners a query on PostgreSQL and 900 on SQLite. A `maxBatchSize` you give is kept as it is, and MySQL and MariaDB, which took 20,000 owners of a 7-column key, keep 10,000.

### Internal

- A new test runs about 80 queries that each differ from another in one argument that isn't a value: an operator, a column, the order of clauses, an alias, `whereNotIn`, a patched column. Each runs once on a model with an empty SQL cache and once on a model whose cache all of them share, and the two must send the same SQL. It fails if two shapes ever get the same key. Breaking the key by hand (dropping the operator, the `not` of `whereNotIn`, or the alias) makes it fail.

## 5.8.0 (2026-12-24)

### Features

- [insertSelect(columns, query)](/api/query-builder/mutate-methods.md#insertselect): inserts the rows of a query builder, a knex query builder or a `raw()` in one statement, `insert into table (columns) select ...`, with the columns escaped as identifiers and the values bound, and resolves to the number of inserted rows on MySQL, MariaDB, Postgres and SQLite (knex reads only the id of the first row there). It runs no hooks and no validation, and makes no models. `tableName()` inserts into another table. It throws on `$query()` and relation queries, whose inserts set the keys of the relation, and with `from()`, `table()` or `into()`, which would replace the column list and insert by the order of the table's columns. The error of `insert()` given a query now names `insertSelect()`, which replaces the hand-written knex insert of its docs.

## 5.7.0 (2026-12-24)

### Features

- [Running again after a deadlock](/guide/transactions.md#running-again-after-a-deadlock): `{ attempts: 3 }` in the config of `Person.transaction()`, `transaction()` and `$transaction()` runs the callback again in a new transaction after a deadlock on MySQL and MariaDB (`ER_LOCK_DEADLOCK`) or Postgres (`40P01`), or a serialization failure on Postgres (`40001`), with a short random wait between attempts. Other errors, and the conflict of the last attempt, reject at once. `afterRollback()` runs after each failed attempt and `afterCommit()` once. `startTransaction()`, `transaction.start()` and a transaction in a transaction reject `attempts`, and so do the typings. knex gets the config without it. The recipe [Retrying after a deadlock](/recipes/locking-and-concurrent-updates.md#retrying-after-a-deadlock) uses it instead of a loop of its own.

### Documentation

- [TypeScript](/fork/typescript.md#named-modifiers-are-checked): a modifier that returns its query and calls the model's own `ref()` needs a return type, or TypeScript reports TS7023.

### Examples

- The old `examples/koa`, `examples/koa-ts` and `examples/minimal` are gone. [Getting started](/guide/getting-started.md) points at `examples/movies` and `examples/fastify-ts`, and keeps its standalone example on SQLite for trying things out.
- [`examples/fastify-ts`](https://github.com/abedmurrar/objection.js/tree/main/examples/fastify-ts): a typed movie API on Fastify 5, TypeScript and PostgreSQL 17. Node runs the `.ts` files, and `tsc` only checks them: relations typed from `relationMappings`, `Loaded<>` and `castTo<>()` results, a file of the mistakes the types catch, one-statement patches with `RETURNING`, and a GIN index that the jsonb filter uses. The CI job type checks the app against this checkout too.
- [`examples/plugin`](https://github.com/abedmurrar/objection.js/tree/main/examples/plugin): the `plugin` and `plugin-with-options` samples are one, rewritten: options checked when the plugin is applied, async hooks, a query builder that extends the model's own, typings with a type check, and tests on `node:test` for graph inserts, a spoofed `createdBy` and two plugins stacked both ways round. `examples/plugin-with-options` is gone. CI runs it against this checkout.
- [`examples/admin`](https://github.com/abedmurrar/objection.js/tree/main/examples/admin): an admin list of movies on Express 5 and MySQL 8.4 with both plugins on one model: a DataTables 3 page served by objection-datatables, with a search in the director's name, and soft deletes of movies and reviews with restore and erase. CI installs this package under the name `objection`, as plugins need, with the soft delete plugin of the checkout.
- [`examples/jobs`](https://github.com/abedmurrar/objection.js/tree/main/examples/jobs): two jobs over a table of 200,000 movies on MySQL 8.4. An export with `stream()` and `fetchGraph()` for each batch used 146 MB, where one query with `withGraphFetched()` used 600 MB. A batch update with `cursorPage()` and `patchMany()` saves its cursor in the transaction of each page, so it carries on after a crash. Its README also shows why to run `ANALYZE TABLE` after a bulk load into new tables: without it, the first export took 46 s instead of 3.4 s. CI runs its tests like the other examples.

## 5.6.2 (2026-12-23)

### Bug fixes

- [timeout()](/api/query-builder/other-methods.md#timeout) and [options()](/api/query-builder/other-methods.md#options) reach the queries that a query starts: those of `insertGraph()` and `upsertGraph()`, the relations of `withGraphFetched()`, the fetch of `insertAndFetch()` and the other `*AndFetch*()` methods, the count of `page()` and `relate()` of the static `relatedQuery()`. They reached only the first query, or none, so `timeout(ms, { cancel: true })` didn't bound a graph. A query with its own `timeout()` or `options()`, like one in `modifyGraph()`, keeps them.

## 5.6.1 (2026-12-23)

### Bug fixes

- The typings take what knex takes: [forUpdate()](/api/query-builder/find-methods.md#forupdate), `forShare()`, `forNoKeyUpdate()` and `forKeyShare()` take the tables to lock, as names, model classes or an array; `connection()` takes a connection of the driver, not a knex instance; `debug()` takes `enabled`; and [transaction(knex, callback, config)](/api/objection/#transaction) takes knex's config, like `{ isolationLevel: 'serializable' }`, which it already passed on.
- `debug(false)` turns debugging off, as in knex. It turned it on.
- `forShare(['movies'])`, `forNoKeyUpdate()` and `forKeyShare()` with an array of tables compiled to `for share of "movies" as "0"` on PostgreSQL, a syntax error, as knex 3.3 takes an array only in `forUpdate()`. The tables are passed to knex one by one.

## 5.6.0 (2026-12-23)

### Features

- Isolation levels without `raw()`: every way to start a transaction takes knex's config, like `Person.transaction(callback, { isolationLevel: 'serializable' })`, `Person.startTransaction({ readOnly: true })`, `transaction(Person, Movie, callback, config)` and `transaction.start(knex, config)`. Only `transaction(knex, callback, config)` passed it on before. A level or `readOnly` on a nested transaction, which is a savepoint, throws, as knex ignored it; so does `'snapshot'` outside SQL Server, and both options at once on MySQL and MariaDB, where knex 3.3 sends them without a comma. An unknown level rejects the promise, where `Model.transaction()` threw. The typings take the config, and the [transactions guide](/guide/transactions.md#setting-the-isolation-level) says what each level does on each database: its `SET TRANSACTION` in `raw()` failed on MySQL and MariaDB.

### Examples

- [`examples/tenants`](https://github.com/abedmurrar/objection.js/tree/main/examples/tenants): a movie catalog for many tenants on Express 5 and MySQL 8.4, with a database for each tenant. The models are bound to the tenant of the request's API key with `bindKnex()`, the tenants and the hashes of their keys are in a control database, and a new tenant gets its database created and migrated, with what was made removed again if a step fails. The tests run in CI against the packed package, like `examples/movies`.

## 5.5.3 (2026-12-23)

### Bug fixes

- [clear()](/api/query-builder/other-methods.md#clear) takes knex's names of the parts of a query: `clear('order')` removes `orderBy()` and `orderByRaw()`, `clear('join')` every join, `leftJoin()` and `joinRelated()` too, `clear('with')` also `withRecursive()`, and `'group'`, `'having'`, `'union'`, `'columns'` and `'hintComments'` work. They did nothing, or removed only the calls of that exact name. `clear('select')` and `clear('where')` now remove what `clearSelect()` and `clearWhere()` remove, like `count()` and `whereIn()`; `clear(/^where$/)` removes only `where()`. Other names still select the operations of that name, like `clear('orderBy')`.
- Arguments of knex that were dropped work: [first('id', 'title')](/api/query-builder/other-methods.md#first) selects its columns, [insert(data, returning)](/api/query-builder/mutate-methods.md#insert), `update()` and `patch()` take the columns to return second, and the options of `returning()` third, and [stream(options)](/api/query-builder/other-methods.md#stream) passes `highWaterMark` or `pg-query-stream`'s `batchSize` to the driver, without changing the object. Options that aren't an object throw. The typings take them.

### Docs

- Notes about knex 3.3: [forNoKeyUpdate()](/api/query-builder/find-methods.md#fornokeyupdate) and `forKeyShare()` only work on PostgreSQL and throw on MySQL; [updateFrom()](/api/query-builder/find-methods.md#updatefrom) throws on MySQL and SQLite, where `patch().join()` works; and knex leaves the hints of [hintComment()](/api/query-builder/find-methods.md#hintcomment) out of updates and deletes. [knex methods](/fork/knex.md#left-out-on-purpose) says to set knex's `queryContext()` in `onBuildKnex()`, since `context()` doesn't reach `wrapIdentifier` or `postProcessResponse`, and points `pipe()` to `stream()`.

## 5.5.2 (2026-12-22)

### Bug fixes

- [increment() and decrement()](/api/query-builder/mutate-methods.md#increment) work like knex's: the amount defaults to 1, so `increment('views')` adds 1 where it failed with "Undefined binding(s)", and an object changes several columns by their own amounts in one query, `increment({ runtimeMinutes: 5, releaseYear: 1 })`. The typings take both forms. An amount that is no number, a string of a decimal number or a BigInt rejects the query: `null` set the column to `NULL`.

## 5.5.1 (2026-12-22)

### Bug fixes

- `insert()`, `patch()`, `update()`, `patchMany()`, `updateMany()`, `insertGraph()`, `upsertGraph()` and `fromJson()` throw a clear error when given a query builder, a knex query builder, a function, or a `raw()`, `ref()`, `val()` or `fn()` as the whole object, and write nothing. An objection query builder or a `raw()` had its private fields written as columns, like `insert into movies (_operations, _context, ...)`, and the others threw an unclear `$setJson` error. They can still be the values of properties. For `INSERT ... SELECT`, [insert()](/api/query-builder/mutate-methods.md#insert) shows how to write it with knex.

## 5.5.0 (2026-12-22)

### Features

- Named filters: a model declares conditions by name in [`static filters`](/api/model/static-properties.md#static-filters), and [`filters({ tenant: 7 })`](/api/query-builder/other-methods.md#filters) turns them on for a query and every query it starts: eager loading with `withGraphFetched()` and `withGraphJoined()`, `joinRelated()`, the reads and writes of `insertGraph()` and `upsertGraph()`, and its subqueries, like `relatedQuery()` in a `select()`. Each query applies the filters that its model class declares, in its own parentheses, to finds, patches, updates and deletes; inserts aren't filtered. Nothing is on by default, and a name that no reachable model declares throws. For tenants in shared tables, or only the published rows. A query without filters does no extra work. See [Named filters](/recipes/named-filters.md).

### Docs

- [Compared with other ORMs](/fork/performance.md#compared-with-other-orms) has the results of 5.2.5 against the latest versions of knex, kysely, drizzle-orm, sequelize, typeorm and mikro-orm, from 5 rounds on MySQL 8.4. The fork is still the fastest of the ORMs at finding rows and at eager loading.

## 5.4.0 (2026-12-22)

### Features

- [`trx.afterCommit(callback)` and `trx.afterRollback(callback)`](/guide/transactions.md#after-commit-and-after-rollback): run work like sending an email or queueing a job only once the transaction has committed, or clean up after it rolled back. The callbacks run one by one in registration order, and the promise of `Model.transaction()`, `transaction()`, `trx.commit()` and `trx.rollback()` settles after them. The callbacks of a nested transaction (a savepoint) run when the outermost transaction commits, and are dropped when the savepoint rolls back. A callback that throws doesn't reject a committed transaction: its error goes to knex's `log.error`. [`transaction.afterCommit(trxOrKnex, callback)` and `transaction.afterRollback(trxOrKnex, callback)`](/api/objection/#transaction-aftercommit) do the same for any knex transaction, and outside a transaction `afterCommit()` runs the callback right away. Typed as `TransactionWithHooks`. A transaction that registers no callback does no extra work after it ends, and queries don't change.

## 5.3.0 (2026-12-22)

### Features

- [patchMany()](/api/query-builder/mutate-methods.md#patchmany) and [updateMany()](/api/query-builder/mutate-methods.md#updatemany) update a list of rows by their ids, each with its own values, in one statement: `Movie.query().patchMany([{ id: 1, runtimeMinutes: 131 }, { id: 2, title: 'Northern Lights' }])`. Each column gets a `case` of the ids, with every value bound, and a column that a row leaves out keeps its value. The rows are validated like those of `patch()` and `update()`, run `$beforeUpdate()` and `$afterUpdate()`, can have composite ids, raw values and JSON field expressions, and the query's other where clauses still apply. A long list is written in batches of 500 rows (the `batchSize` option), in the query's transaction. Patching 10,000 rows took 130 ms on MySQL 8.4, where 2,000 `patch()` calls in a transaction took 320 to 390 ms. It works on MySQL, MariaDB, postgres and SQLite.

## 5.2.8 (2026-12-22)

### Bug fixes

- A modifier of a many-to-many relation in `withGraphJoined()` can select the `extra` columns of the join table, like `actors(m)` with `m` selecting `'people.name', 'characterName'` or `'movie_actors.characterName'`. The SQL failed, since the join table isn't in the subquery of the modifier; the columns are now selected from the join table. `withGraphFetched()` already selected them. A modifier that picks columns still gets no `extra` columns it doesn't select, as before. See [Picking the columns](/recipes/extra-properties.md#picking-the-columns).

### Docs

- [ref().model()](/api/types/#class-referencebuilder), which qualifies a column with the table or alias that the query uses for a model class when the query is built, is documented, and [tableRef()](/api/query-builder/other-methods.md#tableref) says why it returns the table name, not the relation name, in a modifier of a `relatedQuery()` used as a subquery.

## 5.2.7 (2026-12-22)

### Performance

- [`useSqlCache`](/api/model/static-properties.md#static-usesqlcache) caches `findByIds()` and the queries of `withGraphFetched()` and `fetchGraph()` for relations other than many-to-many: a `whereInComposite()` of one column with up to 512 values of one type. Each length of the list was SQL of its own, so the list is padded by repeating its last value to one of 32 lengths, at most a quarter more values, which find the same rows. Loading `pets.toys` of 91 to 100 people on MySQL took 6 to 11% less CPU time in Node. A model without `useSqlCache` builds its lists as before.

## 5.2.6 (2026-12-22)

### Security

- The where clauses that an [onBuild()](/api/query-builder/other-methods.md#onbuild) hook or a `context({ onBuild })` hook adds are grouped apart from the query's own. A filter added in a hook, like the `deletedAt is null` of a soft delete plugin or a tenant condition, was and-ed with the query's clauses without parentheses, so `Review.query().where('score', 9).orWhere('score', 7)` ran `where "deletedAt" is null and "score" = 9 or "score" = 7` and found the deleted reviews with a score of 7. [@abedmurrar/objection-soft-delete](https://www.npmjs.com/package/@abedmurrar/objection-soft-delete) and the [soft deletes](/recipes/soft-deletes.md) recipe add their filter this way. A hook that calls `orWhere()` now ors within its own group, and can no longer widen the query's conditions.

### Docs

- The [upserts](/recipes/upserts-and-bulk-writes.md#many-rows-in-one-statement) recipe covers upserts of many rows in one statement: the SQL that knex writes for MySQL and MariaDB, postgres and SQLite, that every row is validated as an insert and runs `$beforeInsert()` but not `$beforeUpdate()`, that `merge()` lists the same columns for every row, and which databases return the ids of the rows: MySQL returns none. MySQL 8.4 warns that `values()` in `on duplicate key update` is deprecated, and still runs it.

## 5.2.5 (2026-12-22)

### Security

- `castTo()` of [`ref()`](/api/types/#class-referencebuilder) and [`val()`](/api/types/#class-valuebuilder) throws for a type that isn't a type name. The type is written into the SQL, so `ref('id').castTo('int) or 1=1 --')` added a condition to the query when an app passed a type from a request. Type names like `integer`, `varchar(255)`, `decimal(10, 2)`, `double precision`, `timestamp(3) with time zone`, `public.mytype` and `integer[]` work as before; use `raw()` for any other cast. `fn.cast()` already checked its type. Found in the issues of other ORMs: peewee had the same hole in `cast()` ([peewee#3095](https://github.com/coleifer/peewee/issues/3095)).

### Bug fixes

- A modifier name that every object has, like `constructor`, `toString` or `__proto__`, throws `ModifierNotFoundError` in `modify()` and in relation expressions like `pets(constructor)`, like any other unknown modifier. It found the function of `Object.prototype` and changed nothing, so a filter name from a request could be skipped without an error.
- A relation name like `constructor` throws "unknown relation" in `withGraphFetched()`, `withGraphJoined()`, `joinRelated()` and `relatedQuery()`. It threw "Duplicate relation name" or "mapping.relation is not a constructor".

### Examples

- [`examples/movies`](https://github.com/abedmurrar/objection.js/tree/main/examples/movies): a REST API on Express 5 and MySQL 8.4 with the schema of the docs, laid out like a real project: migrations, seeds, one model per file, services and routes, configuration from the environment, a `docker-compose.yml`, and tests against a real database. CI runs its tests against the packed package on every pull request.

## 5.2.4 (2026-12-22)

### Bug fixes

- The SQL cache of [`useSqlCache`](/api/model/static-properties.md#static-usesqlcache) counts the length of the SQL it keeps toward its bound of 1,000,000 characters per model class and knex config, along with the keys. It counted only the keys, which are short for long SQL, so up to 10,000 shapes of SQL could stay in memory per model class whatever their length.

## 5.2.3 (2026-12-22)

### Performance

- The models of a query whose `select()` leaves out the columns that `withGraphFetched()` loads its relations by, like `Person.query().select('name').withGraphFetched('pets')` without the id, keep V8's fast properties. The query selects the columns too, and deleted them from the models after loading the relations, which turns an object into a slow dictionary for good. The models are now copied without them, which is faster than the delete. Loading 1,000 people with 1,000 pets this way and reading them took 4.23 ms instead of 4.53 ms on MySQL, and 6.99 ms instead of 7.56 ms on SQLite. The copies replace the models before `runAfter()` and `$afterFind()` see them, so the hooks get the models the query returns, as before. The models of a relation's query, of `fetchGraph()`, of a class that reads its rows itself or has its own `omitImpl()`, and models with a property the constructor hides from `Object.keys()`, are not copied: the columns are deleted, as before.

## 5.2.2 (2026-12-22)

### Plugins

- [@abedmurrar/objection-soft-delete](/guide/plugins.md#objection-soft-delete), a new package in `packages/objection-soft-delete`: `delete()` sets a column to the time of the delete, finds leave the deleted rows out, also in relations and graphs, and the query builder gets `withDeleted()`, `onlyDeleted()`, `restore()` and `hardDelete()`, typed for TypeScript.
- [objection-datatables](/guide/plugins.md#objection-datatables) 3.0.0, in [its own repository](https://github.com/abedmurrar/objection-datatables): server-side processing for DataTables 3 on this package, with the columns a request may read listed, the search grouped inside the query's own filters, and typings.
- objection-datatables 3.1.0: paths of relations like `director.agency.name`, search and order by the columns of relations, and the query's `allowGraph()` narrows the relations a request can load.

### Performance

- The related models that `withGraphFetched()` and `fetchGraph()` load through a modifier whose `select()` leaves out the join column, like `pets(onlyName)` with `select('name')`, keep V8's fast properties, for every kind of relation. The query selects the column to find each row's owner, and it was deleted from the models afterwards, which turns an object into a slow dictionary for good. The models are now created without it, and the owner keys are read from the rows, as for many-to-many relations since 4.15.2. Loading 100 people with 1,000 such pets and reading them took 1.70 ms instead of 2.29 ms on MySQL, and 3.12 ms instead of 3.56 ms on SQLite. No hook sees a difference: `$afterFind()` already ran after the delete. When something reads the column in between (a relation loaded by it, a `runAfter` of the context, `withGraphJoined()`, or a model with its own `$parseDatabaseJson()`), it is deleted later, as before.

### Internal

- New random graph tests for the `#delete` and `#unrelate` markers of `upsertGraph()`: each pet and tag of the edited owners is kept, renamed, left out, marked or moved to another owner, under random options for the rows that the graph leaves out (deleted, `noDelete` or `unrelate`). A marker on another owner's row does nothing, and a row marked `#delete` that another owner keeps throws before anything is written.

## 5.2.1 (2026-12-21)

### Bug fixes

- `asFindQuery().patch()` in a static `beforeDelete()` hook, the soft delete that the [hooks guide](/guide/hooks.md#static-query-hooks) shows, works for the deletes of relations and graphs: `$relatedQuery('reviews').delete()`, `relatedQuery('reviews').for(1).delete()` and the rows that `upsertGraph()` removes. It threw `related is not iterable`, and on many-to-many relations the update joined the join table twice. A delete with conditions resolves to the count that the patch returns, like `2`, instead of `[2]`. objection 3 has the same bugs.
- `asFindQuery()` in a hook of `$relatedQuery()` doesn't put the rows it finds into the relation property of the owner. After `movie.$relatedQuery('reviews').where('score', '<', 4).delete()` with a hook that read them, `movie.reviews` held the deleted reviews.

## 5.2.0 (2026-12-21)

### Behaviour changes

- A relation expression in object notation throws a `ValidationError` for a key that starts with `$` but isn't `$relation`, `$modify`, `$recursive` or `$allRecursive`, like `{ actors: { $modfy: 'orderByName' } }`, and for a value of the wrong type, like `{ director: 1 }` or `$recursive: 'yes'`. The message names the key and its path: `unknown key "$modfy" at "actors"`. A misspelled key was ignored, so the relation loaded without its modifier, and a wrong value threw a `TypeError` or did nothing.

### Bug fixes

- A relation whose value is `false` or `undefined` in object notation isn't loaded, so relations can be loaded on a condition: `withGraphFetched({ director: true, reviews: withReviews })`. It threw `TypeError: Cannot read properties of undefined (reading '$relation')`, although the types allowed `false`.

### Typings

- The functions of `$modify` in object notation get the query builder of their relation without a type annotation, also under an alias: in `withGraphFetched({ actors: { $modify: (query) => query.orderBy('name') } })`, `query` is a query builder of `Person`. Its parameter was implicitly `any`. A function written for another model is an error.
- The keys and values of object notation are checked like the relations: `$modfy`, `{ director: 1 }` and `$recursive: 'yes'` are compile errors that say what's wrong and where. A loaded relation whose value is a `boolean` is optional in the result type.
- The type errors of relation expressions show their message as `'~error'`: `Type 'string' is not assignable to type '{ '~error': "Unknown relation \"directr\""; }'`, instead of a parameter of the message's type. Expressions typed as `object` or `RelationExpression<M>` are still taken without checks.

### Docs

- Every example with a relation expression shows it as a string and in the [object notation](/api/types/#relationexpression-object-notation), in tabs, and examples with named modifiers also show them as functions in `$modify`, which the string can't take. The object notation is explained with a table of its keys (`$relation`, `$modify` with names, functions or both, `$recursive` as `true` or a depth, `$allRecursive`), and `*` and `$allRecursive` come with a warning: on relations that lead back to themselves, like people and their movies' people, they never end. The recipe test runs every tab.
- The Function tabs of the examples define their modifier functions as named constants above the query, like `const goodReviews = (query) => query.where('score', '>=', 7)`, and pass them by name: `{ reviews: { $modify: goodReviews } }`
- The [plugins](/guide/plugins.md) page says which community plugins work with this package, as tested on 5.1.0, and how to install them: the package under the name `objection`, and an `overrides` entry for their `objection@^3` peer dependency. objection-graphql doesn't work with objection.js 3 or later

## 5.1.0 (2026-12-21)

### Behaviour changes

- Updates and deletes with `limit()`, `offset()` or an `orderBy()` with a limit change the rows that a find with the same clauses returns, on every database. knex compiles the limit of writes only on MySQL and their offset nowhere, so `Movie.query().patch(...).orderBy('id').limit(2)` changed every matching row on Postgres and SQLite, an offset was left out everywhere, and `delete().limit(n)` threw on Postgres and SQLite. Such a write filters its rows by their ids in a subquery with its where clauses, joins, order, limit and offset now; MySQL keeps its own limit where knex compiles it correctly. Many-to-many patches pick their related rows with the order and the limit on every database too, which they did only on MySQL. The 5.0 errors for an offset on a delete and for an ordered limit on a MySQL delete are gone, as those deletes run now.
- `page()` and `range()` throw in an update or a delete, before the query runs: their count of the rows was a syntax error there, like `select count(*) from delete from ...`.

### Docs

- The [testing](/recipes/testing-sql.md#against-a-real-database) recipe covers tests against a real database, each one rolled back, and [custom validation](/recipes/custom-validation.md#zod) has a validator for Zod schemas.
- The default values recipe is a part of [timestamps and default values](/recipes/timestamps.md), which also covers computed defaults and defaults of the database. The old address forwards to it.

## 5.0.1 (2026-12-21)

### Bug fixes

- `bindKnex()` returned the bound class of another model when two classes had the same name and table, like a `Movie` defined in a test next to the app's `Movie`: the bound classes were cached by `` `${tableName}_${name}` `` (`uniqueTag()`). The second class then ran with the first one's hooks, validation, column name mappers and relations. They're cached by the class now, so overriding `uniqueTag()`, the workaround given in [Vincit/objection.js#1719](https://github.com/Vincit/objection.js/issues/1719) where this was reported, isn't needed anymore. A bound class shares the table metadata cache of its class, like its validator, so metadata that one of them fetches is found by the others.
- A subquery as the column of `where()`, like `Movie.query().where(Movie.relatedQuery('reviews').count(), '>=', 2)`, overflowed the stack: knex took it for a `where({ column: value })` object and recursed through its fields ([knex#3490](https://github.com/knex/knex/issues/3490)). `andWhere()`, `orWhere()`, `whereNot()`, `andWhereNot()` and `orWhereNot()` too. `having()` with a subquery column compiled without parentheses, which is invalid SQL. objection passes such a subquery, an objection or a knex query builder, to knex as a binding of `raw('?')` now, which compiles it in parentheses with its bindings.
- A relation expression that isn't a list can start and end with whitespace, like a template string that starts on the next line: `` withGraphFetched(`\n  actors.[agency, mentor]\n`) `` threw `Expected "[" or [ \t\r\n] but "a" found`, and `'actors '` threw too. A list like `' [actors]'` already worked.
- On Postgres and SQLite, the values of an update with joins can read the joined tables, like `Person.query().joinRelated('actedIn').where('actedIn.title', 'The Long Night').patch({ mentorId: ref('actedIn.directorId') })`. The joins of those updates are in a subquery that filters the rows by their ids, so the value named a table that wasn't in the update (`missing FROM-clause entry for table "actedIn"`). Each SQL value is now read from a query of the updated row with the joins; plain values are written as before. Like MySQL's `update ... join`, a row that the joins match several times gets the value of one of them.

### Typings

- The comments of methods like `forUpdate()`, `onConflict()`, `withRecursive()` and `upsertGraph()` say what they do and link to [their recipe](/recipes/), which editors show on hover. A test checks that the linked pages and headings exist.
- The type error for a relation name that can't be checked suggests `relatedQuery<Movie>(name)`, a model of the docs' example schema, instead of `relatedQuery<Pet>(name)`, and the examples in the typings' comments, which editors show on hover, use the movie schema too.

### Docs

- Every example of the guide, the API reference, the recipes, the README and the projects in `examples/` uses one schema: movies with their director, actors, producers, studio, reviews and poster, on the [example schema](/guide/example-schema.md) page. A test runs its migration and models on every database.
- The code of every recipe runs in the tests, on SQLite, MySQL, MariaDB and Postgres, on the example schema with seeded rows, so a recipe that stops working fails CI. Comments that the site doesn't show mark a block that must throw, runs on some databases only, or needs hidden setup, like the rows a block expects.
- Seven new recipes, run on SQLite, MySQL and Postgres: [the latest rows of each parent](/recipes/latest-rows-per-parent.md) with `limitPerParent()`, [syncing a relation](/recipes/syncing-a-relation.md) with `upsertGraph()` (and why a many-to-many list needs `unrelate: true`, or the people it leaves out are deleted), [caching the SQL of small queries](/recipes/sql-cache.md), [inserting large graphs](/recipes/large-graph-inserts.md) with `insertBatchSize`, [JSON columns that hold strings](/recipes/json-string-columns.md), [testing the SQL of a query](/recipes/testing-sql.md), and [tips that are easy to miss](/recipes/tips.md).
- Six more recipes: [upserts and bulk writes](/recipes/upserts-and-bulk-writes.md), [locking and concurrent updates](/recipes/locking-and-concurrent-updates.md) (version columns, `forUpdate()`, a job queue with `skipLocked()`, retrying after a deadlock), [filtering and sorting from a request](/recipes/filtering-and-sorting.md), [soft deletes](/recipes/soft-deletes.md), [reports and totals](/recipes/reports-and-totals.md), and [trees and hierarchies](/recipes/trees-and-hierarchies.md).
- The recipes are in groups in the sidebar, and the recipe book opens with [a page to find a recipe](/recipes/) by what you want to do. The API pages of methods like `forUpdate()` and `withRecursive()` link to their recipes.
- Strict graph writes: a misspelled option throws an `Error`, not a `ValidationError` of type `InvalidGraph` as the guide and the migration notes said. The graph errors are `ValidationError`s.
- SQLite takes at most 500 rows in an insert statement, since knex writes them as a `select` of each row joined with `union all`: an `insertBatchSize` over 500 fails with `too many terms in compound SELECT` there.
- A JSON column that allows strings is shown with `anyOf`: `type: ['object', 'string']` makes Ajv's strict mode warn.

## 5.0.0 (2026-12-21)

The first stable 5.0 release, the same code as 5.0.0-beta.3. This section gathers the entries of the four 5.0.0 betas below. See [Migration from 4.x to 5.0](/release-notes/migration.md#migration-from-4-x-to-5-0) for how to keep the 4.x behaviour where that's possible.

### Breaking changes

- `snakeCaseMappers()` keeps the JSON keys of field expressions as written: `preserveJsonKeys` defaults to `true`. `patch({ 'jsonData:someKey': 1 })` writes the key `someKey`, which `ref('jsonData:someKey')` reads, instead of `some_key`. `snakeCaseMappers({ preserveJsonKeys: false })` keeps the 4.x behaviour. The snakeCase test of a patch with a JSON reference, skipped since the fork started, runs again.
- The static `afterFind()` hook of a related model class decides what `withGraphJoined()` and `withGraphFetched()` put in the graph: `useAfterFindInGraphs` defaults to `true`. `static useAfterFindInGraphs = false` keeps the 4.x behaviour. Relations whose class has no `afterFind()` and whose query has no `runAfter()` keep the faster path of 4.x.
- MySQL: `delete().orderBy().limit()` throws instead of warning. knex leaves the order out of MySQL deletes, so the limit deleted any of the matching rows.
- `Model.traverseAsync()` resolves `undefined` and `$traverseAsync()` resolves the model, as the typings say. Both resolved an array of what the callbacks returned.
- `insertGraph()`, `upsertGraph()` and `$validate()` validate a model with the relations it has in the graph, like `insert()` does: `required` and rules like `minItems` on relation properties are checked, and `$beforeValidate()` sees them. Before, graph writes left the relations out.
- TypeScript: `toJSON()` and `$toJson()` return the new `ModelJson<M>` instead of `ModelObject<M>`: related models are plain objects in it too, recursively, and `this.toJSON().name` works inside a model's own methods ([Vincit #2380](https://github.com/Vincit/objection.js/issues/2380), [#1861](https://github.com/Vincit/objection.js/issues/1861)). Code that passes `toJSON()` where a `ModelObject<M>` with relations is expected needs `ModelJson<M>`.
- A relation expression that names a relation twice at the same level, like `[pets, pets.toys]`, throws a `ValidationError` instead of warning. Write `pets.toys` or `pets.[toys, owner]`. The skipped test of this error, from objection.js, runs again.
- Public but undocumented methods are removed: `QueryBuilder.toSql()`, `findLastOperation()` and `graphModifiersAtPath()`, the static `AllSelector`, `OnSelector` and `OrderBySelector` getters of `QueryBuilder`, `hasHook()` and `hasOnAdd()` of operations, and `Model.getDefaultGraphOptions()`, `getRelatedFindQueryMutates()` and `getRelatedInsertQueryMutates()`. The migration guide says what to use instead.
- `insertGraph()` throws a `ValidationError` of type `InvalidGraph` for new models below a related model, instead of dropping them with a warning. Models with ids there are left alone, as before. See [migration](/release-notes/migration.md#migration-from-4-x-to-5-0). Ported from [ditojs/objection](/fork/dito.md) ([dito #217](https://github.com/ditojs/objection/issues/217)).
- `findById()` and `findByIds()` keep their id condition in its own group, so `orWhere()` can't widen it: `findById(1).orWhere(b)` is `id = 1 and (b)`, where 4.x built `id = 1 or b`. See [migration](/release-notes/migration.md#migration-from-4-x-to-5-0). Ported from [ditojs/objection](/fork/dito.md) ([dito #271](https://github.com/ditojs/objection/issues/271)).
- `insertGraph()` and `upsertGraph()` are strict by default: they throw a `ValidationError` before anything is written, instead of skipping a model that no option writes (like a new model below `noInsert`), an option they don't take, or a relation path that names no relation. `strict: false` keeps the skipping of 4.x. See [migration](/release-notes/migration.md) and [Strict graph writes](/guide/query-examples.md#strict-graph-writes).
- A string in a JSON column, like `'123'`, is read as that string when the property's schema allows strings. On Postgres, on MySQL with mysql2 and on MariaDB with the mariadb driver, 4.x parsed it a second time, into `123`, and saving the model wrote the number back. Fixes the bug reported in [dito #205](https://github.com/ditojs/objection/issues/205). See the [migration guide](/release-notes/migration.md).
- `skipUndefined()` is removed, as its deprecation said. An `undefined` argument to a query builder method always throws, and the error no longer says to call `skipUndefined()`. See the [migration guide](/release-notes/migration.md).

### Features

- `ModifierNotFoundError` is exported, typed and documented, to check with `instanceof`. It's also `Model.ModifierNotFoundError`, as before.

### Performance

- Against 4.17.1, the queries that read rows, like `find()` and `withGraphFetched()`, count within 0.1% of the instructions, with the reading of JSON strings, and a validated insert in a transaction counts 4.6% fewer, as whether a class has a JSON attribute that allows strings is decided once for the process.

## 5.0.0-beta.3 (2026-12-20)

### Performance

- Queries that read rows, like `find()` and `withGraphFetched()`, ran up to 1.1% more instructions than in 4.17 since 5.0.0-beta.1, from the reading of JSON strings: V8 optimized the functions that read rows later, as they had grown. The new code is in functions of their own, and both count within 0.1% of 4.17. A validated insert in a transaction runs 4.6% fewer instructions than in 4.17, as whether a class has a JSON attribute that allows strings is decided once for the process.

## 5.0.0-beta.2 (2026-12-20)

### Breaking changes

- `insertGraph()` and `upsertGraph()` are strict by default: they throw a `ValidationError` before anything is written, instead of skipping a model that no option writes (like a new model below `noInsert`), an option they don't take, or a relation path that names no relation. `strict: false` keeps the skipping of 4.x. See [migration](/release-notes/migration.md) and [Strict graph writes](/guide/query-examples.md#strict-graph-writes).
- A string in a JSON column, like `'123'`, is read as that string when the property's schema allows strings. On Postgres, on MySQL with mysql2 and on MariaDB with the mariadb driver, 4.x parsed it a second time, into `123`, and saving the model wrote the number back. Fixes the bug reported in [dito #205](https://github.com/ditojs/objection/issues/205). See the [migration guide](/release-notes/migration.md).
- `skipUndefined()` is removed, as its deprecation said. An `undefined` argument to a query builder method always throws, and the error no longer says to call `skipUndefined()`. See the [migration guide](/release-notes/migration.md).

## 5.0.0-beta.1 (2026-12-19)

### Breaking changes

- `insertGraph()` throws a `ValidationError` of type `InvalidGraph` for new models below a related model, instead of dropping them with a warning. Models with ids there are left alone, as before. See [migration](/release-notes/migration.md#migration-from-4-x-to-5-0). Ported from [ditojs/objection](/fork/dito.md) ([dito #217](https://github.com/ditojs/objection/issues/217)).
- `findById()` and `findByIds()` keep their id condition in its own group, so `orWhere()` can't widen it: `findById(1).orWhere(b)` is `id = 1 and (b)`, where 4.x built `id = 1 or b`. See [migration](/release-notes/migration.md#migration-from-4-x-to-5-0). Ported from [ditojs/objection](/fork/dito.md) ([dito #271](https://github.com/ditojs/objection/issues/271)).

## 4.17.1 (2026-12-20)

### Performance

- `useSqlCache` is no longer alpha. The integration suite runs with it on, and on MySQL 8.4 and postgres 18 it saves 12% and 8% of a `findById()` with the round trip, and 10% and 6% of a `deleteById()`. See [the SQL cache](/fork/performance.md#the-sql-cache).

## 4.17.0 (2026-12-20)

### Features

- `'#delete': true` and `'#unrelate': true` on a model of an `upsertGraph()` delete or unrelate its row at its place, whatever the options say for the rest of the graph: `{ id: 1, pets: [{ id: 2, '#delete': true }] }` with `noDelete: true` deletes pet 2 and keeps the other pets. A marker only acts on a row that the relation holds, so it never deletes a row of another owner, and a retry does nothing. The marked models leave the returned graph. A marked root model, a model marked both ways, a marked model without an id, a row marked `#delete` that another place keeps, and markers in `insertGraph()` throw a `ValidationError` before anything is written. Feature 2 of the roadmap, with our own design. See [Deleting or unrelating one row](/guide/query-examples.md#deleting-or-unrelating-one-row).

## 4.16.2 (2026-12-20)

### Fixes

- `upsertGraph()` moves the rows that a `HasManyRelation` keeps below a row with the row in two more cases, where it left them with the replaced owner, which it then deleted, and with them through an `ON DELETE CASCADE` foreign key. With pets related to persons by `ownerId` and `siblings` the pets of the same owner: when another place of the row relates it to a new owner, like `[{ id: 10, owner: { id: 3 } }, { id: 10, siblings: [{ id: 10 }, { id: 11 }] }]` with `insertMissing` and person 3 new, and with `noUpdate`, like `{ id: 10, owner: { id: 2 }, siblings: [{ id: 10 }, { id: 11 }] }`, where the relate moves pet 10 and the kept pet 11 now moves with it. A key that `noUpdate` doesn't write, like a plain `ownerId: 2`, still moves neither.

## 4.16.1 (2026-12-20)

### Fixes

- `upsertGraph()` with `strict: true` no longer rejects the relation path `''`, which names the root models, like `insertMissing: ['']`: it threw `Model has no relation ""`.

## 4.16.0 (2026-12-19)

### Features

- The `on` option of `joinRelated()` and its variants adds conditions to the `ON` clause of a joined table, by the table's alias: `leftJoinRelated('pets', { on: { pets: (join) => join.on('pets.age', '>', 'persons.age') } })` keeps every person and joins only their older pets. A modifier can't compare the related table with its owner, since it filters it in a subquery of its own. The conditions go in parentheses after the keys of the relation, so an `orOn()` can't join the rows of other owners. A key that names no joined table throws. See [Conditions on the join](/api/query-builder/join-methods.md#conditions-on-the-join).

## 4.15.3 (2026-12-19)

### Performance

- `withGraphFetched()` no longer collects the related models of each relation into one more array after loading them. Nothing read it. Loading `[pets.toys, movies]` for 10,000 people allocated 3% less.

## 4.15.2 (2026-12-19)

### Performance

- The models that `withGraphFetched()` and `fetchGraph()` load through a `ManyToManyRelation` keep V8's fast properties. They were created with the join columns that the query selects for the owner keys, which were then deleted from them, and a `delete` turns an object into a slow dictionary for good. The models are now created without those columns, and the owner keys are read from the rows. After loading `[pets.toys, movies]` for 10,000 people, reading the columns of the 20,000 movies was about 4 times faster, and `toJSON()` of the whole result took 88 to 103 ms instead of 108 to 128 ms. A model class that overrides `$parseDatabaseJson()`, `$setDatabaseJson()` or `fromDatabaseJson()` is created as before.

## 4.15.1 (2026-12-19)

### Performance

- The rows of a query are copied to their models without an `Object.keys()` array for each row, using `for...in` on plain rows. Loading `[pets.toys, movies]` for 10,000 people allocated 377 MB for five loads instead of 430 MB, on a mocked database. Rows with another prototype, like the `mysql` driver's, and all rows while `Object.prototype` has an enumerable property, are copied as before, so inherited properties never become properties of the models.

## 4.15.0 (2026-12-19)

### Features

- `insertGraph()` and `upsertGraph()` take `strict: true`, which throws an `InvalidGraph` error instead of skipping what the graph doesn't write. With `upsertGraph({ id: 1, pets: [{ name: 'new' }] }, { strict: true, noInsert: true })`, the new pet was skipped without a word; now it throws "the model at pets.0 isn't written in strict mode: noInsert turns off its insert", before anything is written. An option the method doesn't take, like a misspelled `relat`, throws too, and so do relation paths like `noInsert: ['petz']` that name no relation, and the new models below a related model in `insertGraph()`, which it doesn't insert. Without `strict`, nothing changes.

## 4.14.7 (2026-12-19)

### Fixes

- `upsertGraph()` moves the rows that a `HasManyRelation` keeps below a row with the row, when the row's `BelongsToOneRelation` moves it to another owner and the `HasManyRelation` reads the key of the move. With `siblings` the pets of the same owner, `{ id: 10, owner: { id: 2 }, siblings: [{ id: 10 }, { id: 11 }] }` left pet 11 with person 1, and where the pets' `ownerId` has `ON DELETE CASCADE`, the delete of person 1, which the move replaces, removed pet 11. Pet 11 now moves to person 2 with pet 10, also to a person that the graph inserts, and when another place of pet 10 lists the siblings.

## 4.14.6 (2026-12-19)

### Fixes

- `upsertGraph()` gives the related rows of a row the key that another place of the row writes by relating it. With pets related to persons by `ownerId`, and `siblings` the pets of the same owner, `[{ id: 1, favoritePet: { id: 1, siblings: [{ id: 1 }, { id: 3 }] } }, { id: 2, pets: [{ id: 1 }] }]` moved pet 1 to person 2 but related pet 3 to person 1, the owner pet 1 had before the move. Pet 3 now gets person 2, in either order of the roots, also when the move is to a person that the graph inserts. The case comes from the tests of dito 90869e85.
- `upsertGraph()` inserts a row into the slot of a `HasOneRelation` after the current row moves to a new row, also when a `#ref` below the new row relates that new row to it. With person 1's pet moving to the new person `p`, `{ id: 1, onePet: { name: 'c', fans: [{ '#ref': 'p' }] } }` inserted pet `c` before the move, which failed on a unique foreign key: the relate of `p` read pet `c`'s id, so nothing waited. That relate is now written after pet `c`'s insert.
- `upsertGraph()` inserts a row whose `#ref{}` copies the key of a related row after the patch that gives the related row that key. With person 3 related to a new person and given the code `'x'`, a new person with `mentorCode: '#ref{moved.code}'` was inserted with `'x'` before person 3 had it, which failed on the foreign key: person 3's patch waits for the insert of its new parent.
- `upsertGraph()` writes the key of a related row before the write of the row that relates it by the key. With badges related to persons by `code`, `Badge.query().upsertGraph({ name: 'nb', person: { id: 3, code: 'x' } }, { relate: true })` inserted the badge with `personCode: 'x'` while person 3 still had its old code, which failed on the foreign key. Without a foreign key, the person's new code was never written at all: its patch looked the person up through the badge, by the new code, and found no row. The related row is now patched first, by its id, with the relation's modifier.

## 4.14.5 (2026-12-19)

### Fixes

- A `withGraphJoined()` in the query of a `ManyToManyRelation` that `withGraphFetched()` or `fetchGraph()` loads, like `withGraphFetched('movies').modifyGraph('movies', (b) => b.withGraphJoined('lead'))`, gives a related model to each of its owners. That query has a row for each owner of a related model, and the joined rows were grouped by the related model's id alone, so a movie of two people was only given to the first.

## 4.14.4 (2026-12-19)

### Fixes

- The errors of MySQL and MariaDB that db-errors doesn't know are wrapped. db-errors only knows the error codes of MySQL up to 5.6, and left the others as the driver's plain errors, so `err instanceof DBError` was false for them. They get the class of their SQLSTATE now, as db-errors gives the others: invalid JSON text on MySQL is a `DataError`, and a query timeout a `DBError`. A CHECK violation is a `CheckViolationError`, with the constraint's name, and on MariaDB its table, as on Postgres. MariaDB checks a JSON column with a constraint, so invalid JSON text is a `CheckViolationError` there. The errors that the `mariadb` driver raises itself, like a timeout of its pool, stay as they are.
- An ambiguous column name on MySQL and MariaDB, like `select('name')` with a join of two tables that have a `name`, is a `DBError`, not a `ConstraintViolationError`. Both databases report it with SQLSTATE 23000, the class of constraint violations, and db-errors wraps every error of that class as one. Code that answers a `ConstraintViolationError`, e.g. with HTTP 409, took a mistake in the query for a conflict in the data.

## 4.14.3 (2026-12-19)

### Fixes

- `upsertGraph()` with `relate` relates a model of a `BelongsToOneRelation` or a `ManyToManyRelation` whose key isn't the id by that key alone. With a relation from `pets.ownerCode` to `persons.code`, `{ id: 1, owner: { code: 'c1' } }` wrote the pet's `ownerCode`, and then threw `undefined was passed to findById` while patching the person by an id it didn't have, after the first write. The key now only finds the row: the other props of the model, like `{ code: 'c1', label: 'x' }`, are written to the row that has the key. A model given by its id alone, `{ owner: { id: 2 } }`, can't be related by a relation from `code`, and the error now says so, instead of asking for the `relate` option that was given. Fixes the bug reported in [dito #473](https://github.com/ditojs/objection/issues/473).

## 4.14.2 (2026-12-19)

### Fixes

- `upsertGraph()` inserts a row into the slot of a `HasOneRelation` after the current row of the slot moves below a related row. With person 2 moving to org 2, `[{ id: 1, people: [{ id: 1, onePet: { id: 3, name: 'c' } }] }, { id: 2, people: [{ id: 2, onePet: { id: 1 } }] }]` inserted pet 3 while pet 1 still held person 1's slot, which failed on a unique `ownerId`: the rows below a related row are written by a nested upsert, after the other writes. Pet 3 is now inserted after it. Fixes the bug reported in [dito #398](https://github.com/ditojs/objection/issues/398).

## 4.14.1 (2026-12-19)

### Performance

- `withGraphFetched()` and `fetchGraph()` match the related rows to their owners by number keys when the join column holds numbers, instead of a string made for every row. Loading `[pets.toys, movies]` for 10,000 people, 100,000 models in all, spent 26 to 29 ms per load matching rows instead of 65 to 80 ms, in a CPU profile on a mocked database. An id `1` still matches a foreign key `'1'`, and `'007'` still doesn't match `7`.
- The query of an eager load takes the values of a one-column key of its owners without an array for each owner. In the same profile, collecting them took 13 to 14 ms per load instead of 17 to 18 ms. The SQL and its bindings are unchanged.

## 4.14.0 (2026-12-19)

### Features

- `limitPerParent(n)` keeps the first `n` related rows of each owner, in the order of the query, in a query of a relation: a modifier of `withGraphFetched()`, `$relatedQuery()` or `relatedQuery().for()`. `limit(n)` limits the rows of all owners together. The database numbers the rows of each owner with `row_number()`, so the other rows aren't loaded: the 3 largest of 500 items for each of 100 owners took 52 ms instead of 95 ms on MySQL 8.4, and 49 ms instead of 149 ms on Postgres. See [limitPerParent()](/api/query-builder/find-methods.md#limitperparent).

## 4.13.1 (2026-12-19)

### Fixes

- `upsertGraph()` gives the related rows of every place of a row the same key. With `[{ id: 3, code: 'x' }, { id: 3, notes: [{ name: 'nn' }] }]`, the new note got the old code, or a foreign key error, since the second place leaves the code out and the first patched it later. The note now gets `'x'`, after the patch. A place that changes a key is patched before the writes of the other places that read it. When both places patch the row, the second writes the same code again. Ported from [ditojs/objection](/fork/dito.md).

## 4.13.0 (2026-12-19)

### Features

- `useSqlCache` (alpha) caches `patch()` and `update()` of plain values, like `Person.query().patch({ name }).findById(id)` and `person.$query().patch({ age })`, after the `$beforeUpdate()` hooks. A patch with `null`, `raw()` or a field expression is built as usual.

## 4.12.23 (2026-12-19)

### Fixes

- `upsertGraph()` with `unrelate` swaps the rows of two `HasOneRelation` slots whose keys the schema or the database requires. The rows left their slots by setting their keys to null, which failed the schema's `ownerId: { type: 'integer' }`, or a `NOT NULL` column. The key is now cleared without validation, as the row's relate gives it the new key right after, and not at all where the column doesn't allow null. Ported from [ditojs/objection](/fork/dito.md).
- `upsertGraph()` on MySQL and MariaDB, outside a transaction, writes the rows that move between `HasOneRelation` slots one at a time. Two of them, written at once on two connections, could deadlock on the locks of a unique key: 2 of 25 swaps did in the tests.

## 4.12.22 (2026-12-19)

### Fixes

- `upsertGraph()` inserts a row into the slot of a `HasOneRelation` after the current row of the slot moves to an owner that the graph inserts. With person 3 new, `[{ id: 1, onePet: { id: 3, name: 'c' } }, { id: 3, onePet: { id: 1 } }]` inserted pet 3 while pet 1 still held person 1's slot, which failed on a unique `ownerId`. Pet 3, and new rows that read its keys, are now inserted after the move. If a relate or patch reads them, the order stays as before. Ported from [ditojs/objection](/fork/dito.md).

## 4.12.21 (2026-12-19)

### Fixes

- `upsertGraph()` relates the rows of a model's `HasManyRelation` by the key that its `BelongsToOneRelation` relates, like the `siblings` of `{ id: 10, owner: { id: 2 }, siblings: [{ id: 11 }] }`, which follow pet 10 to person 2. They moved first with pet 10's old `ownerId`, as the owner relate writes the new one later, and were lost when that owner was deleted. Ported from [ditojs/objection](/fork/dito.md).

## 4.12.20 (2026-12-19)

### Fixes

- `insertGraph()` and `upsertGraph()` write the `#ref{}` that a new row gives for the key that its place sets, like `{ name: 'r', children: [{ name: 'c', parentId: '#ref{k.id}' }] }`. The relation wrote its key over the `#ref{}` first, and resolving the `#ref{}` then crashed with `TypeError: targetValue.replace is not a function`, as in objection 3.x (Vincit#1378). Ported from [ditojs/objection](/fork/dito.md).

## 4.12.19 (2026-12-19)

### Fixes

- `upsertGraph()` relates a row that another place of the graph inserts. With `{ id: 3, pets: [{ id: 20 }], likedPets: [{ id: 20, name: 'x' }] }`, `relate` and `insertMissing: ['likedPets']`, it threw a `NotFoundError` for pet 20 in `pets`; it now inserts pet 20 through `likedPets` and then relates it through `pets`. When several places insert the same row with `insertMissing`, the first inserts it and the others relate it, where it threw a `UniqueViolationError`. A nested `upsertGraph()` below a related model also keeps a row that any of the outer graph's places of it keeps, not only the last one. Ported from [ditojs/objection](/fork/dito.md).

## 4.12.18 (2026-12-19)

### Fixes

- `upsertGraph()` relates new rows by the stored key of a row that `noUpdate` doesn't write. With `{ id: 1, code: 'x', badges: [{ name: 'nb' }] }` and `noUpdate`, the new badge got `personCode: 'x'`, a code that no person has, or a foreign key error. It now gets person 1's stored code, which the returned graph shows too. Ported from [ditojs/objection](/fork/dito.md).

## 4.12.17 (2026-12-19)

### Fixes

- `upsertGraph()` keeps a row under the parent that it names, when that parent's relation leaves it out, like `{ id: 2, parent: { id: 1, children: [] } }`. Before, person 2 was unrelated, although the graph places it under person 1 through its own `parent`. Ported from [ditojs/objection](/fork/dito.md).

## 4.12.16 (2026-12-19)

### Fixes

- `upsertGraph()` with a row in several places, like the same root twice in an array, `[{ id: 1, pets: [{ id: 4 }] }, { id: 1, name: 'a' }]`, removes the rows that the relation of one place leaves out, whatever the order of the places. Before, it only did when the place with the relation came last, and otherwise kept the left-out pets, or the replaced `BelongsToOneRelation` row. Ported from [ditojs/objection](/fork/dito.md).

## 4.12.15 (2026-12-19)

### Fixes

- `upsertGraph()` no longer removes rows that the graph places, in the nested `upsertGraph()` calls that write the models below related models. These calls run after the rest of the graph and only saw their own models, so they deleted a new pet that another place had just inserted when a moved pet's `siblings` left it out, and deleted a pet that another place relates into a person's `likedPets` when the person's moved place left it out. A row that only the nested place leaves out is still removed. Rows that another place puts under an owner through the same key columns, like a person's `pets` and a pet's `siblings`, are no longer unrelated first. Ported from [ditojs/objection](/fork/dito.md).

## 4.12.14 (2026-12-19)

### Fixes

- `upsertGraph()` patches a key before the writes that read it through a `#ref` model of the row, like a new person whose `mentor` is `{ '#ref': 'p3' }`, or a `#ref{q.code}` where `q` is a `#ref` model of the patched row. Before, these writes ran first with the new key, and a foreign key failed. Ported from [ditojs/objection](/fork/dito.md) ([dito #491](https://github.com/ditojs/objection/issues/491)).

## 4.12.13 (2026-12-19)

### Fixes

- `upsertGraph()` patches a key that a `#ref{}` gives, like `{ id: 3, code: '#ref{p2.name}', badges: [{ name: 'nb' }] }`, before it inserts the rows that read the key, when the `#ref{}` reads a prop that the graph gives an existing model. Before, the patch waited for the inserts, which wrote the new key while the row still had the old one, so a foreign key failed. Ported from [ditojs/objection](/fork/dito.md) ([dito #491](https://github.com/ditojs/objection/issues/491)).

## 4.12.12 (2026-12-19)

### Fixes

- `upsertGraph()` moves the current row of a `HasOneRelation` out of its slot before it relates another row into the slot, when the graph relates the current row to another owner, existing or new. Before, both relates ran at the same time, or the new row came first, so a unique foreign key failed. Ported from [ditojs/objection](/fork/dito.md).

## 4.12.11 (2026-12-19)

### Fixes

- `upsertGraph()` with the `unrelate` option moves a row of a `HasManyRelation` to a new owner without unrelating it first, like it already did without the option. Before, it set the foreign key to `NULL` first, which failed when the column is `NOT NULL`. A graph that inserts a row with a unique key that the moved row still holds, like a second pet with the same name under the old owner, now fails with a `UniqueViolationError`, as it already did without the option. Rows of a `HasOneRelation` are still unrelated first, which frees their slot when the key is unique. Ported from [ditojs/objection](/fork/dito.md).

## 4.12.10 (2026-12-19)

### Fixes

- With `pickJsonSchemaProperties`, a patch of a field expression like `'meta:color'` is picked by its json column. Before, it was dropped, so the patch failed with knex's "Empty .update() call" error. Props that a model inherits, like `toString`, are no longer picked either. Ported from [ditojs/objection](/fork/dito.md) ([dito #204](https://github.com/ditojs/objection/issues/204)).
- `upsertGraph()` with a field expression like `'meta:color'` fetches the current rows with the `meta` column. Before, it selected a column named `meta:color`, which failed.

## 4.12.9 (2026-12-19)

### Fixes

- `insertGraph()` logs a warning, once, when it drops new models below a model that it relates, like a new pet below a person related with `relate: true`. `insertGraph()` never writes below related models: insert them with a separate query, or use `upsertGraph()`. 5.0 will throw instead. Ported from [ditojs/objection](/fork/dito.md) ([dito #217](https://github.com/ditojs/objection/issues/217)).

## 4.12.8 (2026-12-19)

### Fixes

- `upsertGraph()` sets the foreign key of a model that a `#ref` relates into a `HasManyRelation` or `HasOneRelation`. Before, the row was left without it, and the id of the owner could be cleared, so its join rows failed with a `NotNullViolationError`. Ported from [ditojs/objection](/fork/dito.md) ([dito #311](https://github.com/ditojs/objection/issues/311)).

## 4.12.7 (2026-12-19)

### Fixes

- `upsertGraph()` resolves a `#ref{}` to a prop of an existing model after the graph fills that prop in, like `#ref{a.bossId}` when the graph gives `a` a new boss. Before, it read the old value. A row that moves to another owner and has `#ref{}` values is no longer written with the `#ref{}` strings themselves. Ported from [ditojs/objection](/fork/dito.md) ([dito #356](https://github.com/ditojs/objection/issues/356)).

## 4.12.6 (2026-12-19)

### Fixes

- `upsertGraph()` tells apart string ids that contain dots. A root model with the id `'a.files.k_1'` was taken for file 1 of folder `'a'`, so `upsertGraph()` wrote the file's columns into the folder's row. `withGraphJoined()` already kept such ids apart. Ported from [ditojs/objection](/fork/dito.md).

## 4.12.5 (2026-12-19)

### Fixes

- Fetching a relation logs a warning, once, when owner models are missing its join property, as nothing is fetched for them. A relation mapping with a misspelled owner column, like `from: 'meal.MealTypeId'`, gave `null` or `[]` without a word. ([Vincit #2280](https://github.com/Vincit/objection.js/issues/2280))

## 4.12.4 (2026-12-19)

### Fixes

- `upsertGraph()` patches a key that the graph changes before the writes that read it. A person whose `code` changed was patched after the inserts of its badges with the new `code`, the join rows of its many-to-many relations and the `#ref{}` values that copy it, so their foreign keys failed. See [the order of the writes](/guide/query-examples.md#the-order-of-the-writes). Ported from [ditojs/objection](/fork/dito.md) ([dito #428](https://github.com/ditojs/objection/issues/428), [#491](https://github.com/ditojs/objection/issues/491)).

## 4.12.3 (2026-12-19)

### Fixes

- The error that `withGraphJoined()` throws for an alias over 63 characters says how to avoid it: pass `{ minimize: true }` as its options for short aliases. Postgres would cut such an alias, and MySQL rejects it. ([Vincit #2242](https://github.com/Vincit/objection.js/issues/2242))

## 4.12.2 (2026-12-19)

### Fixes

- `upsertGraph()` no longer throws a `NotFoundError` for the models below a model that the graph relates, like the reviews of a movie related to a person with `relate: ['movies']`. They're upserted against the current relations of the related model, and only those not related to it there still throw. Ported from [ditojs/objection](/fork/dito.md) ([dito #220](https://github.com/ditojs/objection/issues/220)).

## 4.12.1 (2026-12-19)

### Fixes

- `upsertGraph()` no longer patches a model, or calls its `$beforeUpdate()`, for props that it doesn't write to the database, like a prop that `$formatDatabaseJson()` or `pickJsonSchemaProperties` leaves out. The current rows are fetched without them, so they always counted as changed. Ids count as unchanged too, so a model that is only related, with no current row, isn't patched for its ids. Ported from [ditojs/objection](/fork/dito.md).

## 5.0.0-beta.0 (2026-12-19)

### Breaking changes

See [Migration from 4.x to 5.0](/release-notes/migration.md#migration-from-4-x-to-5-0).

- `snakeCaseMappers()` keeps the JSON keys of field expressions as written: `preserveJsonKeys` defaults to `true`. `patch({ 'jsonData:someKey': 1 })` writes the key `someKey`, which `ref('jsonData:someKey')` reads, instead of `some_key`. `snakeCaseMappers({ preserveJsonKeys: false })` keeps the 4.x behaviour. The snakeCase test of a patch with a JSON reference, skipped since the fork started, runs again.
- The static `afterFind()` hook of a related model class decides what `withGraphJoined()` and `withGraphFetched()` put in the graph: `useAfterFindInGraphs` defaults to `true`. `static useAfterFindInGraphs = false` keeps the 4.x behaviour. Relations whose class has no `afterFind()` and whose query has no `runAfter()` keep the faster path of 4.x.
- MySQL: `delete().orderBy().limit()` throws instead of warning. knex leaves the order out of MySQL deletes, so the limit deleted any of the matching rows.
- `Model.traverseAsync()` resolves `undefined` and `$traverseAsync()` resolves the model, as the typings say. Both resolved an array of what the callbacks returned.
- `insertGraph()`, `upsertGraph()` and `$validate()` validate a model with the relations it has in the graph, like `insert()` does: `required` and rules like `minItems` on relation properties are checked, and `$beforeValidate()` sees them. Before, graph writes left the relations out.
- TypeScript: `toJSON()` and `$toJson()` return the new `ModelJson<M>` instead of `ModelObject<M>`: related models are plain objects in it too, recursively, and `this.toJSON().name` works inside a model's own methods ([Vincit #2380](https://github.com/Vincit/objection.js/issues/2380), [#1861](https://github.com/Vincit/objection.js/issues/1861)). Code that passes `toJSON()` where a `ModelObject<M>` with relations is expected needs `ModelJson<M>`.
- A relation expression that names a relation twice at the same level, like `[pets, pets.toys]`, throws a `ValidationError` instead of warning. Write `pets.toys` or `pets.[toys, owner]`. The skipped test of this error, from objection.js, runs again.
- Public but undocumented methods are removed: `QueryBuilder.toSql()`, `findLastOperation()` and `graphModifiersAtPath()`, the static `AllSelector`, `OnSelector` and `OrderBySelector` getters of `QueryBuilder`, `hasHook()` and `hasOnAdd()` of operations, and `Model.getDefaultGraphOptions()`, `getRelatedFindQueryMutates()` and `getRelatedInsertQueryMutates()`. The migration guide says what to use instead.

### Features

- `ModifierNotFoundError` is exported, typed and documented, to check with `instanceof`. It's also `Model.ModifierNotFoundError`, as before.

## 4.12.0 (2026-12-19)

### Features

- `static useSqlCache = true` on a model class (alpha, off by default) caches the compiled SQL of its plain queries by their shape: `findById()`, `where()` of a column with a plain value, `select()` of columns, `orderBy()`, `limit()`, `offset()`, `first()` and `delete()`. A query of a known shape runs the cached SQL with its new values, through knex's runner as before, so transactions, `query` events and hooks work as usual. Values never go into a cache key, the first run of each shape checks that knex bound exactly the values the cache read, and each model class keeps at most 10,000 shapes. On MySQL, a `findById()` takes 1.2 µs more than knex instead of 4.1 µs. See [the SQL cache](/fork/performance.md#the-sql-cache).

## 4.11.6 (2026-12-19)

### Fixes

- Security: the caches of parsed relation expressions, of field expressions and of the `snakeCaseMappers()` and `knexSnakeCaseMappers()` conversions had no bound. Apps that pass a relation expression from a query string to `withGraphFetched()` or `allowGraph()`, or write models with keys from a request body (`'data:a'` is a field expression, and the mappers convert every key), kept every new string a client sent in memory, so a client could make the process run out of memory. Each cache now stops adding entries at 10,000 of them, or when their keys add up to 1,000,000 characters, and keeps what it has. Long expressions are still cached while they fit. Fixes the bug found by Swaraj Nandedkar in [ditojs/objection](/fork/dito.md) [#2817](https://github.com/Vincit/objection.js/pull/2817).

## 4.11.5 (2026-12-19)

### Fixes

- With knex's `better-sqlite3` client, a database error came through as the driver's own `SqliteError`, so `err instanceof UniqueViolationError` and the other checks of [error handling](/recipes/error-handling.md) were false. It's wrapped in the same classes as with the `sqlite3` client, with the same `table`, `columns` and `column`, and a duplicate primary key is a `UniqueViolationError`. Ported from [ditojs/objection](/fork/dito.md).

## 4.11.4 (2026-12-18)

### Fixes

- A `#ref` at the root of `insertGraph()` or `upsertGraph()`, like `[{ '#id': 'a' }, { '#ref': 'a' }]`, failed with "Cannot read properties of null". It throws a `ValidationError` of type `InvalidGraph` that names the reference, before any query runs. Ported from [ditojs/objection](/fork/dito.md).

## 4.11.3 (2026-12-18)

### Fixes

- TypeScript: `transaction(trxOrKnex, callback)` of a `ModelClass<M>`, like the one `query.modelClass()` returns, takes `undefined` as the transaction, as the static `Model.transaction()` already did. Ported from [ditojs/objection](/fork/dito.md).

## 4.11.2 (2026-12-18)

### Fixes

- Security: a `__proto__` key in the JSON given to a model, which `JSON.parse()` makes from a request body like `{"__proto__": {"isAdmin": true}}`, replaced the model's prototype in `fromJson()`, `$setJson()`, `$set()` and `fromDatabaseJson()`, also of related models in a graph. The model stopped being a model, and inherited the sender's values. It also let such a value satisfy a `required` property in validation when the JSON had a query property like `raw()`. The key is skipped now. `Object.prototype` itself wasn't changed. Fixes the bug found by Swaraj Nandedkar in [ditojs/objection](/fork/dito.md) [#592](https://github.com/ditojs/objection/pull/592).

## 4.11.1 (2026-12-18)

### Fixes

- The warning for a duplicate relation in a relation expression, like `[a, a.b]`, said it "will cause an error in objection 2.0". It now says it will throw in 5.0, where this fork plans the change (see the roadmap), and drops "You should".

### Tests and docs

- `returning()` on deletes and updates works on MariaDB with knex's `mariadb` client, and is now tested and documented: deletes return the deleted rows as models on MariaDB 10.5 and newer, and updates return the updated rows, with their new values, on MariaDB 13 and newer. knex builds the clause; where MariaDB has no `RETURNING` (older versions, MySQL, the `mysql2` client, updates and deletes with a join), knex leaves it out with a warning and the query returns the count. MariaDB 13.1 joins the tested versions, in `docker-compose.yml` and CI. See [`RETURNING` on MariaDB](/fork/mysql.md#returning-on-mariadb).

## 4.11.0 (2026-12-08)

### Features

- `insertGraph()` and `upsertGraph()` take an `insertBatchSize` option: how many rows of a table one insert statement writes. It was fixed at 100 on postgres, MySQL and MariaDB, and 1 on SQLite, which stay the defaults. With `{ insertBatchSize: 1000 }`, a graph of 10,000 rows of a table takes 10 inserts instead of 100, and on SQLite the option turns batching on. See [the batch size of graph inserts](/fork/mysql.md#the-batch-size-of-graph-inserts).

## 4.10.0 (2026-12-08)

### Features

- On MariaDB 10.5 and newer with knex's `mariadb` client, the inserts of several rows whose ids can't be computed from the insert id read them with `INSERT ... RETURNING`. So these get the ids of their rows now: a batch where only some rows have an id, which was rejected with `Set the id on all rows or none`; a batch with `onConflict().ignore()` or `.merge()`, which returned no ids; and composite ids on MyISAM and Aria tables that number the rows of each tenant, or whose missing part is a column with a default, which returned models without that part. `insertGraph()` and `upsertGraph()` insert the rows of a table with such composite ids together, instead of one query per row. Batches whose ids can be computed are unchanged, and so are MySQL, and MariaDB through `mysql2`, where knex builds no `returning` clause. See [MariaDB reads the ids it can't compute with `RETURNING`](/fork/mysql.md#mariadb-reads-the-ids-it-can-t-compute-with-returning).

## 4.9.9 (2026-12-05)

### Performance

- On MySQL and MariaDB, `insertGraph()` and `upsertGraph()` inserted the rows that have a composite id with a generated part, like `idColumn = ['tenant', 'id']` with an `AUTO_INCREMENT` `id`, one query per row. They insert the rows of a table together now, as for single id columns: a graph of 50 such rows takes 1 insert instead of 50. This applies when every row misses the same `AUTO_INCREMENT` id column and the table is InnoDB, since 4.9.8 computes the ids of such a batch. Other tables, like MyISAM ones that number the rows of each tenant separately, still get one insert per row. See [batch inserts](/fork/mysql.md#batch-inserts).

## 4.9.8 (2026-12-02)

### Bug fixes

- On MySQL and MariaDB, models with a composite id whose `AUTO_INCREMENT` part the database generated didn't get it back, like `[1, undefined]` for `idColumn = ['tenant', 'id']`, from `insert()` of one row or of several. So `insertGraph()` wrote their children with a NULL foreign key, and they didn't belong to their parents. The insert id is set on that column now, when it's the only id column the models don't have a value for and it's `AUTO_INCREMENT`. The ids of a multi-row insert are computed only on InnoDB tables, since MyISAM and Aria can number the rows of each tenant separately. Postgres and SQLite were correct. See [batch inserts](/fork/mysql.md#batch-inserts).

## 4.9.7 (2026-11-29)

### Security

- Releases are published to npm by GitHub Actions through trusted publishing, with a short-lived token that npm issues for each release run. No npm token is stored in GitHub anymore. See [RELEASING.md](https://github.com/abedmurrar/objection.js/blob/main/RELEASING.md).

## 4.9.6 (2026-11-29)

### Performance

- `deleteById()` checked its id in a `runBefore()` operation. That was the fifth class of operation in the query, which made V8's call sites for the operations megamorphic. It checks the id when it's called now, and throws the error when the query is executed or built, before any hook, like the errors of `for()`. `deleteById()` runs about 21% fewer instructions in the benchmarks (`bench/count.js`), 151.5k against 119.8k per query.

### Bug fixes

- Hooks assigned to the operation of a custom operation factory, like an `onBuild` that adds a `where` clause, were lost when the query was cloned to run, so the delete or update left out what they added. Clones keep them now.
- `deleteById(undefined)` with `toKnexQuery()` threw "undefined was passed to findById". It throws "undefined was passed to deleteById" now, as when the query is executed.

## 4.9.5 (2026-11-29)

### Bug fixes

- With the `mysql2` driver on a MariaDB server and no `version` in the knex config, objection generated MySQL's `CAST(? AS JSON)`, which MariaDB rejects with a syntax error, in patches of JSON fields like `patch({ 'data:a': 1 })`, the `whereJson*` methods, `castJson()` and `val()` of objects and arrays. objection learns from the server that it's MariaDB now, before the first query of the knex, without a query of its own: it uses the version that knex asks for when it opens its first connection. Only when the first query runs in a transaction, or with mysql2's own connection pool, is it a `select version()`, once. A `version` in the knex config is used as before. See [MariaDB](/fork/mysql.md#connecting). Tested with a new `mariadb10-mysql2` test session, which runs the integration tests with the `mysql2` driver on MariaDB 10.6 when `DATABASES` names it.

### Internal

- New random graph tests for `upsertGraph(..., { update: true })` with hooks that set columns and a json schema: the same nodes are written as with patches, the changed ones are validated as updates (required properties, schema defaults for the values the graph leaves out), and the unchanged ones get no update hook (`tests/integration/misc/graphFuzz.js`).
- New MySQL and MariaDB tests for inserts of a composite id whose `id` the database generates, in batches and in graph inserts, where those rows are inserted one at a time (`tests/integration/misc/mysqlPaths.js`). Three of them are skipped: on MySQL and MariaDB the inserted models don't get the generated id, so the children of a graph insert are written with a `NULL` foreign key. Postgres sets the ids.

## 4.9.4 (2026-11-29)

### Bug fixes

- On MySQL, a `patch()`, `update()` or `delete()` with a subquery that joins the written table with `joinRaw()`, like `.whereIn('id', Owner.query().joinRaw('join items as i2 on ...').select('i2.id'))`, failed with "You can't specify target table ... for update in FROM clause". The raw SQL's first word was read as the joined table, so the subquery wasn't wrapped like the ones of `join()` and `joinRelated()`. It is now. MariaDB wasn't affected.

### Internal

- New integration tests for the MySQL and MariaDB code paths that no test ran: the casts of `ref()` and `val()` to each MySQL type, `castJson()`, `castBool()` of JSON fields, `whereJsonHasAny()` and `whereJsonHasAll()` without keys, patches of array indexes into a NULL json column, a `merge()` that sets the id, batch insert ids returned as BigInts by the mariadb driver, and the wrapping of update and delete subqueries that join the written table through a subquery, a model class, `raw()` or nested `joinRelated()` (`tests/integration/misc/mysqlPaths.js`).

## 4.9.3 (2026-11-29)

### Performance

- Each operation worked out which hooks it has again for every clone, and a query is cloned when it runs. Clones keep it now, except the operations of custom operation factories, which can have hooks assigned to their instances. `deleteById()` runs 9.4% fewer instructions in CI's count of the benchmarks (`bench/count.js`).

### Bug fixes

- A many-to-many `patch()` or `update()` with join table extras wrote the wrong rows when its filters read a column that it changes. The related rows were updated first, so a filter on a related column, like `.patch({ name: 'B', role: 'lead' }).where('movies.name', 'A')`, no longer matched when the join rows were updated, and their extras weren't changed. Such patches select the ids of the matching related rows first now, update their join rows while the filters still match, and then update the related rows by their ids, in batches of up to 30000 values per statement (2000 on SQL Server). They run one more query, and the statements aren't atomic, so use a transaction if that matters. See [extra properties](/recipes/extra-properties.md#how-patches-with-extra-properties-run). Ported from [ditojs/objection](/fork/dito.md) [#161](https://github.com/ditojs/objection/issues/161), with larger batches than dito's 500 values.
- On MySQL, `limit()`, `offset()` and `orderBy()` of such patches limited the related rows of each statement. They pick the related rows now, also by columns of the join table, and only the join rows of those rows are updated. Ported from [ditojs/objection](/fork/dito.md).
- A many-to-many patch of only join table extras returned `0`, although it updated join rows. It returns the number of join rows it updated now.
- `asFindQuery()` in static hooks:
  - In the `after` hooks of a many-to-many patch with join table extras, it found the rows that match the filters after the patch, not the patched rows. It finds them by their ids now. Ported from [ditojs/objection](/fork/dito.md).
  - It returned the value the query was resolved with, like the result of `cancelQuery()` or the `0` of a patch of only join table extras, instead of fetching the rows. Ported from [ditojs/objection](/fork/dito.md).
  - For `patchAndFetchById()` and `updateAndFetchById()` of a many-to-many relation, it lost the filters that the patch moves into a subquery, and found the row by its id among all rows. Ported from [ditojs/objection](/fork/dito.md).

## 4.9.2 (2026-11-29)

### Bug fixes

- Query properties of model instances, like `raw()`, `val()` or a subquery given with `$setJson()` or `fromJson()`, were written again by every later write, and by `$clone()`, also after the property was given a value by an assignment, `$set()` or a fetch, which was lost. A key holds a value or a query property now: a value given for it, also by a hook or by a relation's foreign key, replaces the query property, and the query properties of earlier `$setJson()` calls are kept. The schema defaults aren't set on the model for keys given as query properties either. Ported from [ditojs/objection](/fork/dito.md).
- A `patch()` or `update()` that gives a json column together with a field expression into it, like `patch({ data: { a: 2 }, 'data:b': 1 })`, lost the field expression or applied it to the given value, depending on the order of the keys. It throws a `ValidationError` now. Ported from [ditojs/objection](/fork/dito.md).
- `patchAndFetchById()`, `updateAndFetchById()`, `patchAndFetch()` and `updateAndFetch()` with an empty patch returned `undefined`. They return the unchanged model now, if a row matches the query. Ported from [ditojs/objection](/fork/dito.md).
- `asFindQuery()` in static hooks, and the fetch of an empty patch, ran the `onBuild` hooks of the query's context a second time, so a join that a hook adds was there twice. Ported from [ditojs/objection](/fork/dito.md).
- A `patch()` or `update()` with a join that an `onBuild` hook of the context adds failed on SQLite and PostgreSQL since 4.8.2: the subquery that filters the rows of writes with joins by their ids had the join twice.
- `distinct()` without columns, like `Person.query().select('name').distinct()`, was dropped without an error, so the rows weren't distinct. It makes the selected rows distinct now, as in knex. Ported from [ditojs/objection](/fork/dito.md).
- `withGraphJoined()` and `withGraphFetched()` mixed up related models whose keys were different but looked the same as strings, and returned them under the wrong parents or merged them. Ported from [ditojs/objection](/fork/dito.md):
  - Binary ids, like `BINARY(16)` uuids on MySQL, were turned into strings of their bytes in `withGraphJoined()`, which merged different ids.
  - Dates were keyed by their strings, which are in seconds, so dates within one second were one key, and dates that a driver returns as numbers didn't match [#223](https://github.com/Vincit/objection.js/issues/223).
  - Composite keys with commas in strings, like `['a,b', 'c']` and `['a', 'b,c']`, were one key.

  Keys of plain numbers and strings are built as before.

## 4.9.1 (2026-11-29)

### Bug fixes

Graph writes that lost data, ported from [ditojs/objection](/fork/dito.md). See [The order of the writes](/guide/query-examples.md#the-order-of-the-writes):

- `upsertGraph()` deleted the current row of a `BelongsToOneRelation` that the graph replaces or removes before it patched the owner, which still referenced the row. With `ON DELETE CASCADE` that deleted the owner too, also when the owner's patch to `null` would have failed, and other foreign keys made the delete fail. The row is deleted after the owner points to the new row or to `null` now.
- `noInsert` and `noRelate` didn't keep the current `BelongsToOneRelation` row: the skipped replacement still re-pointed the owner or cleared its key, and the row was deleted. They keep it now.
- `upsertGraph()` deleted a row that the graph leaves out in one place, also when the same graph relates or patches it in another place, like a pet that moves to another person, or below a related model. And a row that moved out of a deleted branch was lost with `ON DELETE CASCADE`. Such rows are moved now, before the deletes.
- `upsertGraph()` relating or unrelating a row through a key in a json column, like `to: 'pets.data:ownerId'`, wrote the whole column, which lost its other values. It writes the key only now, when the graph gives the column nothing else.

## 4.9.0 (2026-11-29)

### What's new

- `snakeCaseMappers({ noDoubleUnderscores: true })` and `knexSnakeCaseMappers({ noDoubleUnderscores: true })` never put an underscore right after an existing one. With `underscoreBeforeDigits`, `address_line_2` became `address_line__2`, and `foo_Bar` became `foo__bar` in any case. Off by default, as turning it on renames those columns. See [Underscores before digits](/recipes/snake-case-to-camel-case-conversion.md#underscores-before-digits). Ported from [ditojs/objection](/fork/dito.md) [#2805](https://github.com/Vincit/objection.js/issues/2805).

### Bug fixes

- `RelationExpression.toString()` put the recursion marker before the modifiers and the alias, so `a(f1).^` came out as `a.^(f1)`, which drops the modifier when it's parsed again, and `a as b.^` as `a.^ as b`. They come before it now. Ported from [ditojs/objection](/fork/dito.md) [#2812](https://github.com/Vincit/objection.js/issues/2812).

## 4.8.3 (2026-11-28)

### Bug fixes

- `returning()` with knex's options, like `returning('*', { includeTriggerModifications: true })`, took the options for a column, and selected `"true" as "includeTriggerModifications"`. The options are passed to knex now [#2309](https://github.com/Vincit/objection.js/issues/2309).

### TypeScript

The types didn't allow code that works:

- `bigint` values in `where()`, `whereIn()` and the other where methods, as the `pg` and `mysql2` drivers return big numbers.
- `tableRef()`, `tableName()` and `emptyInstance()` of the query builder, which are now documented too. The typings drift check had them on its list of internal members, so it didn't notice that the types were missing.
- `with(alias, columns, query)`, `returning()` with a readonly array or knex's options, the object form of `join()`, like `join('pets', { 'pets.ownerId': 'persons.id' })`, and the `skipBinding` option of `limit()` and `offset()`.
- The `fetchStrategy` option of `upsertGraph()`, which is now documented too.
- `new QueryBuilder(modelClass)`.
- `static idColumn = null`, for a model without a primary key, and readonly arrays like `static idColumn = ['a', 'b'] as const` and `jsonAttributes`. Code that reads `Model.idColumn` gets `string | readonly string[] | null` now, so it may need a check for `null`.
- The static methods of an abstract base model class, like `this.query()` in its own static methods. See [Abstract base model classes](/fork/typescript.md#abstract-base-model-classes).

## 4.8.2 (2026-11-18)

### Bug fixes

- A `patch()` or `update()` with joins, like `patch({ age: 99 }).joinRelated('pets')`, changed rows that the joins don't match on SQLite and PostgreSQL, and every row of the table when the query had no where clause on a joined table: knex leaves the joins out of updates on every database but MySQL. A `delete()` with joins failed on SQLite with a syntax error. Such writes filter their rows by their ids in a subquery that has the joins and the where clauses now. A model without an `idColumn` throws instead. See [Updates and deletes with joins only change the rows the joins match](/fork/breaking-changes.md#updates-and-deletes-with-joins-only-change-the-rows-the-joins-match).
- MySQL: a `patch()` or `update()` with joins failed with "Column 'name' in field list is ambiguous" when a joined table has a column of the same name as one that the update sets, like `name` or `updatedAt`. The columns are qualified with the updated table now.
- MySQL: a `patch()` or `update()` whose value is a subquery of the updated table, like `patch({ age: Person.query().max('age') })`, failed with "You can't specify target table ... for update in FROM clause". It's wrapped now, like such subqueries in where clauses already were.
- An insert of a model with `idColumn = null` on MySQL, MariaDB or SQLite set the insert id that the database returns as a property named `"null"`. Models without an id column get no id now [#2305](https://github.com/Vincit/objection.js/issues/2305).
- `Model.ref()` in the `join` of a relation mapping, like `join: { from: Person.ref('id'), to: Pet.ref('ownerId') }`, threw "join.from must have format TableName.columnName", though the typings allow it. A ref without a table uses its model's table now. Ported from [ditojs/objection](/fork/dito.md) [#1873](https://github.com/Vincit/objection.js/issues/1873).
- `orderBy()` with an array of refs, like `orderBy([ref('name'), ref('age')])`, or with refs in `{ column }` objects, ordered by `undefined`: knex only reads plain column names and `{ column, order }` objects from the array. The refs are put in such objects now. Ported from [ditojs/objection](/fork/dito.md) [#2252](https://github.com/Vincit/objection.js/issues/2252).
- `select()` didn't apply to the fetch of `patchAndFetchById()`, `updateAndFetchById()` and the other `*AndFetch` methods, which returned every column. The fetch selects what the query selects now. The model still has the values of the patch too. See [`select()` applies to the fetch](/fork/breaking-changes.md#select-applies-to-the-fetch-of-patchandfetch-and-friends) [#1938](https://github.com/Vincit/objection.js/issues/1938).
- A property that the schema requires failed validation when it was given as a query property, like `insert({ name: raw('...') })` or `val()`: query properties are taken out of the data before it's validated. They count as present now. Ported from [ditojs/objection](/fork/dito.md) [#2199](https://github.com/Vincit/objection.js/issues/2199).
- Selections of `withGraphJoined()` modifiers that weren't recognized were missing from the result or broke the query:
  - An aggregate with an alias, like `count('* as n')`, counted as selecting all columns, so the main query selected columns that the joined subquery didn't have, and failed. Aggregates select their aliases from the joined subqueries now [#2219](https://github.com/Vincit/objection.js/issues/2219).
  - Raw SQL that ends with an alias, like `raw('RIGHT(token, 4) AS last4')`, and subqueries with `as()` were left out of the result. They're selected now, next to the other columns [#2365](https://github.com/Vincit/objection.js/issues/2365).

  The docs of `withGraphJoined()` list what a modifier can select, and that a `groupBy` needs to include the id. Ported from [ditojs/objection](/fork/dito.md).

## 4.8.1 (2026-11-18)

### Bug fixes

- An `onBuild()` hook that removed operations, like one calling `clearSelect()` or `clearWhere()`, made the query skip building the operation after them. When that was the operation of `findById()`, its `where` was lost, so `query().select('id').onBuild((qb) => qb.clearSelect()).findById(2).patch({ ... })` updated every row of the table, and a `delete()` deleted every row. The walk over the operations continues at the right one now. Ported from [ditojs/objection](/fork/dito.md), with a different implementation [#2269](https://github.com/Vincit/objection.js/issues/2269).

## 4.8.0 (2026-11-18)

### What's new

- `snakeCaseMappers({ preserveJsonKeys: true })` only converts the column part of a field expression used as a property name, and keeps its JSON path as written: `patch({ 'jsonData:someKey': 1 })` writes `someKey` into `json_data`, the key that `ref('json_data:someKey')` reads. Without the option the JSON keys are converted too, as before, so the patch wrote `some_key`. The default stays `false` in 4.x, since changing it moves where existing apps write, and will be `true` in 5.0. `knexSnakeCaseMappers()` takes its options as the new `KnexSnakeCaseMappersOptions` type, without this one. See [JSON keys in field expressions](/recipes/snake-case-to-camel-case-conversion.md#json-keys-in-field-expressions). Ported from [ditojs/objection](/fork/dito.md), which added it after [#2625](https://github.com/Vincit/objection.js/pull/2625) by @cesumilo [#1089](https://github.com/Vincit/objection.js/issues/1089).

### Bug fixes

- `insertGraph()` and `upsertGraph()` silently ignored `onConflict()`, `ignore()` and `merge()`: the graph's inserts are separate queries that they don't reach, so a duplicate failed with a unique violation. They throw a clear error now, before any query runs [#2156](https://github.com/Vincit/objection.js/issues/2156).
- `resultSize()` and the `total` of `page()` with `withGraphJoined()` counted the joined rows, one per related row, instead of the root models. They count the distinct root models now [#2329](https://github.com/Vincit/objection.js/issues/2329). The count query also leaves out the orders that a relation's `modify` adds, which made the database sort for nothing [#2747](https://github.com/Vincit/objection.js/issues/2747). Ported from [ditojs/objection](/fork/dito.md).
- `withGraphJoined()` followed by `withGraphFetched()` switched the whole query to fetching, so a `where()` on a joined relation failed with an unknown column. The opposite order joined every relation. A query that uses both methods now joins all its relations, whichever comes first [#2269](https://github.com/Vincit/objection.js/issues/2269). Mixing the two algorithms in one query, as ditojs/objection does, may come later.
- The `joinOperation` option of `withGraphJoined()` applied to every joined relation of the query, the one of the last call winning. So `withGraphJoined('pets', { joinOperation: 'innerJoin' }).withGraphJoined('movies')` left-joined the pets too, and returned people without pets. Each call's `joinOperation` applies to the relations of that call now. Ported from [ditojs/objection](/fork/dito.md) [#2125](https://github.com/Vincit/objection.js/issues/2125).
- A field expression couldn't refer to an empty JSON key: `data:[""]` and `data:['']` referred to a key named `""` or `''`, so reads returned `null` and a patch added that key instead of changing the empty one. They refer to the empty key now, on PostgreSQL, MySQL and MariaDB. Quotes that aren't followed by the closing bracket are still part of the key. Ported from [ditojs/objection](/fork/dito.md), which took it from [#2680](https://github.com/Vincit/objection.js/pull/2680) by @kapouer.


## 4.7.3 (2026-11-18)

### Bug fixes

Found by new tests of a custom query builder through every query that objection creates.

- Custom query builders:
  - A field that a subclass of `QueryBuilder` set, like the flag of a `withDeleted()` method, was lost when the query ran, since a query runs as a clone, and `clone()` only copied objection's own fields. The fields of a subclass are now copied to its clones too, as they are: a clone shares the objects and arrays of the original.
  - The alias of a static `relatedQuery()` used as a subquery is set when its find operation is added instead of when it's built. This entry first said that the subquery's `onBuild()` hooks saw the table name instead of the alias, which wasn't the case: the error came from a custom method called on the query before it was built. Such a call still sees the table name, since whether the query is a subquery, and gets the alias, depends on `for()`, which can still be called.
  - `upsertGraph()` threw "upsertGraph query should contain no other query builder calls" when an `onBuild()` hook, like one that leaves out soft-deleted rows, added a where clause to every query of a model. The calls are checked before the hooks run now.

## 4.7.2 (2026-11-18)

### Bug fixes

Found by new tests of combinations that no test covered: composite keys that share a column, a multi-tenant schema of every relation type, joins in relation writes, hooks, timestamps with microseconds, and the fork's newer features.

- `cursorPage()`:
  - A timestamp with microseconds, like the default precision of PostgreSQL timestamps or a MySQL `datetime(6)`, made the pages repeat without end. The drivers return timestamps as `Date`s, which have milliseconds, so the rows of the same millisecond compared greater than the cursor. The query now selects the sort columns once more as text, the cursor of a date keeps that text, and the next page compares with it at the column's precision. The text columns aren't part of the models.
  - A sort column of a joined table, like `joinRelated('owner').orderBy('owner.name')`, was read from the model's own property of that name, and the pages repeated without end. It throws now, before the query: the values of the sort columns are read from the models.
- `stream()` yielded nothing when a static `beforeFind()` hook cancelled the query with `cancelQuery(value)`. It yields the models of `value` with their `$afterFind()` hooks now, as awaiting the query gives them.
- Relation writes with `joinRelated()` lost the join. `joinRelated()` and its variants are operations named `joinRelation`, `leftJoinRelation`, and so on, which the selector of the joins didn't match. The errors were "no such column" or "missing FROM-clause entry":
  - a many-to-many `unrelate()` filtered by a `joinRelated()` table failed on every database;
  - a many-to-many `patch()` or `delete()` failed on SQLite and PostgreSQL;
  - a has-many `relate()` or `unrelate()` failed on SQLite and PostgreSQL.

  On the databases other than MySQL, whose updates can't have joins, a has-many `relate()` or `unrelate()` with joins now filters the rows by their ids in a subquery.
- MySQL:
  - A `patch()` or `delete()` with a subquery that joins the same table under an alias, like `join('persons as p')`, `join({ p: 'persons' })` or `joinRelated()`, failed with "You can't specify target table ... for update in FROM clause". These subqueries are wrapped now, like those that join the table by its name.
  - A many-to-many `unrelate()` or `patch()` of the join rows failed with "Operand should contain 4 column(s)" when both keys share a column, like a tenant id of both the owner and the related rows, and the filter read another table.
  - A graph insert where `$beforeInsert()` set the id of some of the rows threw "batch insert on MySQL can't return ids when only some rows have an id". The rows of a table are split into one insert with ids and one without, and the split now runs after the `$beforeInsert()` hooks. Each hook still runs once.
- SQLite: `whereInComposite()` with a subquery threw "sqlite doesn't support multi-column where in clauses", so `relatedQuery().for()` through a composite key that isn't the id failed. SQLite compares row values to a subquery since 3.15, and it's compiled like on the other databases now.
- Tracing: the fetch query of `insertAndFetch().withGraphFetched()`, and other child queries of a query with a graph, were reported with `eager: true`. Only the queries that load the relations are now.
- `unrelate()` of a has-many or belongs-to-one relation set every column of the key to null, also a column that is part of the id of the updated rows, like a `tenantId` that both the key and the id start with. That failed on a `NOT NULL` column, and in MySQL's non-strict mode changed the column to `0`, moving the row to another tenant. Only the columns of the key that aren't part of the id are set to null now. When the whole key is part of the id, `unrelate()` throws, since only deleting the rows can remove the relation.
- When the `$beforeInsert()` or `$afterFind()` hook of one model rejected and the hook of a later model threw, the query rejected with the second error, and the first was an unhandled rejection, which ends the process by default. It's handled now.

## 4.7.1 (2026-11-18)

### Bug fixes

Reported from an app that used the fork, where the id of an upsert was used for a related insert.

- MySQL: `insert().onConflict().merge()` gave the model the id of the existing row only when the merge changed the row. When it didn't, MySQL reports the id `0`, and the model got no id (objection 3.1.5 gave it the id `0`). So the same call returned an id or not depending on the values. The update now ends with `` `id` = LAST_INSERT_ID(`id`) ``, which doesn't change the row and makes MySQL report its id, so the model always gets the id of the inserted or the existing row. It's added for an insert of one model without an id into a table with an `AUTO_INCREMENT` id column. objection reads whether the column is `AUTO_INCREMENT` once per table, in the schema of `withSchema()` if the query has one: `LAST_INSERT_ID()` would overwrite other kinds of ids. Multi-row upserts and `ignore()` still give no id for the existing rows. Checked on MySQL 8.4 and MariaDB 10.6. See [The id of a MySQL upsert](/fork/knex.html#the-id-of-a-mysql-upsert).
- `$relatedQuery().insert()` and `relate()` on an owner model without the key of the relation threw `TypeError: Cannot read properties of null (reading '0')` for HasMany relations, and failed with a TypeError for ManyToMany relations after the related row was inserted. They now throw an error that names the relation and the missing property, like `Conversation.relationMappings.users: can't insert related rows: the owner model has no value for Conversation.id`, before any query runs. BelongsToOne inserts and relates, which patch the owner by its id, updated no rows for such an owner. They throw the same error now.

### Docs

- The comparison with other ORMs in [Performance](/fork/performance.html#compared-with-other-orms) is rerun on 4.7.0, with the same versions of the other contenders as the run of 4.2.5. The fork found a row by id 8% faster than in that run, deleted one 7% faster, and ran the nested insert 8% faster; it's still the fastest of the ORMs at finding rows and eager loading, and drizzle-orm, typeorm and sequelize still delete a row by id faster. The numbers for mysql2's own pool are updated too.

## 4.7.0 (2026-11-17)

### What's new

- Every query is published on the tracing channel `objection:query` of Node's built-in `diagnostics_channel`, so tracing and monitoring tools like OpenTelemetry can see each query with its model class, table, operation (`find`, `insert`, `patch`, ...), relation, whether it's eager loading, and its SQL. The SQL has placeholders: the values and the returned rows are never in the message. `stream()` and the count query of `page()` are published too. Without a subscriber a query only checks `hasSubscribers`; with one, a `findById()` on MySQL took 122 to 127 µs instead of 119 to 121 µs, for compiling the SQL of the message. The message has the type `QueryTraceContext`. See [Tracing](/recipes/tracing.html).

## 4.6.0 (2026-11-17)

### What's new

- `cursorPage(limit, after)` pages by the values of the sort columns instead of an offset: `const { results, next } = await Person.query().orderBy('lastName').cursorPage(20, after)`. It runs one query and no count, and a page deep in the result is as fast as the first one: on 100,000 rows with an index on the sort columns, the page at row 50,000 took 0.6 to 1 ms, where `page()` took 31 to 69 ms on MySQL 8.4, MariaDB 10.6 and 11.4. The order is the query's `orderBy()` columns followed by the id columns, so no row is skipped or repeated between pages, also with composite ids. The condition is written so that MySQL and MariaDB use an index range for it, where a row value comparison scanned the table. The cursor's values are always bound, and a cursor that `cursorPage()` didn't make for the query's sort columns is rejected with a `ValidationError` of the new type `InvalidCursor`, status code 400, before the query runs. See [Paging](/recipes/paging.html#cursor-pagination).

## 4.5.0 (2026-11-17)

### What's new

- `stream()` runs a query and yields the found models one at a time, as the database sends the rows: `for await (const person of Person.query().stream()) { ... }`. Memory stays flat however many rows the query finds: with 200,000 rows on MySQL 8.4 it used at most 10 MB of heap and 14 MB of RSS, where awaiting the query used 48 MB and 79 MB, and it took 1.5 times as long (226 ms against 146 ms, the median of 5 runs). The rows that have arrived are turned into models together; a model per row took 2.3 times as long as awaiting the query. The query runs through `execute()` and its hooks, so awaiting a query does the same work as before. Models get their `$afterFind()` hooks, and breaking out of the loop releases the connection. Queries that need the whole result throw: writes, `first()`, `page()`, `range()`, `runAfter()`, `withGraphFetched()`, `withGraphJoined()` and a static `afterFind()` hook. On PostgreSQL it needs the `pg-query-stream` package. See the [streaming recipe](/recipes/streaming.html).

### Internal

- `npm run test:typings` compares the public types in `typings/` with the implementation in `src/` (`tests/ts-drift/drift.ts`): every exported value, `Model` member and static, and `QueryBuilder` method that one of them has, the other must have too, and be a function in both where the typings say so. Members of the implementation that aren't public are listed there. It found the missing `modifierNotFound()` typing, fixed in 4.4.11. The typings stay hand-written: `src/` is typed loosely on purpose, and generating the public types from it would mean typing the whole implementation with the generics of the public API.

## 4.4.11 (2026-11-17)

### Fixes

- TypeScript: the static `modifierNotFound(builder, modifier)` hook of models is declared. It's documented and called for unknown modifiers, but overriding it with `static override` was an error, and `super.modifierNotFound()` didn't exist in the types. Found by comparing the typings with the implementation.

## 4.4.10 (2026-11-17)

### Fixes

- TypeScript: `interface Person extends RelationsOf<typeof Person> {}` works when a relation leads back to the model, like a `mom` relation to `Person` itself, or `Person.pets` to an `Animal` whose `owner` is a `Person`. It reported `Type of property 'mom' circularly references itself in mapped type`, or with `defineRelations()` `Type 'Person' recursively references itself as a base type`. The relation types checked that `modelClass` is a `Model` by comparing every member, which include the relations being inferred. They now check one member, and `defineRelations()` takes any class: the mappings are still checked against `RelationMappings` where they're assigned to `relationMappings`, so a class that isn't a model is still an error.

## 4.4.9 (2026-11-17)

### Internal

- `upsertGraph()` and `insertGraph()` run their steps as plain `await`s instead of a chain of curried `.then()` callbacks. The order is the same: fetch the current graph, check which rows exist, check for errors, prune, create every action, then delete, insert, patch and upsert recursively.

## 4.4.8 (2026-11-17)

### Fixes

- `$relatedQuery()` of a one-to-one relation threw "Cannot read properties of undefined (reading 'length')" when a context `runAfter()` returned `undefined`. It now returns what `runAfter()` returned. Inherited from objection.js.

### Internal

- `omitImplicitJoinProps()` of relation queries returns nothing; its return value was never used.

## 4.4.7 (2026-11-17)

### Fixes

- Postgres: in a transaction, eager loading and graph writes send their queries one at a time. They sent up to 4 at a time to the transaction's one connection, where node-postgres queues them: pg 8 prints "Calling client.query() when the client is already executing a query is deprecated", and pg 9 will reject them. This applies even when the model sets a higher `concurrency`, and to cockroachdb and redshift. With pg's pipeline mode (`connection: { ..., pipeline: true }`, pg 8.23 or later), the queries still run 4 at a time. The transaction graph operations measured take 5.7-6.0 ms instead of 4.8-5.4 ms, or 3.8-4.4 ms with pipeline mode, see [Graph operations in a Postgres transaction](/fork/performance.html#graph-operations-in-a-postgres-transaction). Inherited from objection.js.

## 4.4.6 (2026-11-12)

### Fixes

- `fn.now()` works on SQLite. It was always `CURRENT_TIMESTAMP(6)`, or `CURRENT_TIMESTAMP(precision)`, which SQLite rejects with a syntax error. On SQLite it's now `CURRENT_TIMESTAMP`, like knex's `knex.fn.now()`: SQLite has no precision, so the time is to the second. Inherited from objection.js.

### Docs

- The objection module API page has examples for `transaction()` and `transaction.start()`, `ref()` and `Model.ref()`, `val()`, `fn()`, `RelationExpression`, `has()` and `clear()`, `mixin()` and `compose()` with two real plugins, the `format()` and `parse()` of `snakeCaseMappers()`, `AjvValidator`, `ValidationError`, `NotFoundError` and the database errors, with a table of which error properties each database sets. Every example was run on SQLite, MySQL 8.4, MariaDB 11.4 and postgres.

## 4.4.5 (2026-11-11)

### Fixes

- With `skipUndefined()`, an undefined id made `deleteById()` delete every row of the table, and `patchAndFetchById()` and `updateAndFetchById()` update every row: the methods left out their only condition, the id. `findById()` returned an arbitrary row. An undefined id now throws "undefined was passed to ..." with or without `skipUndefined()`, as it already did without it. Inherited from objection.js (3.1.5 does the same).

## 4.4.4 (2026-11-11)

### Fixes

- A modifier or relation listed twice in a relation expression, like `withGraphFetched('pets(onlyDogs, onlyDogs)')` or `'[pets, pets]'`, is applied once. It was applied twice: the modifier's `where` clause was repeated, and the relation was loaded with two identical queries, unless the expression was merged with one of 10 or more modifiers or relations. In that case it was applied once: `union()`, which merges them, kept the duplicates of its first array only when both arrays were shorter than 10 items. It now always returns the unique values of both, like lodash's `union()`, and string expressions go through the same normalization as object ones. Inherited from objection.js.

### Docs

- The validation guide explains that `insertGraph()` and `upsertGraph()` validate each model without its relation properties, while `insert()` and `patch()` validate with them. This changes in 5.0.
- The custom query builder recipe uses a `static get QueryBuilder()` getter, and links to the TypeScript notes on builders in their own files, `WithGraphQueryBuilder` and `select()`.

## 4.4.3 (2026-11-11)

### Fixes

- On MySQL and MariaDB, an `upsertGraph()` without a transaction could deadlock with itself when it unrelated the many-to-many rows of several parents, for example a tag removed from two posts. It ran one unrelate per parent, 4 at a time, and each locked a range of the join table's key. On MariaDB 10.6, 109 of 300 such calls failed with `ER_LOCK_DEADLOCK`, with no other query running. The unrelates of a relation are now one query for all parents, which deletes the join rows by their (owner, related) pairs: 0 of 300, and faster, since it's one round trip (one tag unrelated from each of 20 owners, median of 30 calls in three runs: 31.7–35.2 → 5.8–5.9 ms on MySQL 8.4, 11.1–11.8 → 3.5–3.6 ms on MariaDB 10.6). An unrelate of one parent's rows keeps its query. Where one query wouldn't be the same as the queries it replaces (relations with a `modify` filter, join models with static `beforeDelete` or `afterDelete` hooks), the queries of a relation run one at a time instead, like its many-to-many deletes. Found by the new random graph tests.

## 4.4.2 (2026-11-11)

### Fixes

- In `upsertGraph()` with `relate: true`, a related model that has relations of its own is upserted with them by a separate `upsertGraph()` call, after the rest of the graph. A `#ref` or `#ref{}` from the graph of one such model to a model in another one's graph threw `could not resolve reference`, because the calls ran at the same time and couldn't see each other's models. The calls now run in the order of their references, and the reference gets the written model, with its id. Calls without references between them still run at the same time. A cycle of references throws `the object graph contains cyclic references` before anything is written.
- A `#ref` from the rest of the graph to a model inside such a graph threw `TypeError: Cannot read properties of null (reading 'obj')`, after the deletes, inserts and patches before it had run. It can't work, since the rest of the graph is written first, so it now throws a `ValidationError` that says so, before anything is written.
- The `could not resolve reference` error no longer mentions that limitation, which is gone.

## 4.4.1 (2026-11-11)

### Internal

- Removed the type stand-ins left from the move to TypeScript. The operations, the joins and the relation properties use the classes' own types (`GraphUpsert`, `RelationJoiner`, `RelationExpression`, `ReferenceBuilder`, `Model` and `QueryBuilder`) instead of `InstanceType<typeof X>` aliases and interfaces that copied parts of them, and the joins share the `Modifiers` type of the operations. Comments that described removed code are fixed. The compiled JavaScript is the same apart from comments.

## 4.4.0 (2026-11-11)

### What's new

- Node.js 22 is supported again. Nothing in the library needed Node.js 24: the whole test suite passes on Node.js 22, and only one test used `Promise.try()`, which Node.js 22 doesn't have. `engines` now says `>=22`, the tests run on 22, 24 and 26, and `@types/node` stays at 22 so the compiler rejects newer APIs. Node.js 22 is maintained until April 2027; see [Node.js 22 or newer is required](/fork/breaking-changes.md#node-js-22-or-newer-is-required).

## 4.3.1 (2026-11-10)

### Fixes

- In a custom query builder method, the methods of the query builder that `withGraphFetched<RM, E>()` and `withGraphJoined<RM, E>()` return couldn't be called: `this.withGraphFetched<MessageModel, 'user'>('user').modifyGraph<UserModel>('user', ...)` failed with TS2349 and TS7006. `WithGraphQueryBuilder` was a conditional type, which has no members while `this` is generic. It's now always a rebound query builder, with the conditions in its type arguments, like the builders that `first()` and `findById()` return there. The types of `withGraphFetched()` calls without type arguments are unchanged. Reported from chat-api.

## 4.3.0 (2026-11-10)

### What's new

- Custom query builder methods can load relations without casts. Inside a builder method `this` is generic, so the types can't know which model the builder belongs to, and `this.withGraphFetched('user')` didn't compile (TS2345, then TS2349 and TS7006 on a following `modifyGraph()`). `withGraphFetched()`, `withGraphJoined()` and `allowGraph()` now take the model as a type argument, like `modifyGraph<RM>()`: `this.withGraphFetched<MessageModel>('user')` returns the query builder as it was. Given the expression as a second type argument, `this.withGraphFetched<MessageModel, 'user'>('user')` checks the expression against the model and returns a `WithGraphQueryBuilder<this, 'user'>`, so a method can say which relations it loads, and `(await Message.query().withUser())[0].user` is typed. `WithGraphQueryBuilder` is now exported explicitly and documented. Calls without type arguments are checked as before, with the same error messages. Reported from chat-api.
- A `runAfter()` callback that returns its input, or a promise of it, keeps the type of the query builder, so a builder method typed `this` can return `this.runAfter(...)`. Callbacks that return something else change the result type as before.

### Docs

- The TypeScript guide shows builder methods that load relations, a `runAfter()` that keeps `this`, and `static get QueryBuilder()` for a builder in its own file: with `static QueryBuilder = MessageQueryBuilder`, the builder is `undefined` when its file, which imports the model, is loaded first. It also says that `select()` doesn't narrow the row type in builder methods.

## 4.2.13 (2026-11-10)

### Security

- Binding a model class to a knex instance, which `bindKnex()`, `bindTransaction()` and every transaction do, created the bound subclass with `new Function` and put the class's `name` into its code. A model class whose `name` came from data, for example one class per tenant named after it, could run code from that name, and a name that isn't an identifier, like `'Weird Model'`, threw a `SyntaxError`. The subclass is now named through a computed property, without any code built from the name. This came from objection.js.

### Performance

- Binding a model class to a knex instance takes 13.9% fewer instructions (mock benchmark of `bindKnex()` with a validated insert): it no longer compiles a new function for each bound class.

### Internal

- Removed duplicated code from the model and the utilities: `transaction.start()` is `knex.transaction()`, `transaction()` uses the `isModelClass()` of `resolveModel`, `bindKnex()` uses its cache directly, `jsonEquals()` lost a comparison parameter that was always strict equality, and the walk for schema defaults is one function. `objectUtils.flatten()` and `groupBy()` stay: on the small arrays objection passes, they are faster than `Array.prototype.flat()` (several times) and `Map.groupBy()`.

## 4.2.12 (2026-11-10)

### Internal

- Removed duplicated code from the relations, about 170 lines: the many-to-many update, delete and unrelate classes for SQLite, MySQL and the other databases are built in one place instead of eight one-line files, `skipRelationFilter` is read in one place instead of three, the check that inserts and relates have one owner is shared, and the relation mapping helpers and the default join options are defined once. Behaviour, SQL, error messages and the public API are the same.

## 4.2.11 (2026-11-10)

### Performance

- Inserts and updates no longer wait for promises when no hook returns one, as deletes since 4.2.7: their `onBefore2` and `onAfter2` were `async` functions, so every insert and update waited on promises that had nothing to do. The static hooks of finds, inserts, updates and deletes are called through one helper, which only returns a promise when the hook does. The instance hooks (`$beforeUpdate()`, `$afterInsert()`, ...) and the static hooks still run in the same order, async hooks are still waited for, and a throwing hook still rejects the query before it runs. Instruction counts of the mock benchmarks: an insert of 1 row −5% to −18%, `bindKnex()` with a validated insert −5.3%, `upsertGraph()` of 20 persons −1.8%, `findById()` on SQLite −2.5%. On MySQL, a single insert's time is mostly its commit, so the difference doesn't show there.

### Internal

- Removed duplicated code from the query builder, about 210 lines: one base class for the five operations that hold a callback (`runBefore()`, `runAfter()`, `onBuild()`, `onBuildKnex()`, `onError()`), one `fetchGraph()` for `insertGraphAndFetch()` and `upsertGraphAndFetch()`, one-line `*JoinRelated()` methods, one definition of the where selector, and fewer helper functions in the static hook arguments. Behaviour, SQL and the public API are the same.

## 4.2.10 (2026-11-09)

### Internal

- Removed code that couldn't run or that nothing read, about 170 lines: base query builder methods that `QueryBuilder` replaces, unused relation and graph helpers, the "not implemented" placeholders of the many-to-many operations, the `$$relationArray` of bound model classes, `utils/classUtils.ts` and `promiseUtils.try`. Binding a model class to a knex instance, which every transaction does, takes 6.5% fewer instructions. Behaviour, SQL and the public API are the same.

## 4.2.9 (2026-11-09)

### Performance

- `insertGraph()` and `upsertGraph()` are as fast as in 4.2.7 again. The fix for skipped `#ref{}` references in 4.2.8 searched every string of every graph with `matchAll()`, which copies the regex and creates an iterator for each string: in the mock benchmarks, `insertGraph()` of 50 persons with pets took 7% to 8% more instructions and 15% to 28% more time, and `upsertGraph()` 3% to 5% more instructions. The search uses `exec()` again, and resets the shared regex before and after it, also when a reference can't be resolved, so the 4.2.8 fix still holds.

## 4.2.8 (2026-11-09)

### Fixes

- After an `insertGraph()` or `upsertGraph()` failed on a `#ref{}` it couldn't resolve, the next graph could keep one of its `#ref{}` references as literal text instead of replacing it. The references are searched with the shared global regex `Model.propRefRegex`, and the failed search left it in the middle of a string, so the next search started there. Each string is now searched with `matchAll()`, which uses a copy of the regex.
- A `DelegateOperation` subclass that defines its own `toFindOperation()` reported having none when its delegate had none, because `hasToFindOperation()` compared the wrong method. No operation of objection's own was affected.

## 4.2.7 (2026-11-09)

### Performance

- Deletes no longer wait for promises when the model has no static `beforeDelete()` or `afterDelete()` hook: these two hooks of every delete were `async` functions, so each delete waited on two promises that had nothing to do. A query with only one where operation, like `deleteById()` or `findById()`, also no longer looks for where clauses to group, since it takes two to have two scopes. Instruction counts of the mock benchmarks: `deleteById()` −16.2%, a delete with a where −12.0%; no other scenario changed by more than run-to-run variation. On a real MySQL 8.4, `deleteById()` of a missing row took 206.0 µs instead of 216.4 µs (median of 5 alternating rounds). The SQL is the same, and hooks that exist still run, with their errors rejecting the query as before.

## 4.2.6 (2026-11-09)

### Performance

- A query no longer walks its operations to find the table it reads from, whether it has a select, and whether its where clauses need to be grouped: the summary of its operations from 4.2.5 holds these too. The kinds of an operation that come from its name are looked up once per name. `execute()` runs the phases of a query one after another instead of chaining them with about 12 functions per query. Instruction counts of the mock benchmarks against 4.2.5: an insert of 1 row −9.8%, a delete with a where −7.7%, building a query with where, orderBy and limit −5.8%, `upsertGraph()` of 20 persons with pets −4.0%, a find −2.6%. On a real MySQL 8.4, finds and deletes took 2% to 4% less time, about as much as the times vary between runs. The SQL is the same.

## 4.2.5 (2026-11-09)

### Performance

- A query walks its operations far less often. A plain find walked them 17 times while it was built and executed: once per hook phase (`onBefore1` ... `onAfter3`, `onBuild`), and once each for `isFind()`, the find operation, the eager operation, the query executor and `isInsert()`, and most of these walks found nothing. The query now keeps a summary of its operations, made by one walk and stamped with a version that changes with the operations: the hooks they have, and whether one is a write, insert, find or eager operation. An operation that is added is taken into a current summary. The hooks of an operation are found once, by comparing them with the base class, and its kind once for it and its clones. `clone()`, which every execution does, no longer creates a context, internal options and arrays that it then replaces. Instruction counts of the mock benchmarks: `findById()` −18.7%, a delete with a where −14.6%, a find −8.0%, building a query with where, orderBy and limit −9.6%, `upsertGraph()` of 20 persons with pets −6.6%. The SQL is the same.

## 4.2.4 (2026-11-09)

### Performance

- The rows of a query are written to their models directly when the model class keeps the default `fromDatabaseJson()`, `$setDatabaseJson()` and `$parseDatabaseJson()`, and its `columnNameMappers` are `snakeCaseMappers()` or none. Each row used to go through those three methods, and with `snakeCaseMappers()` it was copied into a mapped object first and then onto the model. `withGraphJoined()` built an object for each model of each row and then copied it the same way; it now writes the columns of each table to its model directly, with the properties worked out once per query. The keys, the JSON parsing and the resulting models are the same. Classes that override one of the methods, or have other column name mappers, keep the old path. The `$afterFind()` hooks are now checked with one property read per model, and no array is allocated when no model has one. Instruction counts of the mock benchmarks: `withGraphJoined()` −22.5%, `withGraphFetched()` −13.8%, 1000 rows with `snakeCaseMappers()` −22.2%, 1000 rows with two JSON attributes −1.5%.

## 4.2.3 (2026-11-09)

### Performance

- `upsertGraph()` unrelates many-to-many rows in one statement that deletes their join rows by the ids of both sides, `delete from owner_item where ownerId in (?) and itemId in (?, ?)`. MySQL and MariaDB first fetched the ids of the join rows in a separate query, and the other databases filtered the join rows with a subquery of the related table. `upsertGraph()` has just fetched these rows through the relation, as it has the rows it deletes since 4.2.2. Measured on MySQL 8.4, an `upsertGraph()` that unrelates one item takes 4.6 ms instead of 5.1 ms (median). Relations with their own `modify` or `filter`, or that don't join the id columns of the related table, keep the subquery. On MySQL, a single statement with the subquery wasn't an option: it locks the related rows, and in the stress test of 4.2.2 with a cascading foreign key, 30 of 1,200 concurrent `upsertGraph()` calls deadlocked with it, and none with the ids.

## 4.2.2 (2026-11-09)

### Bug fixes

- MySQL and MariaDB: `upsertGraph()` deleted the many-to-many rows that were missing from the graph with a subquery that joins the join table, `delete from items where id in (select items.id from items inner join owner_items ...)`. The subquery locks the join rows it reads, and the delete deadlocked with concurrent writes of the join table, also between separate `upsertGraph()` calls that ran one query at a time. The rows are now deleted by their ids only, as the patches are since 4.1.4: `upsertGraph()` has just fetched them through the relation. In a stress test of 20 concurrent `upsertGraph()` calls without a transaction, repeated 20 times on MySQL 8.4, MariaDB 10.6 and 11.4, with and without foreign keys, 62 of 9,600 calls deadlocked before and none after. `delete()` through a relation outside `upsertGraph()` keeps its relation filter.

### Performance

- MySQL and MariaDB: graph writes like `insertGraph()` and `upsertGraph()` run up to 4 queries at a time again, as on the other databases. From 4.0.0 to 4.2.1 they ran one at a time, because of the deadlocks fixed above and in 4.1.4. Measured on MySQL 8.4, an `upsertGraph()` of a person, 2 pets and 4 toys takes 14.0 ms instead of 28.2 ms without a transaction, and 6.6 ms instead of 7.5 ms in one, where the queries share one connection. Set `static concurrency = 1` on the model to keep the old behaviour. The idea of patching many-to-many rows by their ids comes from Jürg Lehni's [ditojs/objection](https://github.com/ditojs/objection) (0d4d4c71, #135).

## 4.2.1 (2026-11-03)

### Bug fixes

- SQLite: the ids that a multi-row `insert()` returns were merged into the models by position, but SQLite doesn't guarantee the order of the rows that `returning` returns, and ids that the models already had were overwritten. The rows of models with an id are now matched by that id, and the rows the database gave an id, ordered by it, are merged into the other models in their order: SQLite inserts the rows in the order of the input and gives them increasing ids. An insert of models that all have an id doesn't ask for ids.

## 4.2.0 (2026-11-03)

### What's new

- `static useAfterFindInGraphs`: with it, eager loading respects the static `afterFind()` hook of a related model class. `withGraphJoined()` calls the hook for the joined relations of the class, which it didn't at all, and the related models that the hook returns, e.g. filtered ones, are what `withGraphJoined()` and `withGraphFetched()` put in the graph. Before, `withGraphFetched()` assigned the related models before the hook ran, so an `afterFind()` that filters out models the user may not see didn't filter them in eager loading. Off by default; it will be on in 5.0. See [afterFind() with eager loading](/api/model/static-methods.html#with-eager-loading). The bug and the design are from Jürg Lehni's [ditojs/objection](https://github.com/ditojs/objection) (#1963).

## 4.1.4 (2026-11-03)

### Bug fixes

- Many-to-many `unrelate()` and patches with join table extras modified every join row between the owner and the matching related rows. Filters on join table columns, like `unrelate().where('persons_movies.role', 'extra')`, were ignored, so join rows they didn't match were deleted or patched too (#1853, #2127). The join rows are now filtered by a correlated subquery, so only the join rows that match are modified, also on MySQL and MariaDB.
  - On MySQL, filters that read the join table themselves (joins, `joinRelated()`, subqueries, raw SQL) can't be used in that subquery. The ids of the matching join rows are then fetched in a separate query first.
  - The same happens when a trigger on the join table changes a table that the subquery reads, which MySQL rejects (#2406). The statement is run again with the ids, and the join table is remembered for the next statements.
- `upsertGraph()` patches many-to-many rows by their ids, without a subquery that joins the join table (#135).
- `asFindQuery()` of a many-to-many patch or delete keeps its filters (#2266).
- A query resolved with `resolve()` in a hook doesn't patch join rows, update the instance of `$query().patch()`, or clear the owner keys of a BelongsToOne `delete()` (#2184). `resolve(0)` and `resolve(false)` count as resolved.
- `whereInComposite()` with an empty list of composite values built invalid SQL, `(a, b) in (())` (#1914).

The bugs were found by Jürg Lehni in [ditojs/objection](https://github.com/ditojs/objection), whose tests are ported. The correlated subquery follows his design; the MySQL code is this fork's own: dito fetches the ids first on every MySQL statement, which takes an extra query and modifies join rows that differ only in their other columns. The MySQL trigger case was first handled in ditojs/objection by Marcin L. See [Ported from ditojs/objection](/fork/dito.md).

## 4.1.3 (2026-11-03)

### Performance

- Queries create far fewer promises. The hooks of a query run one after another, and only wait when a hook returns a promise, instead of about 40 promises per query. A `findById()` runs 27% fewer CPU instructions in objection, a `delete()` 14%, a single-row `insert()` or find 11%. The hooks run in the same order and see the same results.

## 4.1.2 (2026-11-03)

### Performance

- MySQL: `insertGraph()` and `upsertGraph()` insert the new rows of each table in one query, as on PostgreSQL, instead of one query per row. A person with 2 pets with 2 toys each takes 3 inserts instead of 7, and the graph insert benchmark on MySQL 8.4 went from 29% slower than objection 3.1.5 to 16% faster. Rows with an id and rows without one are inserted separately, because the ids of a multi-row insert can only be computed when none of the rows has one.

## 4.1.1 (2026-11-03)

### Bug fixes

Ported from [ditojs/objection](https://github.com/ditojs/objection): fixes by Jürg Lehni, and the `$defs` support by Jérémy Lal. [Ported from ditojs/objection](/fork/dito.md) links the original commits.

- MySQL:
  - `patch()` and `delete()` with a subquery of the same table inside a where group (`where(qb => qb.whereIn('id', subquery))`) or a join clause failed with `ER_UPDATE_TABLE_USED`.
  - `delete().orderBy().limit()` warns: knex leaves the order out of MySQL deletes and keeps the limit, so the query deletes any of the matching rows. It will throw in 5.0. See [Deletes with a limit](/fork/knex.md#deletes-with-a-limit).
  - `insert().onConflict().ignore()` gave ignored models the id `0`. They now keep no id. This also applied to `merge()` when it didn't change the existing row, until 4.7.1.
- `insert().onConflict().ignore()` on PostgreSQL and SQLite merged the returned rows into the models by position, so models got the values of other rows when some were ignored. The rows are matched by the conflict columns now. `insertAndFetch()` only fetches the models that have an id.
- Graph inserts and upserts:
  - With `relate`, HasMany and HasOne children whose composite id contains the foreign key were treated as relates and dropped.
  - `upsertGraph()` with cyclic references rejected, but its deletes still ran afterwards, outside the transaction.
  - When a graph write failed, the query rejected before its other running queries finished, so in a transaction they could commit rows after the rollback.
  - The models that `upsertGraph()` returns kept leaving out their unchanged props, so a later `$query().patch()` on them skipped those props.
  - `upsertGraph()` with `relate` and `noUpdate` didn't write the foreign keys of related HasMany and HasOne models.
  - `noInsert` still inserted the models below the skipped ones, as orphans. Models that a `#ref` from outside points to are still inserted.
  - `upsertGraph()` with `noUpdate`, `noDelete`, `noUnrelate` and `insertMissing` ran as an insert and failed with a `UniqueViolationError` on the existing rows.
  - BelongsToOne `$relatedQuery().insertGraph()` inserted the model but didn't relate it to the owner.
- Relations:
  - `through.modify` of many-to-many relations was lost on `bindKnex()` classes, so `unrelate()` deleted join rows that the filter protects.
  - BelongsToOne `unrelate()` ignored the relation's `modify` when the query had no where clause, and cleared the keys of owner models it didn't unrelate. It now unrelates only the owners whose related row matches, like the other relations.
- Executing a `patchAndFetch()` or `updateAndFetch()` query a second time, e.g. by awaiting it twice, wrote the row that the first run fetched back over later changes. It now throws; create a new query for each run.
- A `patch()` or `merge()` with a field expression like `'meta:color'` wrote nothing when the query was built before it ran, e.g. by `toKnexQuery()` or `clone()`.
- A `raw()` set on a JSON attribute in `$beforeInsert()` or `$beforeUpdate()` was stored as the serialized raw builder instead of its value.
- `withGraphJoined()` with a model that has no primary key merged rows or gave children the wrong owner. It throws now, pointing to `withGraphFetched()`.
- Patch validation: boolean subschemas, `not` (which rejected every patch), `required` in nullable or untyped objects, anyOf/oneOf options with only `required`, and `$defs`. The `JSONSchema` type has `$defs`, and `definitions` is deprecated.

Also fixed:

- MariaDB: same-table subqueries of updates and deletes were wrapped like on MySQL, which MariaDB doesn't need. The wrap broke correlated subqueries, e.g. a filtered BelongsToOne `unrelate()` of a self-referencing relation failed with `Unknown column`.

## 4.1.0 (2026-11-03)

### Bug fixes

- Types:
  - `modify()` on an `AnyQueryBuilder<M>`, as in modifiers that call other modifiers, returned a union of two query builders whose methods couldn't be called. It returns the query builder.
  - `$setRelated()` and `$appendRelated()` check the relation name and the related models, like `relatedQuery()`. A misspelled name, or models of another model class, is a compile error. Names the types can't check take the related model type explicitly: `$setRelated<Pet>(name, pets)`. Unknown names already threw at runtime.

## 4.0.5 (2026-11-03)

### Bug fixes

- Types:
  - `Model.knex(knex)` returns nothing and `query.knex(knex)` returns the query builder. Both were typed as returning `Knex`.
  - `Model.ValidationError` and `Model.NotFoundError` are declared.
  - `QueryBuilderOperation`, `QueryBuilderBase`, `Relation` and `RelationExpression` can be imported in TypeScript, and `clear()` takes an operation class like `clear(QueryBuilderOperation)`.
- The check for an offset on delete queries, added in 4.0.4, no longer has a measurable cost.
- Docs:
  - The raw value examples of `insert()`, `patch()` and `update()` used `'Jenni' || 'fer'`, which means `or` on MySQL. They now use `upper(?)`.
  - `outerJoin()` and `outerJoinRelated()` build a bare `outer join`, which postgres, MySQL and SQLite reject. Their docs say so, and that MySQL has no full outer joins.

## 4.0.4 (2026-11-03)

### Bug fixes

- An offset on a delete query throws `offset() can't be used with a delete query`. Deletes have no offset, and knex left it out: `delete().page(2, 10)` deleted the first 10 rows on MySQL, and `delete().offset(10)` deleted every matching row on every database. `page(0, n)` and `offset(0)` still work. See [Deletes with a limit](/fork/knex.md#deletes-with-a-limit).
- Types:
  - `$transaction()` returns the result of its callback, like `Model.transaction()`. It was typed as returning `Knex`.
  - `knexIdentifierMapping` is declared, so it can be imported in TypeScript.
  - `Model.concurrency`, `Model.cloneObjectAttributes` and `QueryBuilder.parseRelationExpression()` are declared.

## 4.0.3 (2026-11-02)

### What's new

- The documentation site has a sitemap, canonical URLs, a description and Open Graph and Twitter tags on every page, structured data on the home page, a social card image, a favicon and the date each page last changed. The pages are served without `.html`.
- The site and the guide link to this package's repository, examples and issues instead of objection.js's. The links to the v1 and v2 documentation of objection.js are gone.
- The npm package has a homepage (the documentation site), a longer description and more keywords.

## 4.0.2 (2026-11-02)

### What's new

- Every link in the README goes to the documentation site, including the badges. The README no longer links to files on GitHub.

## 4.0.1 (2026-11-02)

### What's new

- The README links to the documentation site of this package instead of to files in the repository, and no longer links to the objection.js repository. It still credits objection.js and its authors.

## 4.0.0 (2026-11-02)

### What's new

- `4.0.0` is the first stable release of the fork. It's published under npm's `latest` dist-tag, so `npm install @abedmurrar/objection` installs it; `@next` is no longer needed. See [Breaking changes](/fork/breaking-changes) for what changed since objection.js 3.1.5.
- The deprecation warning of `skipUndefined()` says it will be removed in a future major version, instead of in 4.0.

## 4.0.0-beta.11 (2026-11-02)

### What's new

- The performance page shows that the TypeScript build is as fast as the JavaScript one, and the contributing guide explains the rules that keep it that way.

## 4.0.0-beta.10 (2026-11-02)

### Breaking changes

- `Model`, `QueryBuilder`, `Validator` and `AjvValidator` are exported as the classes themselves instead of ES5 constructor functions that inherited from them. ES5-style subclasses that call `Model.call(this)` or `QueryBuilder.call(this)` throw, as does code compiled to that form by TypeScript with `target: "es5"` or by Babel 6. A `static init()` override of a `QueryBuilder`, `Validator` or `AjvValidator` subclass is now called when the class is constructed. See [Breaking changes](/fork/breaking-changes#the-exported-classes-are-real-classes)

## 4.0.0-beta.9 (2026-11-02)

### Bug fixes

- 4.0.0-beta.6 to beta.8 were up to 20% slower than the JavaScript build: building queries up to 18%, batch inserts 20%, `toJSON()` 10% and validation 8%. Two utility modules exported getters, which made every call to them about three times slower. They export plain values again, and every benchmark is back within noise of the JavaScript build. A test keeps compiled modules from exporting getters.

## 4.0.0-beta.8 (2026-11-02)

### What's new

- The README and the documentation say that the source is TypeScript, and the contributing guide explains the build.

## 4.0.0-beta.7 (2026-11-02)

### What's new

- The model (`Model`, the validators, the errors and the model graph), `transaction()` and `initialize()` are TypeScript now. With that, the whole source is TypeScript, apart from the small package entry and the generated parsers. The compiled code and its behaviour are the same.

## 4.0.0-beta.6 (2026-11-02)

### What's new

- The query builder core (`QueryBuilder`, its operation support, the graph inserts and upserts and the transformations) is TypeScript now. The compiled code and its behaviour are the same.

## 4.0.0-beta.5 (2026-11-02)

### What's new

- The relations guide no longer recommends `RelationsOf` for models whose relations lead back to them, which fails with a circularity error. It recommends `ModelInstance` instead.

## 4.0.0-beta.4 (2026-11-02)

### What's new

- The expression builders (`ref()`, `val()`, `raw()`, `fn()`, relation expressions and the join code) are TypeScript now. The compiled code and its behaviour are the same.

## 4.0.0-beta.3 (2026-11-02)

### What's new

- The fork documentation has many more examples, each with comments, the real SQL it produces and checked types, and fixes for seven mistakes in the existing pages.

## 4.0.0-beta.2 (2026-11-02)

### What's new

- The query operations (`src/queryBuilder/operations`) are TypeScript now. The compiled code and its behaviour are the same.

## 4.0.0-beta.1 (2026-11-02)

### What's new

- `src/relations` is TypeScript now. The compiled code and its behaviour are the same.

## 4.0.0-beta.0 (2026-11-02)

### Breaking changes

- package.json has an `exports` map, so only the package entry can be imported. Imports of files inside the package, which were never documented, throw `ERR_PACKAGE_PATH_NOT_EXPORTED`
- Node.js 24 or newer is required, the two LTS lines that are still maintained (24 and 26). Node.js 20 reached its end of life in April 2026.
- knex 3.3 or newer is required. Older versions compile some queries differently: `delete().limit(n)` on MySQL ignores the limit and deletes every matching row on knex 3.1, and `updateFrom()` with a raw query gets its bindings in the wrong order before knex 3.3. knex 3.2 also rejects queries that combine `delete()` with a limit on databases that don't support it, which includes `page()` and `range()` on deletes on postgres and SQLite.

### What's new

- An ES module entry: `import { Model } from '@abedmurrar/objection'` works without CommonJS interop, with its own types. It re-exports the CommonJS build, so `import` and `require()` give the same classes and objection is loaded once
- Faster queries: objection's own work for a small query takes 13% to 19% less time, `toJSON()` 44% less, validating models 55% less, and a class bound to a transaction with `bindKnex()` no longer creates and compiles a validator of its own (91% less for a validated insert in a new transaction). `withGraphJoined()` parses the joined rows 20% faster and graph inserts and upserts take 12% to 15% less time. The generated SQL and the results are the same. See `bench/README.md` in the repository
- On MySQL, `withGraphFetched()` and `fetchGraph()` run their queries 4 at a time again, like on the other databases. 4.0.0-alpha.0 ran every query of graph operations one at a time to stop the deadlocks of concurrent `upsertGraph()` updates, which only writes need. A concurrency set on the model still applies to all queries
- A documentation site at https://abedmurrar.github.io/objection.js/, with a [Fork additions](/fork/) section that covers only what the fork adds to objection.js 3.1.5.
- The source is moving to TypeScript, one part at a time, starting with `src/utils`. The compiled code and its behaviour are the same.
- MariaDB support, tested on 10.6 and 11.4: objection recognizes knex 3.3's `mariadb` client, or a `version` like `'11.4.0-MariaDB'` in the knex config with mysql2, and generates SQL that MariaDB accepts for the MySQL features (JSON field expressions, the `whereJson*` methods, `val()` and casts of JSON). The `fn` helpers of functions MariaDB doesn't have throw a clear error. See [MariaDB](/fork/mysql#mariadb)
- Add the knex methods objection didn't have: `andHaving()` (which was typed but threw), `andHavingIn()`, `andHavingNotIn()`, `andHavingNull()`, `andHavingNotNull()`, `andHavingExists()`, `andHavingNotExists()`, `andHavingBetween()` and `andHavingNotBetween()`, `comment()`, `hintComment()`, `using()` for postgres `delete ... using`, `finally()`, and `or` in join callbacks: `join.on(a, b).or.on(c, d)`
- Types: `updateFrom()`, `clearGroup()`, `clearHaving()` and `options()`, which worked but weren't typed
- `clearGroup()` and `clearHaving()` remove the operations, like `clearSelect()` and `clearWhere()`, so `has()` sees them as cleared
- The tests no longer use bluebird. The native promises and `node:timers/promises` cover what they used it for, and the test of unhandled rejections now sees the rejections of objection's own promises, which bluebird's handler never did
- No more lodash: the package shipped a copy of lodash's `cloneDeep`, which is replaced by a native clone with the same results, and the tests no longer use lodash. The package is 59 kB smaller, and `toJSON()` of models whose JSON attributes hold class instances, Maps or Sets takes 87% less time

### Bug fixes

- `orHavingIn()`, `orHavingBetween()` and `orHavingNotBetween()` added their conditions with `and`, as `havingIn()` and the others
- `onIn()` and the other `in` conditions of join callbacks with a raw column and a raw value, like `join.onIn(fn.lower(ref('name')), raw('select ...'))`, lost the parentheses around the value.

## 4.0.0-alpha.0 (2026-10-20)

### Security

- Require ajv 8.20 or newer, which fixes the advisories of ajv and its dependency fast-uri.
- Escape the keys of JSON field expressions. Keys containing `'` allowed SQL injection through `ref('col:key')`, `patch({ 'col:key': value })`, `onConflict().merge()` and the `whereJson*` methods, and keys containing `?` corrupted the bindings. Keys with `,`, `{`, `}`, `"`, whitespace or `NULL` now refer to the actual key instead of being split [#2077](https://github.com/Vincit/objection.js/issues/2077)

### Breaking changes

- knex 3.1 or newer is required. The fork is only tested with knex 3.
- On MySQL, graph operations (`insertGraph()`, `upsertGraph()`, `fetchGraph()`, ...) run one query at a time by default. Concurrent updates of `upsertGraph()` deadlocked without a transaction. Set [concurrency](/api/model/static-properties.html#static-concurrency) on the model to run queries in parallel again.
- `orWhere` (and raw `where` clauses) can no longer escape the conditions objection adds itself. `$relatedQuery('pets').where(a).orWhere(b).delete()` used to produce `owner and a or b` (or `a or b and owner` for writes) and touch the rows of other owners. The same applied to relation `filter`/`modify`, `joinTableModify`, `relate()`, `unrelate()`, `$query()`, `deleteById()`, `patchAndFetchById()`, `updateAndFetchById()` and static `relatedQuery()` subqueries. These clauses are now wrapped in parentheses. Queries without such clauses generate the same SQL as before. A `findById()` you call yourself is not grouped, so `findById(1).orWhere(...)` still means "id = 1 or ...". [#2191](https://github.com/Vincit/objection.js/issues/2191), [#1909](https://github.com/Vincit/objection.js/issues/1909)
- `for()` can only be used with queries created using the static `relatedQuery()`. Before, `Person.query().for(1).delete()` ignored `for()` and deleted every row. Write methods of `relatedQuery()` reject if `for()` is not called before them; before, `delete().for(1)` silently did nothing and `insert().for(1)` inserted rows with `null` foreign keys [#2185](https://github.com/Vincit/objection.js/issues/2185)
- JSON field expressions (`'col:key'`) and the `whereJson*` methods throw on databases other than postgres and MySQL instead of generating invalid SQL. On MySQL the generated `#>` started a comment, silently dropping the rest of the `where` clause.
- Patching a field of a `NULL` JSON column (`patch({ 'col:key': value })`) creates the object. Before, the column stayed `NULL` on postgres.
- Types: Relation expressions are checked in `withGraphFetched()`, `withGraphJoined()`, `fetchGraph()`, `$fetchGraph()`, `modifyGraph()`, `allowGraph()` and `joinRelated()` and its variants, in string and in object notation. Unknown relations give errors like `Unknown relation "toyz" at "pets"` and syntax errors like `Missing "]" in relation expression`. Expressions that aren't known at compile time (like a `string` variable) aren't checked, and neither are expressions after `castTo(Model)`
- Types: `withGraphFetched()`, `withGraphJoined()`, `fetchGraph()` and `$fetchGraph()` add the relations they load to the result type, including nested relations, aliases (`'pets as animals'`, `$relation`) and repeated calls. To-many relations are arrays and to-one relations are `| null` (or `| undefined` for relations declared as optional without `| null`). Modifiers that return the query builder add the relations they load, in `modify()` and in `$modify`. `Loaded<Person, '[pets, mom]'>` is the type of a model with relations loaded. See the [relations guide](/guide/relations.html#loaded-relations)
- Types: Named modifiers are checked against the static `modifiers` of the model when it's an object without a type annotation or a getter: in `modify('name', ...args)` (including the arguments and lists of modifiers) and in relation expressions (`'pets(onlyDogs)'`, `$modify: 'onlyDogs'`). Names added with `modifiers()` aren't known, so they aren't checked after it. See the [modifiers recipe](/recipes/modifiers.html#typescript)
- Types: The callback of `modifyGraph()` gets the query builder of the related model, also for aliases. The model can still be given explicitly: `modifyGraph<Pet>(expr, modifier)`
- Types: `withGraphFetched()` and the methods that keep the result kind keep union result types like `Person[] | Person | number` instead of turning them into one kind
- Types: Query results only have the relations the query loaded. `await Person.query()` is `ModelRow<Person>[]`, the model without its relation properties, so reading `person.pets` without loading it is a compile error. Rows can still be used where the model is expected. After modifiers that don't return the query builder, named modifiers, `insertGraph()`, `upsertGraph()` and `castTo(Model)` the result has all relations of the model as optional properties again, as before. So do models with `private` or `protected` members and models that declare a relation as required (`pets!: Pet[]`). Query builders whose type is written explicitly (`QueryBuilder<Person>`) keep their meaning. See the [relations guide](/guide/relations.html#loaded-relations)

### What's new

- JSON field expressions work on MySQL: `ref('col:a.b').castInt()` in selects, wheres, joins and orderBys, and `patch({ 'col:a.b': value })`, `update()` and `onConflict().merge()`, which use `JSON_SET()`
- The `whereJson*` methods (`whereJsonSupersetOf()`, `whereJsonSubsetOf()`, `whereJsonIsArray()`, `whereJsonIsObject()`, `whereJsonHasAny()`, `whereJsonHasAll()` and their variants) work on MySQL and find the same rows as on postgres
- `fn` has a typed helper for every MySQL 8.4 built-in function, like `fn.dateFormat()`, `fn.timestampDiff('day', a, b)`, `fn.groupConcat(expr, { orderBy, separator })` and `fn.jsonObject({ ... })`. Objects and arrays passed as JSON documents are cast to JSON, and keywords like interval units are checked. MySQL-only functions throw on other databases. See [fn](/api/objection/#fn)
- Types: `FunctionBuilder<T>` carries the type of the result of the function
- `ref()`, `val()`, `fn()` and `raw()` have expression methods, so comparisons, conditions and arithmetic don't need raw SQL: `Pet.ref('age').gte(3)`, `eq()`, `ne()`, `gt()`, `gte()`, `lt()`, `lte()`, `in()`, `notIn()`, `like()`, `between()`, `isNull()`, `isNotNull()`, `isBlank()`, `isNotBlank()`, `and()`, `or()`, `not()`, `plus()`, `minus()`, `times()` and `div()`. They can be used in selects, wheres, havings, orderBys, join callbacks and patches. In TypeScript the values are checked against the type of the column. See [Expressions](/api/objection/#expressions)
- Add `fn.case()`, `fn.exists()` and `fn.excluded()` (the value an upsert tried to insert)
- Aggregate functions have `filter(condition)`: `fn.count().filter(Pet.ref('species').eq('dog'))`. `fn.count()` without arguments is `COUNT(*)`
- Add window functions: `fn.rowNumber()`, `fn.rank()`, `fn.denseRank()`, `fn.percentRank()`, `fn.cumeDist()`, `fn.ntile()`, `fn.lag()`, `fn.lead()`, `fn.firstValue()`, `fn.lastValue()` and `fn.nthValue()`, and `over({ partitionBy, orderBy })` for them and the aggregate functions
- Add `none()`, which makes a query match no rows
- Fix subqueries in join callbacks on MySQL, like `join(Pet, (join) => join.on(Pet.ref('version'), Pet.query().max('version')))`. They threw `parentQuery.isUpdate is not a function`
- Types: `Model.ref()` only accepts the columns of the model (with an optional table or alias), `'*'` and fields of JSON columns, whose first key is checked when the column type has known keys. `ReferenceBuilder<T>` carries the type of the column, and the casts change it
- Types: `patch()`, `update()`, `*AndFetch()` and `merge()` accept field expression keys of JSON columns: `patch({ 'payload:courseName': 'Physics' })`
- Types: Relations typed as a union of a model and an array of models are recognized as relations by `ModelProps` and `ModelRelations`
- Add `whereJsonOverlaps()` and `whereJsonNotOverlaps()` for MySQL's `JSON_OVERLAPS()`
- `val()` of an object or an array is cast to `JSON` on MySQL, so it can be compared with JSON columns
- Casts (`castInt()`, `castText()`, `castBool()`...) of `ref()` and `val()` use types MySQL supports. `CAST(x AS integer)` for example is a syntax error on MySQL
- Fix the bindings of `whereIn()`, `whereNotIn()` and `onIn()` with a raw column that has bindings, like `whereIn(fn.lower(ref('name')), names)`. knex compiled the values before the column, so the column got the bindings of the values
- Batch inserts (`insert([...])`, `insertAndFetch([...])` and relation inserts) work on MySQL and SQLite. On MySQL the ids of the inserted rows are computed from the id of the first row, using `@@auto_increment_increment`. A MySQL batch where only some rows have an id is rejected before inserting. SQLite batch inserts need SQLite 3.35 or newer
- Model classes can be used in place of table names: `join(Pet, Pet.ref('ownerId'), Person.ref('id'))`, `from(Person)`, and alias objects like `innerJoin({ p: Pet }, ...)`
- `Model.ref()` works inside join callbacks. Before, it produced the source code of the model class as the table name
- Add `onJsonPathEquals()` and `orOnJsonPathEquals()` to join callbacks
- Types: Join callbacks get objection's `JoinBuilder` instead of knex's `JoinClause`, so `ref()` and `Model.ref()` can be used for every column
- Types: Custom query builders only need to declare `'~rebind'` and keep their type through every method, including `throwIfNotFound()`, `castTo()` and `runAfter()`. See the [migration guide](/release-notes/migration.html)
- Types: The type of `query()` comes from the static `QueryBuilder` property
- Types: `runAfter()` and `castTo<T>()` set the result type, which is used by `first()`, `throwIfNotFound()` and the other methods that change the result kind
- Types: `modify()` checks the arguments passed to modifier functions and accepts modifiers written for any result kind. `AnyQueryBuilder<M>` is a query builder for model `M` of any result kind
- Types: Model classes can be used as the base class of mixins
- Types: The types of relations are inferred from `relationMappings`, so relation properties don't need to be declared in the model. To-one relations are `Model | null`, to-many relations arrays, and many-to-many relations include their `extra` columns. `defineRelations()` preserves the exact mapping types, and `interface Person extends RelationsOf<typeof Person> {}` adds the relations to the instance type. See the [relations guide](/guide/relations.html#typescript)
- Types: `relatedQuery()` and `$relatedQuery()` only accept known relation names. For names that can't be checked, pass the related model type: `relatedQuery<Pet>(name)`
- Types: `$relatedQuery()` of a to-one relation can resolve to `undefined`
- Types: Relation properties typed `Model | null` are recognized as relations by `ModelRelations` and `ModelProps`
- Fix infinite recursion in `andWhereJsonNotSupersetOf()`

## 3.1.5

### What's new

- Types: Fix generic static `this` [#2533](https://github.com/Vincit/objection.js/pull/2533)
- Types: Add `fromRaw` to `FromSelector regex [#2628](https://github.com/Vincit/objection.js/issues/2628)
- Types: Fix argument types of `onConflict()` [#2635](https://github.com/Vincit/objection.js/pull/2635)
- Types: Make `trx` optional for `Model.transaction(trx, cb)` [#2694](https://github.com/Vincit/objection.js/pull/2694)

## 3.1.4

### What's new

- Fix `upsertGraph()` `$beforeUpdate()` calls on empty relates [#2605](https://github.com/Vincit/objection.js/issues/2605)
- Don't call `onError()` with internal exceptions [#2603](https://github.com/Vincit/objection.js/issues/2603)
- Remove docs and typings for nonexistent `$pick()`
- Make `$omitFromJson()` + `$omitFromDatabaseJson()` compatible with old `$omit()` syntax

## 3.1.3

### What's new

- Revert generic constructor type change [#2531](https://github.com/Vincit/objection.js/issues/2531), [#2399](https://github.com/Vincit/objection.js/pull/2399)

### What's new

- Patch Validator: Prevent recursion on inner properties [#2520](https://github.com/Vincit/objection.js/pull/2520)

## 3.1.2

### What's new

- Patch Validator: Prevent recursion on inner properties [#2520](https://github.com/Vincit/objection.js/pull/2520)

## 3.1.1

### What's new

- Only add Ajv formats if they weren't added in user-land already [#2482](https://github.com/Vincit/objection.js/pull/2482)

## 3.1.0

### What's new

- Support `$beforeUpdate()` mutations in `upsertGraph()` [#2233](https://github.com/Vincit/objection.js/issues/2233)
- Remove deprecated `$afterGet()` hook [#2477](https://github.com/Vincit/objection.js/pull/2477)
- Drop support for Node v12 [#2478](https://github.com/Vincit/objection.js/pull/2478)

## 3.0.5

### What's new

- Fixes [#2183](https://github.com/Vincit/objection.js/pull/2183)
- Fixes [#2257](https://github.com/Vincit/objection.js/pull/2257)
- Fixes [#2276](https://github.com/Vincit/objection.js/pull/2276)
- Fixes [#2453](https://github.com/Vincit/objection.js/pull/2453)
- Fixes [#2476](https://github.com/Vincit/objection.js/pull/2476)

## 3.0.4

### What's new

- Fixes [#2447](https://github.com/Vincit/objection.js/issues/2447)

## 3.0.3

### What's new

- Fixes [#1673](https://github.com/Vincit/objection.js/issues/1673)
- Fixes [#1957](https://github.com/Vincit/objection.js/issues/1957)
- Fixes [#2105](https://github.com/Vincit/objection.js/issues/2105)
- Fixes [#2132](https://github.com/Vincit/objection.js/issues/2132)
- Fixes [#2251](https://github.com/Vincit/objection.js/issues/2251)
- Fixes [#2262](https://github.com/Vincit/objection.js/issues/2262)
- Fixes [#2271](https://github.com/Vincit/objection.js/issues/2271)
- Fixes [#2277](https://github.com/Vincit/objection.js/issues/2277)
- Fixes [#2308](https://github.com/Vincit/objection.js/pull/2308)
- Fixes [#2311](https://github.com/Vincit/objection.js/issues/2311)
- Fixes [#2311](https://github.com/Vincit/objection.js/pull/2311)
- Fixes [#2311](https://github.com/Vincit/objection.js/pull/2311)
- Fixes [#2332](https://github.com/Vincit/objection.js/issues/2332)
- Fixes [#2337](https://github.com/Vincit/objection.js/issues/2337)
- Fixes [#2372](https://github.com/Vincit/objection.js/pull/2372)
- Fixes [#2379](https://github.com/Vincit/objection.js/pull/2379)
- Fixes [#2383](https://github.com/Vincit/objection.js/pull/2383)
- Fixes [#2399](https://github.com/Vincit/objection.js/pull/2399)
- Fixes [#2404](https://github.com/Vincit/objection.js/pull/2404)
- Fixes [#2405](https://github.com/Vincit/objection.js/pull/2405)
- Fixes [#2408](https://github.com/Vincit/objection.js/pull/2408)
- Fixes [#2409](https://github.com/Vincit/objection.js/pull/2409)
- Fixes [#2423](https://github.com/Vincit/objection.js/pull/2423)

## 3.0.2

### What's new

- Fixes [#1356](https://github.com/Vincit/objection.js/issues/1356)
- Fixes [#1957](https://github.com/Vincit/objection.js/issues/1957)
- Fixes [#2192](https://github.com/Vincit/objection.js/issues/2192)
- Fixes [#2247](https://github.com/Vincit/objection.js/pull/2247)
- Fixes [#2307](https://github.com/Vincit/objection.js/pull/2307)
- Fixes [#2308](https://github.com/Vincit/objection.js/pull/2308)
- Fixes [#2311](https://github.com/Vincit/objection.js/pull/2311)
- Fixes [#2323](https://github.com/Vincit/objection.js/pull/2323)
- Fixes [#2337](https://github.com/Vincit/objection.js/issues/2337)
- Fixes [#2362](https://github.com/Vincit/objection.js/pull/2362)

## 3.0.1

### What's new

- Fixes [#2123](https://github.com/Vincit/objection.js/issues/2123)
- Fixes [#2150](https://github.com/Vincit/objection.js/issues/2150)
- Fixes [#2179](https://github.com/Vincit/objection.js/pull/2179)

## 3.0.0

### What's new

- Fixes [#1986](https://github.com/Vincit/objection.js/issues/1986)
- Fixes [#1987](https://github.com/Vincit/objection.js/issues/1987)
- Fixes [#1954](https://github.com/Vincit/objection.js/issues/1954)
- Fixes [#1993](https://github.com/Vincit/objection.js/issues/1993)
- Fixes [#1688](https://github.com/Vincit/objection.js/issues/1688)
- Fixes [#1651](https://github.com/Vincit/objection.js/issues/1651)
- Fixes [#2135](https://github.com/Vincit/objection.js/issues/2135)
- Fixes [#1936](https://github.com/Vincit/objection.js/issues/1936)
- Fixes [#1905](https://github.com/Vincit/objection.js/issues/1905)
- Fixes [#1997](https://github.com/Vincit/objection.js/issues/1997)
- Fixes [#2024](https://github.com/Vincit/objection.js/issues/2024)

### Breaking changes

See the [migration guide](/release-notes/migration.md).

## 2.2.10

### What's new

- Add `modelClass` property for `ValidationError` and `NotFoundError`.

## 2.2.9

### What's new

- Add `noWait` query builder method.

## 2.2.8

### What's new

- Fixes [#1982](https://github.com/Vincit/objection.js/issues/1982)
- Fixes [#1983](https://github.com/Vincit/objection.js/issues/1983)

## 2.2.7

### What's new

- `QueryBuilder.castTo` can now be used to cast query results to any typescript type.

## 2.2.6

### What's new

- Fixes [#1964](https://github.com/Vincit/objection.js/issues/1964)

## 2.2.5

### What's new

- Fixes [#1855](https://github.com/Vincit/objection.js/issues/1855)

## 2.2.4

### What's new

- Add support for onConflict, merge and ignore knex methods.

## 2.2.2

### What's new

- [#1722](https://github.com/Vincit/objection.js/issues/1722)

## 2.2.1

### What's new

- Fixes [#1757](https://github.com/Vincit/objection.js/issues/1757)
- Fixes [#1729](https://github.com/Vincit/objection.js/issues/1729)

## 2.2.0

### What's new

- Fixes [#1770](https://github.com/Vincit/objection.js/issues/1770)
- Fixes [#1699](https://github.com/Vincit/objection.js/issues/1699)
- Fixes [#1703](https://github.com/Vincit/objection.js/issues/1703)
- Fixes [#1675](https://github.com/Vincit/objection.js/issues/1675)
- Fixes [#1708](https://github.com/Vincit/objection.js/issues/1708)
- Fixes [#1743](https://github.com/Vincit/objection.js/issues/1743)
- Fixes [#1731](https://github.com/Vincit/objection.js/issues/1731)
- Fixes [#1761](https://github.com/Vincit/objection.js/issues/1761)

## 2.1.4

### What's new

- Fixes [#1750](https://github.com/Vincit/objection.js/issues/1750)

## 2.1.3

### What's new

- Add `underscoreBetweenUppercaseLetters` option for snake case mappers. [#1676](https://github.com/Vincit/objection.js/issues/1676)

## 2.1.2

### What's new

- Fix `startTransaction` typings.

## 2.1.1

### What's new

- Fixes [#1489](https://github.com/Vincit/objection.js/issues/1489)

## 2.1.0

### What's new

- Fixes [#1638](https://github.com/Vincit/objection.js/issues/1638)
- Fixes [#1636](https://github.com/Vincit/objection.js/issues/1636)
- Fixes [#1615](https://github.com/Vincit/objection.js/issues/1615)

# Changelog

## 2.0.10

### What's new

- Fixes [#1630](https://github.com/Vincit/objection.js/issues/1630)

## 2.0.9

### What's new

- Fixes [#1606](https://github.com/Vincit/objection.js/issues/1606)

## 2.0.8

### What's new

- Fixes [#1627](https://github.com/Vincit/objection.js/issues/1627)

## 2.0.7

### What's new

- Fixes [#1607](https://github.com/Vincit/objection.js/issues/1607)

## 2.0.6

### What's new

- Fixes [#1603](https://github.com/Vincit/objection.js/issues/1603)

## 2.0.5

### What's new

- Fixes `upsertGraph` bug where composite keys were not selected correctly. See the fix [here](https://github.com/Vincit/objection.js/commit/0e58cf010348efc33e5459c055eea141f62f7561).

## 2.0.4

### What's new

- New `skipFetched` option for `fetchGraph` and `$fetchGraph`

## 2.0.3

### What's new

- Fixes [#1585](https://github.com/Vincit/objection.js/issues/1585)
- Fixes [#1361](https://github.com/Vincit/objection.js/issues/1361)
- Fixes [#1488](https://github.com/Vincit/objection.js/issues/1488)

## 2.0.0

### What's new

- Cleaner and more consistent API. A lot of methods have been renamed, removed combined and cleaned up. Most of the old methods still exist, but print a deprecation warning when first used. Some examples:

  - `eager` -> `withGraphFetched`
  - `joinEager` -> `withGraphJoined`
  - removed `eagerAlgorithm` (you must explicitly use either `withGraphFetched` or `withGraphJoined`)
  - merged `allowEager`, `allowInsert` and `allowUpsert` into one method `allowGraph`
  - `$loadRelated` -> `$fetchGraph`
  - `joinRelation` -> `joinRelated`
  - `$relatedQuery` no longer mutates the receiving model instances

- New [static hook API](/guide/hooks.html#static-query-hooks). The old instance hooks are still around.

- `relatedQuery` can now be used for more than just subqueries. See the examples [here](/guide/query-examples.html#relation-queries).

- modifiers can now take arguments and are a lot more useful. See [this recipe](https://vincit.github.io/objection.js/recipes/modifiers.html) for more info.

- Objection now uses the [db-errors](https://github.com/Vincit/db-errors) library by default to wrap the database errors.

- `insertMissing` `upsertGraph` option now works as expected with `relate: true`: items that are not found in the database are inserted.

- Brand new typings written from scratch with many improvements and finally a support for [custom query builders](/recipes/custom-query-builder.html#custom-query-builder)

- A bunch of improvements and bug fixes for `upsertGraph`, including a huge speedup in some cases due to less data fetching.

- A brand new [fn](/api/objection/#fn) helper for calling SQL functions.

- Objection now uses native promises instead of bluebird.

- Objection is now leaner as we dropped a bunch of dependencies like `bluebird` and `lodash`.

- In addition to all of this, a huge number of bugs has been squashed!

### Breaking changes

See the [migration guide](/release-notes/migration.md).

## 1.6.10

- Fixes [#1455](https://github.com/Vincit/objection.js/issues/1455)

## 1.6.9

- Revert fix for [#1089](https://github.com/Vincit/objection.js/issues/1089). It was causing more bugs than it fixed. #1089 will be addressed in 2.0.
- Typings updates

## 1.6.8

- Fix [#1287](https://github.com/Vincit/objection.js/issues/1287)

## 1.6.7

- A bunch of regression bug fixes.

## 1.6.3

- Fixes: [#1227](https://github.com/Vincit/objection.js/issues/1227)

## 1.6.2

- Add `as` method for `raw` making it possible to use `raw` expressions in `joinEager` modifiers (as long as you give names to your raw expressions using `as`).

## 1.6.1

- Fix some very rare upsertGraph edge cases.

## 1.6.0

- Add `Model.traverseAsync` and `modelInstance.$traverseAsync` methods.

- Fixes: [#842](https://github.com/Vincit/objection.js/issues/842) and [#1205](https://github.com/Vincit/objection.js/issues/1205). This bug is about subqueries "inheriting" parent query table name and alias. This bug has been around a long time and there is a small chance that people have started accidentally or on purpose use it as a feature. If you get weird reference errors from subqueries (relation not found, table not found etc.) you may need to explicitly give an alias or use `from` in your subqueries after this update. This is a borderline breaking change, but since 2.0 is still pretty far away, I wanted to get this out faster. If I'm wrong and people are heavily depending on this bug, I'll revert the change.

- Fixes: [#1215](https://github.com/Vincit/objection.js/issues/1215)
- Fixes: [#1206](https://github.com/Vincit/objection.js/issues/1206)

## 1.5.3

### What's new

- Fixes [#1204](https://github.com/Vincit/objection.js/issues/1204)

## 1.5.1

### What's new

- Relations are now loaded lazily [#1202](https://github.com/Vincit/objection.js/issues/1202)
- `relationMappings.modelClass` can now be a function that returns a model class.

## 1.5.0

### What's new

- fix [#1131](https://github.com/Vincit/objection.js/issues/1131)
- fix [#1114](https://github.com/Vincit/objection.js/issues/1114)
- fix [#1185](https://github.com/Vincit/objection.js/issues/1185)
- fix [#1109](https://github.com/Vincit/objection.js/issues/1109)
- fix [#1110](https://github.com/Vincit/objection.js/issues/1110)
- add eagerObject and eagerModifiers accessors to QueryBuilder.
- complete rewrite of `insertGraph` and `upsertGraph` code. The rewrite brought a bunch of small performance optimizations and makes future development easier. No breaking changes.
- Chaining `returning('*')` to `insertGraph` or `upsertGraph` now propagates the call to all insert, update and delete operations.
- Code using objectio can now be transpilsed to ES5. No need to add babel workarounds anymore.

## 1.4.0

### What's new

- Add `modifierNotFound` hook [#1120](https://github.com/Vincit/objection.js/issues/1120)
- fix [#1121](https://github.com/Vincit/objection.js/issues/1121)
- fix [#1126](https://github.com/Vincit/objection.js/issues/1126)

## 1.3.0

### What's new

- Use `objection.raw` instead of `knex.raw` in `Model.raw`. [#1077](https://github.com/Vincit/objection.js/issues/1077)
- Allow modifiers (namedFilters) to be used in `modifyEager` too.
- Add `underscoreBeforeDigits` option for snake case converters. [#1025](https://github.com/Vincit/objection.js/issues/1025)
- fix [#1074](https://github.com/Vincit/objection.js/issues/1074)
- Typing fixes

## 1.2.3

### What's new

- fix [#1007](https://github.com/Vincit/objection.js/issues/1007)
- fix [#1008](https://github.com/Vincit/objection.js/issues/1008)
- fix [#1047](https://github.com/Vincit/objection.js/issues/1047)

## 1.2.2

### What's new

- Improve reference cycle detection in `upsertGraph`

## 1.2.1

### What's new

- fix [#1009](https://github.com/Vincit/objection.js/issues/1009)

## 1.2.0

### What's new

- fix [#919](https://github.com/Vincit/objection.js/issues/919)
- fix [#964](https://github.com/Vincit/objection.js/issues/964)
- Add `aliasFor` method to public API
- Prevent bluebird warnings
- UPPER_SNAKE_CASE support for `snakeCaseMappers` and `knexSnakeCaseMappers`

## 1.1.10

### What's new

- Nothing! the npm release was somehow borked. This was just a rerelease of 1.1.9.

## 1.1.9

### What's new

- fix [#782](https://github.com/Vincit/objection.js/issues/782)

## 1.1.8

### What's new

- fix [#909](https://github.com/Vincit/objection.js/issues/909)

## 1.1.7

### What's new

- fix [#884](https://github.com/Vincit/objection.js/issues/884)

## 1.1.6

### What's new

- Add typings for fetchTableMetadata, tableMetadata and onbuildknex

## 1.1.5

### What's new

- Make [Model.fetchTableMetadata](#fetchtablemetadata) and [Model.tableMetadata](#tablemetadata) methods public. [#871](https://github.com/Vincit/objection.js/issues/871)
- Add [onBuildKnex](#onbuildknex) query builder hook. [#807](https://github.com/Vincit/objection.js/issues/807)

## 1.1.4

### What's new

- fix subquery bug causing incompatibility with knex 0.14.5 and sqlite3

## 1.1.3

### What's new

- fix regression in 1.1.2 (sorry about this) [#869](https://github.com/Vincit/objection.js/issues/869)

## 1.1.2

### What's new

- Add `virtuals` option for `toJSON` and `$toJson` [#866](https://github.com/Vincit/objection.js/issues/866)
- fix [#868](https://github.com/Vincit/objection.js/issues/868)

## 1.1.1

### What's new

- fix [#865](https://github.com/Vincit/objection.js/issues/865)
- fix bug where the static `Model.relatedQuery` didn't use the relation name as an alias for the table. This may break
  code if you have explicitly referenced the subquery table. [#859](https://github.com/Vincit/objection.js/issues/859)

## 1.1.0

### What's new

- Optional [object notation](#relationexpression-object-notation) for relation expressions.
- fix [#855](https://github.com/Vincit/objection.js/issues/855)
- fix [#858](https://github.com/Vincit/objection.js/issues/858)

## 1.0.1

### What's new

- Added public [Relation.joinModelClass](#relation) accessor
- Don't call `returning` on sqlite (prevents a warning message added in knex 0.14.4)
- fix [#844](https://github.com/Vincit/objection.js/issues/844)
- Small documentation updates
- Small typing fixes end updates

## 1.0.0 🎉

### What's new

- The static [`relatedQuery`](#relatedquery) method.
- New reflection methods:
  [`isFind`](#isfind),
  [`isInsert`](#isinsert),
  [`isUpdate`](#isupdate),
  [`isDelete`](#isdelete),
  [`isRelate`](#isrelate),
  [`isUnrelate`](#isunrelate),
  [`hasWheres`](#haswheres),
  [`hasSelects`](#hasselects),
  [`hasEager`](#haseager),
  [`has`](#has).
  [`clear`](#clear).
  [`columnNameToPropertyName`](#columnnametopropertyname),
  [`propertyNameToColumnName`](#propertynametocolumnname).
- `ManyToMany` extras now work consistently in queries and filters. [#760](https://github.com/Vincit/objection.js/issues/760)

### Breaking changes

- `modelInstance.$query().delete().returning(something)` now returns a single instance instead of an array. [#659](https://github.com/Vincit/objection.js/issues/659)

- Node 6.0.0 is now the minimum. Objection will not work on node < 6.0.0.

- [`ValidationError`](#validationerror) overhaul. This is a big one, so read this carefully! There are three things to check when you migrate to 1.0:

  1. The [`createValidationError`](#createvalidationerror) and [`ValidationError`](#validationerror) interfaces have changed.
     If you have overridden the `createValidationError` method in your project, or you create custom `ValidationError` instances
     you need migrate to the interfaces.
  2. The model validation errors (jsonSchema violations) have remained pretty much the same but there are couple of differences. Before, the
     keys of `error.data` were property names even when a nested object in a graph failed a validation. Now the keys for nested
     validation errors are key paths like `foo.bar[2].spam`. Another tiny difference is the order of validation errors for each key in
     `error.data`. Let's say a property `spam` failed for your model and `error.data.spam` contains an array of objects that describe
     the failures. Before, the first failed validation was the last item in the array, now it is the first item.
  3. All [`ValidationErrors`](#validationerror) now have a `type` field. Before all [`ValidationErrors`](#validationerror) but the model
     validation errors (errors like "invalid relation expression", or "cyclic model graph") had no type, and could only be identified
     based on the existence of some weird key in `error.data`. The `error.data` is now removed from those errors and the `type` should be
     used instead. The message from the data is now stored in `error.message`.

- Removed deprecated methods `whereRef`, `whereJsonField` and `whereJsonEquals`. The [`ref`](#ref) helper can be used to replace the
  `whereRef` calls. [`ref`](#ref) and [`lit`](#lit) can be used to replace the removed json methods.

- `ManyToMany` extras now work consistently in queries and filters. [#760](https://github.com/Vincit/objection.js/issues/760). This is not
  a breaking change per se, but can cause some queries to fail with a "ambiguous identifier" error because the join table is now joined
  in places where it previously wasn't. You need to explicitly specify the table for those failing columns using `Table.theColumn` syntax.

### Changes

- `isFindQuery` is renamed to [`isFind`](https://vincit.github.io/objection.js/#isfind) and deprecated.

## 0.9.4

### What's new

- Fixed [#627](https://github.com/Vincit/objection.js/issues/627)
- Fixed [#671](https://github.com/Vincit/objection.js/issues/671)
- Fixed [#672](https://github.com/Vincit/objection.js/issues/672)
- Fixed [#674](https://github.com/Vincit/objection.js/issues/674)

## 0.9.3

### What's new

- Add beforeInsert hook for relations. [#649](https://github.com/Vincit/objection.js/issues/649) [#19](https://github.com/Vincit/objection.js/issues/19)
- Add [`relatedFindQueryMutates`](#relatedfindquerymutates) and [`relatedInsertQueryMutates`](#relatedinsertquerymutates) configs as well as [`$setRelated`](#_s_setrelated) and [`$appendRelated`](#_s_appendrelated) helpers. [#599](https://github.com/Vincit/objection.js/issues/599)
- Fixed [#648](https://github.com/Vincit/objection.js/issues/648)

## 0.9.2

### What's new

- Fix regression: `from` fails with a subquery.

## 0.9.1

### What's new

- [`castTo`](https://vincit.github.io/objection.js/#castto) method for setting the model class of query result rows.
- [`onError`](https://vincit.github.io/objection.js/#onerror) `QueryBuilder` method.
- [`knexSnakeCaseMappers`](https://vincit.github.io/objection.js/#objection-knexsnakecasemappers) and [`snakeCaseMappers`](https://vincit.github.io/objection.js/#objection-snakecasemappers) for snake_case to camelCase conversions.

## 0.9.0

### What's new

- Relations can now be defined using keys inside JSON columns. See the examples [here](https://vincit.github.io/objection.js/#relationmappings).
- [`lit`](https://vincit.github.io/objection.js/#lit) helper function [#275](https://github.com/Vincit/objection.js/issues/275)
- Fixes for [`upsertGraph`](https://vincit.github.io/objection.js/#upsertgraph) when using composite keys. [#517](https://github.com/Vincit/objection.js/issues/517)
- Added `noDelete`, `noUpdate`, `noInsert`, `noRelate` and `noUnrelate` options for `upsertGraph`. See [UpsertGraphOptions docs](#upsertgraphoptions) for more info.
- `insertGraph` now accepts an options object just like `upsertGraph`. `relate` option can be used instead of `#dbRef`. [#586](https://github.com/Vincit/objection.js/issues/586)

### Breaking changes

- Instance update/patch with `returning` now return a single object instead of an array. [#423](https://github.com/Vincit/objection.js/issues/423)

- Because of the support for JSON relations [the `Relation` class](https://vincit.github.io/objection.js/#relation)
  has changed a bit.

## 0.8.8

### What's new

- Typing updates: [#489](https://github.com/Vincit/objection.js/issues/489) [#487](https://github.com/Vincit/objection.js/issues/487)
- Improve `resultSize` method. [#213](https://github.com/Vincit/objection.js/issues/213)
- Avoid unnecessary updates in upsertGraph [#480](https://github.com/Vincit/objection.js/issues/480)

## 0.8.7

### What's new

- `throwIfNotFound` now also throws when update or delete doesn't change any rows.
- [`mixin`](#mixin) and [`compose`](#compose) helpers for applying multiple plugins. [#475](https://github.com/Vincit/objection.js/issues/475) [#473](https://github.com/Vincit/objection.js/issues/473)
- Typing updates [#474](https://github.com/Vincit/objection.js/issues/474) [#479](https://github.com/Vincit/objection.js/issues/479)
- `upsertGraph` now validates patched models correctly. [#477](https://github.com/Vincit/objection.js/issues/477)

## 0.8.6

### What's new

- Finally: the first version of [`upsertGraph`](#graph-upserts) method! Please open issues about bugs, WTFs and missing features.
- Strip readonly virtual properties in fromJson & friends [#432](https://github.com/Vincit/objection.js/issues/432)
- Fixed [#439](https://github.com/Vincit/objection.js/issues/439)

## 0.8.5

### What's new

- Add [`Model.useLimitInFirst`](https://vincit.github.io/objection.js/#uselimitinfirst) configuration flag.

## 0.8.4

### What's new

- New shorthand methods [`joinEager`](https://vincit.github.io/objection.js/#joineager), [`naiveEager`](https://vincit.github.io/objection.js/#naiveeager),
  [`mergeJoinEager`](https://vincit.github.io/objection.js/#mergejoineager) and [`mergeNaiveEager`](https://vincit.github.io/objection.js/#mergenaiveeager).
- New shorthand method [`findOne`](https://vincit.github.io/objection.js/#findone)
- New reflection method [`isFindQuery`](https://vincit.github.io/objection.js/#isfind)
- ManyToMany extra properties can now be updated [#413](https://github.com/Vincit/objection.js/issues/413)

## 0.8.3

### What's new

- [`NaiveEagerAlogrithm`](https://vincit.github.io/objection.js/#eager)
- [Aliases in relation expressions](https://vincit.github.io/objection.js/#relationexpression) [#402](https://github.com/Vincit/objection.js/issues/402)
- New lazily evaluated `raw` function. [#275](https://github.com/Vincit/objection.js/issues/275)

## 0.8.2

### What's new

- [`Model.namedFilters`](https://vincit.github.io/objection.js/#namedfilters) object for defining shared filters that can be used by name in eager expressions.
- Full support for views and table aliases in eager, join, joinRelation etc. [#181](https://github.com/Vincit/objection.js/issues/181)
- Fix `bindTransaction` bug with `ManyToManyRelation` junction tables [#395](https://github.com/Vincit/objection.js/issues/395)

## 0.8.1

### What's new

- [`throwIfNotFound`](https://vincit.github.io/objection.js/#throwifnotfound) method for making empty query results throw an exception.
- fix error when passing model instance to a `where` method. [#387](https://github.com/Vincit/objection.js/issues/387)

## 0.8.0

### What's new

- All query methods now call `Model.query` to create a `QueryBuilder` instance [#346](https://github.com/Vincit/objection.js/issues/346)
- Objection is no longer transpiled. One of the implications is that you can use a github
  link in package.json to test experimental versions.
- `count` can now be called without arguments [#364](https://github.com/Vincit/objection.js/issues/364)
- A new [`getRelations`](#getrelations) method for plugin development and other reflection greatness.

### Breaking changes

> Old model definition

```js
function Person() {
  Model.apply(this, arguments);
}

Model.extend(Person);

Person.tableName = 'Person';

Person.prototype.fullName = function () {
  return this.firstName + ' ' + this.lastName;
};

// More static and prototype methods.
```

> Easiest way to migrate to `class` and `extends` keywords

```js
class Person extends Model {}

Person.tableName = 'Person';

Person.prototype.fullName = function () {
  return this.firstName + ' ' + this.lastName;
};

// More static and prototype methods.
```

- Support for node versions below 4.0.0 has been removed. With it the support for legacy class inheritance using `Model.extend` method
  has also been removed. This means that you need to change your model definitions to use the `class` and `extends` keywords.
  To achieve this with the minimum amount of changes you can simply swap the constructor function and `Model.extend` to
  a class definition. You can still define all static and prototype methods and properties the old way. See the example on the right -->

  Note that this also affects Babel transpilation. You cannot (or need to) use `babel-plugin-transform-es2015-classes` anymore.
  See the [ESNext example project](https://github.com/Vincit/objection.js/tree/0.8.0/examples/express-es7) as an example of
  how to setup babel.

- The default value of [`pickJsonSchemaProperties`](#pickjsonschemaproperties) was changed to `false`. Before, all properties that
  were not listed in `jsonSchema` were removed before `insert`, `patch` or `update` (if `jsonSchma` was defined). Starting from
  this version you need to explicitly set the value to `true`. You may have been used this feature by accident.
  If you have weird problems after the update, try setting `objection.Model.pickJsonSchemaProperties = true;` to see
  if it helps.

- [`relate`](#pickjsonschemaproperties) and [`unrelate`](#pickjsonschemaproperties) methods now return the result of the
  underlying query (`patch` in case of `HasManyRelation`, `HasOneRelation`, and `BelongsToOneRelation`. `insert` otherwise).
  Before the method input was always returned.

- `Model.RelatedQueryBuilder` is removed. `Model.QueryBuilder` is now used to create all query builders for the model.
  This only affects you if you have defined custom query builders.

## 0.7.12

### What's new

- fix [#345](https://github.com/Vincit/objection.js/issues/345)

## 0.7.11

### What's new

- fix [#339](https://github.com/Vincit/objection.js/issues/339)
- fix [#341](https://github.com/Vincit/objection.js/issues/341)

## 0.7.10

### What's new

- fix bugs that prevented using `$relatedQuery` and `eager` together with `JoinEagerAlgorithm`
- typing updates

## 0.7.9

### What's new

- [`joinRelation`](https://vincit.github.io/objection.js/#joinrelation) now accepts [`RelationExpressions`](https://vincit.github.io/objection.js/#relationexpression) and can join multiple and nested relations.

## 0.7.6

### What's new

- `range` and `page` methods now use a window function and only generate one query on postgresql [#62](https://github.com/Vincit/objection.js/issues/62)
- fix MSSQL 2100 parameter limit in eager queries [#311](https://github.com/Vincit/objection.js/issues/311)

## 0.7.5

### What's new

- fix [#327](https://github.com/Vincit/objection.js/issues/327)
- fix [#256](https://github.com/Vincit/objection.js/issues/256)

## 0.7.4

### What's new

- automatically select columns needed for relations [#309](https://github.com/Vincit/objection.js/issues/309)
- fix an issue where `$formatJson` was called inside `insertGraph` [#326](https://github.com/Vincit/objection.js/issues/326)

## 0.7.3

### What's new

- fix [#325](https://github.com/Vincit/objection.js/issues/325)
- fix an issue where `select` had to be used in addition to `distinct` in some cases

## 0.7.2

### What's new

- `HasOneThroughRelation` relation type.

## 0.7.1

### What's new

- fix `JoinEagerAlgorithm` NPE bug

## 0.7.0

### What's new

- `jsonSchema` without `properties` now works. [#205](https://github.com/Vincit/objection.js/issues/205)
- `relationMappings` can now be a function. [#227](https://github.com/Vincit/objection.js/issues/227)
- many to many extras can now be aliased. [#223](https://github.com/Vincit/objection.js/issues/223)
- zero values are now allowed in relation columns. [#228](https://github.com/Vincit/objection.js/issues/228)
- active transaction can now be accessed in `$before/$after` hooks through `queryContext.transaction` property.
- Validation can now be easily modified through a new [`Validator`](#validator) interface. [#241](https://github.com/Vincit/objection.js/issues/241) [#199](https://github.com/Vincit/objection.js/issues/199)
- fix a `JoinEager` problem where an empty result for a relation caused the following relations to be empty. [#292](https://github.com/Vincit/objection.js/issues/292)
- `ref(fieldExpression)` syntax to reduce need for knex.raw and updating single attribute inside JSON column. [#270](https://github.com/Vincit/objection.js/issues/270)
- [mergeEager](https://vincit.github.io/objection.js/#mergeeager) method.

### Breaking changes

- `$relatedQuery` now returns a single model instead of an array for belongsToOne and hasOne relations. [#155](https://github.com/Vincit/objection.js/issues/155)
- identifier of a model can now be updated. Be careful with this one! Before if you forgot a wrong id in an `update`/`patch` operation, it would simply get ignored. Now the id is also updated just like any other column [#100](https://github.com/Vincit/objection.js/issues/100)
- `Table.*` is now selected by default in all queries instead of `*`. This will break some join queries that don't have an explicit select clause. [#161](https://github.com/Vincit/objection.js/issues/161)
- `ValidationError.data` is now an object including, for each key, a list of errors with context info. [#283](https://github.com/Vincit/objection.js/issues/283)

## 0.6.2

### What's new

- `relationMappings` can now be a function [#227](https://github.com/Vincit/objection.js/issues/227)

## 0.6.1

### What's new

- fix bug [#205](https://github.com/Vincit/objection.js/issues/205)

## 0.6.0

### What's new

- Eager loading can now be done using joins and zero extra queries. See [`eagerAlgorithm`](#eageralgorithm), [`defaultEagerAlgorithm`](#defaulteageralgorithm) and [`eager`](#eager) for more info.
- `#ref` in graph inserts can now contain extra properties for many-to-many relations [#156](https://github.com/Vincit/objection.js/issues/156)
- `#dbRef` can now be used to refer to existing rows from a `insertWithRelated` graph.
- [`modelPaths`](#modelpaths) attribute for cleaner way to point to models in relationMappings.
- [`pickJsonSchemaProperties`](#pickjsonschemaproperties) config parameter [#110](https://github.com/Vincit/objection.js/issues/110)
- [`insertGraphAndFetch`](#insertgraphandfetch) with `insertWithRelatedAndFetch` alias. [#172](https://github.com/Vincit/objection.js/issues/172)
- Added [`$beforeDelete`](#_s_beforedelete) and [`$afterDelete`](#_s_afterdelete) hooks [#112](https://github.com/Vincit/objection.js/issues/112)
- Old values can now be accessed from `$beforeUpdate`, `$afterUpdate`, `$beforeValidate` and `$afterValidate` hooks [#185](https://github.com/Vincit/objection.js/issues/185)
- Support length property [#168](https://github.com/Vincit/objection.js/issues/168)
- Make sure operations are executed in the order they are called [#180](https://github.com/Vincit/objection.js/issues/180)
- Fetch nothing if the `where` clauses hit no rows in `update/patchAndFetchById` methods [#189](https://github.com/Vincit/objection.js/issues/189)
- Lots of performance tweaks.
- `$loadRelated` and `loadRelated` now return a `QueryBuilder`.

### Breaking changes

- Undefined values as query method arguments now throw an exception. Before they were just silently ignored
  and for example `delete().where('id', undefined)` caused the entire table to be deleted. [skipUndefined](https://vincit.github.io/objection.js/#skipundefined)
  method can be called for a query builder to handle the undefined values the old way.

- Deprecated method `dumpSql` is now removed.

- `$loadRelated` and `loadRelated` now return a `QueryBuilder`. This may break your code is some rare cases
  where you have called a non-standard promise method like `reflect` for the return value of these functions.

## 0.5.5

### What's new

- [Virtual attributes](#virtualattributes)

## 0.5.4

### What's new

- bugfix: insertWithRelated now works with `additionalProperties = false` in `jsonSchema`
- Add updateAndFetch and patchAndFetch methods for `$query`
- bugfix: afterGet was not called for nested models in eager query
- Use ajv instad of tv4 for json schema validation

## 0.5.3

### What's new

- ES6 promise compatibility fixes.

## 0.5.1

### What's new

- [\$afterGet](#afterget) hook.

## 0.5.0

### What's new

- [joinRelation](#joinrelation) family of query builder methods.
- `HasOneRelation` for creating inverse one-to-one relations.
- Relations have been renamed `OneToOneRelation` --> `BelongsToOneRelation`, `OneToManyRelation` --> `HasManyRelation`.
  The old names work, but have been deprecated.
- [withSchema](#withschema) now works as expected and sets the schema of all queries executed by the query builder the
  method is called for.
- [filterEager](#filtereager) method for better eager query filtering.
- [extra properties](#relationmappings) feature for selecting/inserting columns from/to the join table in many-to-many relations.
- Eager query recursion depth can be controlled like so: `parent.^5`.

## 0.4.0

### What's new

- Query context feature. See [#51](https://github.com/Vincit/objection.js/issues/51) and [these docs](#context) for more info.
- Composite key support.
- [findById](#findbyid), [deleteById](#deletebyid), [whereComposite](#wherecomposite) and
  [whereInComposite](#whereincomposite) query builder methods.

### Breaking changes

There shouldn't be any major breaking changes. We moved from ES5 to ES7 + babel in this version so there are big changes
in the codebase. If something comes up, please open an issue.

There are a few known corner cases that may break:

- You can now define a model for the join table of `ManyToMany` relations in `relationMappings`. This is optional,
  but may be needed if you already have a model for a `ManyToMany` relation _and_ you use `snake_case`
  to `camelCase` conversion for the column names. See the documentation on the [through](#relationthrough)
  property of [relationMappings](#relationmappings).

- The repo no longer contains the actual built javascript. Only the ES7 code that is transpiled when the code is
  published to npm. Therefore you can no longer specify a git hash to package.json to use for example the
  HEAD version. We will start to publish alpha and RC versions to npm when something new and experimental
  is added to the library.

## 0.3.3

### What's new

- fix regression: QueryBuilder.from is broken.

## 0.3.2

### What's new

- Improved relation expression whitespace handling.

## 0.3.1

### What's new

- `whereJson*` methods can now be used inside functions given to `where` methods.
- Added multiple missing knex methods to `QueryBuilder`.

## 0.3.0

### What's new

- [insertWithRelated](https://vincit.github.io/objection.js/QueryBuilder.html#insertWithRelated) method for
  inserting model trees
- [insertAndFetch](https://vincit.github.io/objection.js/QueryBuilder.html#insertAndFetch),
  [updateAndFetchById](https://vincit.github.io/objection.js/QueryBuilder.html#updateAndFetchById) and
  [patchAndFetchById](https://vincit.github.io/objection.js/QueryBuilder.html#patchAndFetchById) helper methods
- Filters for [eager expressions](#eager-queries)
- [New alternative way to use transactions](#transaction-object)
- Many performance updates related to cloning, serializing and deserializing model trees.

### Breaking changes

- QueryBuilder methods `update`, `patch` and `delete` now return the number of affected rows.
  The new methods `updateAndFetchById` and `patchAndFetchById` may help with the migration
- `modelInstance.$query()` instance method now returns a single model instead of an array
- Removed `Model.generateId()` method. `$beforeInsert` can be used instead

## 0.2.8

### What's new

- ES6 inheritance support
- generator function support for transactions
- traverse,pick and omit methods for Model and QueryBuilder
- bugfix: issue #38

## 0.2.7

### What's new

- bugfix: fix #37 also for `$query()`.
- Significant `toJson`/`fromJson` performance boost.

## 0.2.6

### What's new

- bugfix: fix regression bug that broke dumpSql.

## 0.2.5

### What's new

- bugfix: fix regression bug that prevented values assigned to `this` in `$before` callbacks from getting into
  the actual database query

## 0.2.4

### What's new

- bugfix: many-to-many relations didn't work correctly with a snake_case to camelCase conversion
  in the related model class.

## 0.2.3

### What's new

- Promise constructor is now exposed through `require('objection').Promise`.

## 0.2.2

### What's new

- $beforeUpdate, $afterUpdate, \$beforeInsert etc. are now asynchronous and you can return promises from them.
- Added `Model.fn()` shortcut to `knex.fn`.
- Added missing `asCallback` and `nodeify` methods for `QueryBuilder`.

## 0.2.1

### What's new

- bugfix: Chaining `insert` with `returning` now returns all listed columns.

## 0.2.0

### What's new

- New name `objection.js`.
- `$beforeInsert`, `$afterInsert`, `$beforeUpdate` and `$afterUpdate` hooks for `Model`.
- Postgres jsonb query methods: `whereJsonEquals`, `whereJsonSupersetOf`, `whereJsonSubsetOf` and friends.
- `whereRef` query method.
- Expose `knex.raw()` through `Model.raw()`.
- Expose `knex.client.formatter()` through `Model.formatter()`.
- `QueryBuilder` can be used to make sub queries just like knex's `QueryBuilder`.
- Possibility to use a custom `QueryBuilder` subclass by overriding `Model.QueryBuilder`.
- Filter queries/objects for relations.
- A pile of bug fixes.

### Breaking changes

- Project was renamed to objection.js. Migrate simply by replacing `moron` with `objection`.

## 0.1.0

First release.
