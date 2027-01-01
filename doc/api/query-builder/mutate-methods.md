# Mutating Methods

## insert()

```js
queryBuilder = queryBuilder.insert(modelsOrObjects, returning, returningOptions);
```

Creates an insert query.

The inserted objects are validated against the model's [jsonSchema](/api/model/static-properties.html#static-jsonschema). If validation fails
the Promise is rejected with a [ValidationError](/api/types/#class-validationerror). Values given as [raw](/api/objection/#raw), [val](/api/objection/#val), subqueries and other query properties aren't validated, but they do count as present for the `required` properties of the schema.

NOTE: The return value of the insert query _only_ contains the properties given to the insert
method plus the identifier. This is because we don't make an additional fetch query after
the insert. On postgres and SQLite you can chain [returning('\*')](/api/query-builder/find-methods.html#returning) to the query to get all
properties - see [this recipe](/recipes/returning-tricks.html) for some examples. If you use
`returning(['only', 'some', 'props'])` note that the result object will still contain the input properties
**plus** the properties listed in `returning`. On other databases you can use the [insertAndFetch](/api/query-builder/mutate-methods.html#insertandfetch) method.

An empty array inserts nothing: the query resolves to an empty array.

Batch inserts work on all databases. Postgres, SQL Server and SQLite return the
ids of all inserted rows. On SQLite, an insert of rows without an id reads the ids with
`returning`, which needs SQLite 3.35 or newer: without it, SQLite gives the rowid, which is the
id only for an `integer primary key`. SQLite has no `DEFAULT` in the values of an insert, so
since 5.14, rows that don't all have the same columns are inserted in one statement for each set
of columns, so that the columns a row leaves out get their defaults. The models come back in the
order you gave them, each with the id of its row, but the ids follow the statements: in
`[{ name: 'a' }, { name: 'b', age: 3 }, { name: 'c' }]`, `c` gets id 2 and `b` id 3. MySQL only
returns the id of the first row, so objection computes the other ids. InnoDB gives the rows of
one multi-row insert consecutive ids, `@@auto_increment_increment` apart, also when the number
of nodes of a Galera cluster changes (since 5.18) or a MySQL group is switched to multi-primary
mode (since 5.18.1). On MySQL:

- Set the id of either all rows or none of them. A batch where only some rows have an id
  fails before anything is inserted, because the ids of the other rows can't be known.
- With `onConflict()`, rows can be skipped or updated, so the ids aren't set.

See [Batch inserts](/fork/mysql.md#batch-inserts).

##### Arguments

| Argument        | Type                                                                                                           | Description       |
| --------------- | -------------------------------------------------------------------------------------------------------------- | ----------------- |
| modelsOrObjects | Object&nbsp;&#124;&nbsp;[Model](/api/model/)&nbsp;&#124;&nbsp;Object[]&nbsp;&#124;&nbsp;[Model](/api/model/)[] | Objects to insert |
| returning       | string&nbsp;&#124;&nbsp;string[]                                                                               | Optional. The columns to return, as in knex: `insert(movie, '*')` is `insert(movie).returning('*')`. See [returning()](/api/query-builder/find-methods.html#returning) |
| returningOptions | Object                                                                                                        | Optional. The options of [returning()](/api/query-builder/find-methods.html#returning) |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const iris = await Person.query().insert({
  name: 'Iris Vale',
  birthDate: '1988-04-14'
});

console.log(iris.id);
```

Batch insert:

```js
const actors = await Movie.relatedQuery('actors')
  .for(1)
  .insert([
    { name: 'Iris Vale' },
    { name: 'Kai Moss' }
  ]);

console.log(actors[0].name);
console.log(actors[1].name);
```

You can also give raw expressions and subqueries as values like this:

```js
const { raw } = require('objection');

await Movie.query().insert({
  runtimeMinutes: Movie.query().avg('runtimeMinutes'),
  title: raw('upper(?)', ['low tide'])
});
```

A query, `raw()` or a function can only be the value of a property. Given as
the whole object to insert, they throw, like in `patch()`, `update()` and the
graph methods. To insert the rows of a query (`INSERT ... SELECT`), use
[insertSelect()](#insertselect).

Fields marked as `extras` for many-to-many relations in [relationMappings](/api/model/static-properties.html#static-relationmappings) are automatically
written to the join table instead of the target table. The `characterName` field in the following example is written
to the join table if the `extra` array of the relation mapping contains the string `'characterName'`. See [this recipe](/recipes/extra-properties.html) for more info.

```js
const iris = await Movie.relatedQuery('actors')
  .for(1)
  .insert({
    name: 'Iris Vale',
    characterName: 'Wren'
  });

console.log(iris.characterName);
```

## insertAndFetch()

```js
queryBuilder = queryBuilder.insertAndFetch(modelsOrObjects);
```

Just like [insert](/api/query-builder/mutate-methods.html#insert) but also fetches the item afterwards.

On PostgreSQL, the insert reads the rows back itself, with `returning *`, so there's no second query: about half the time of a call on a local server. It keeps the find query after the insert when the find query would do something that `returning` doesn't: when the model class has a `$afterFind()`, `afterFind` or `beforeFind` hook, the query or its context has a `runBefore()`, `runAfter()` or `onBuild()` hook, its query builder adds one, or the query has `onConflict()`, its own `returning()`, `castTo()` or eager loading. On SQLite, MySQL and MariaDB, the find query always runs. See [AndFetch in one statement](/fork/performance.md#what-is-faster).

On postgres and SQLite you can also chain [returning('\*')](/api/query-builder/find-methods.html#returning) to the normal insert query. See [this recipe](/recipes/returning-tricks.html) for some examples.

##### Arguments

| Argument        | Type                                                                                                           | Description       |
| --------------- | -------------------------------------------------------------------------------------------------------------- | ----------------- |
| modelsOrObjects | Object&nbsp;&#124;&nbsp;[Model](/api/model/)&nbsp;&#124;&nbsp;Object[]&nbsp;&#124;&nbsp;[Model](/api/model/)[] | Objects to insert |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## insertSelect()

```js
queryBuilder = queryBuilder.insertSelect(columns, query);
```

Inserts the rows of a query in one statement, `insert into table (columns) select ...`, and resolves to the number of inserted rows. The rows don't pass through Node: the database copies them.

```js
const { raw } = require('objection');

// A copy of every movie from before 1990, released 30 years later.
const count = await Movie.query().insertSelect(
  ['title', 'releaseYear'],
  Movie.query()
    .select('title', raw('?? + 30', ['releaseYear']))
    .where('releaseYear', '<', 1990)
);
```

The SQL on MySQL:

```sql
insert into `movies` (`title`, `releaseYear`) select `title`, `releaseYear` + 30 from `movies` where `releaseYear` < ?
```

- `columns` are the column names of the table, as in `select()` and `where()`, in the order of the query's selects. They are escaped as identifiers, and the values of the query are bound, never written into the SQL.
- The query can be a query builder of any model, a knex query builder, or a `raw()`. Copy into another model's table with that model, like `ArchivedMovie.query().insertSelect(...)`, or into any table with [tableName()](/api/query-builder/other-methods.html#tablename).
- It runs no hooks, `$beforeInsert()` or static `beforeInsert()`, and no validation, and makes no models, since the rows never become objects. Write what the hooks would set, like timestamps, in the query.
- It resolves to the number of inserted rows on MySQL, MariaDB, Postgres and SQLite, also with `returning()` on Postgres. [throwIfNotFound()](/api/query-builder/other-methods.html#throwifnotfound) throws when the query found no rows. knex keeps no count for SQL Server and Oracle, where it resolves to `undefined`.
- It works on a query of the table, like `Movie.query()`. On `$query()` and relation queries, whose inserts set the keys of the relation, it throws, and so it does with `from()`, `table()` or `into()`, which would replace its column list.

##### Arguments

| Argument | Type                                                                                       | Description                                             |
| -------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| columns  | string[]                                                                                   | The columns to insert into, in the order of the selects |
| query    | [QueryBuilder](/api/query-builder/)&nbsp;&#124;&nbsp;knex query builder&nbsp;&#124;&nbsp;[raw()](/api/objection/#raw) | The query of the rows to insert                         |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## insertGraph()

```js
queryBuilder = queryBuilder.insertGraph(graph, options);
```

See the [section about graph inserts](/guide/query-examples.html#graph-inserts).


`insertGraph()` and [upsertGraph()](#upsertgraph) can't be combined with [onConflict()](#onconflict), [ignore()](#ignore) or [merge()](#merge), and throw if they are: the inserts of the graph are separate queries that these don't reach. Use `insert().onConflict()` for upserts of single rows.
##### Arguments

| Argument | Type                                                                                                           | Description       |
| -------- | -------------------------------------------------------------------------------------------------------------- | ----------------- |
| graph    | Object&nbsp;&#124;&nbsp;[Model](/api/model/)&nbsp;&#124;&nbsp;Object[]&nbsp;&#124;&nbsp;[Model](/api/model/)[] | Objects to insert |
| options  | [InsertGraphOptions](/api/types/#type-insertgraphoptions)                                                      | Optional options. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## insertGraphAndFetch()

Exactly like [insertGraph](/api/query-builder/mutate-methods.html#insertgraph) but also fetches the graph from the db after insert. Note that on postgres, you can simply chain [returning('\*')](/api/query-builder/find-methods.html#returning) to the normal `insertGraph` query to get the same result without additional queries.

For an array, the models come back in the order of the array.

## patch()

```js
queryBuilder = queryBuilder.patch(modelOrObject, returning, returningOptions);
```

Creates a patch query.

The patch object is validated against the model's [jsonSchema](/api/model/static-properties.html#static-jsonschema) (if one is defined) _but_ the `required` property of the [jsonSchema](/api/model/static-properties.html#static-jsonschema) is ignored. This way the properties in the patch object are still validated but an error isn't thrown if the patch object doesn't contain all required properties.

If validation fails the Promise is rejected with a [ValidationError](/api/types/#class-validationerror).

The return value of the query will be the number of affected rows. If you want to update a single row and retrieve the updated row as a result, you may want to use the [patchAndFetchById](/api/query-builder/mutate-methods.html#patchandfetchbyid) method or _take a look at [this recipe](/recipes/returning-tricks.html) if you're using Postgres_.

::: tip
This generates an SQL `update` query. While there's also the [update](/api/query-builder/mutate-methods.html#update) method, `patch` is what you want to use most of the time for updates. Read both methods' documentation carefully. If unsure or hate reading, use `patch` to update stuff :smile:
:::

::: warning
[raw](/api/objection/#raw), [val](/api/objection/#val), subqueries and other "query properties" in the patch object are not validated. Also fields specified using [FieldExpressions](/api/types/#type-fieldexpression) are not validated.
:::

##### Arguments

| Argument      | Type                                         | Description      |
| ------------- | -------------------------------------------- | ---------------- |
| modelOrObject | Object&nbsp;&#124;&nbsp;[Model](/api/model/) | The patch object |
| returning | string&nbsp;&#124;&nbsp;string[] | Optional. The columns to return, as in knex: `patch(data, '*')` is `patch(data).returning('*')`, and the query returns the rows in place of their number |
| returningOptions | Object | Optional. The options of [returning()](/api/query-builder/find-methods.html#returning) |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

Patching a single row:

```js
const numberOfAffectedRows = await Review.query()
  .patch({ score: 8 })
  .findById(1);

console.log(numberOfAffectedRows);
```

Patching multiple rows:

```js
const numberOfAffectedRows = await Review.query()
  .patch({ score: 5 })
  .where('score', '<', 5);
```

Increment a value atomically:

```js
const numberOfAffectedRows = await Review.query()
  .patch({ score: raw('score + 1') })
  .where('score', '<', 10);
```

Keep the old value of a column in another one. Write that one first: MySQL and MariaDB set the columns in this order, see [Updates set the columns in your order](/fork/mysql.md#updates-set-the-columns-in-your-order).

```js
await Review.query()
  .findById(1)
  .patch({ previousScore: ref('score'), score: 5 });
```

You can also give raw expressions, subqueries and `ref()` as values and [FieldExpressions](/api/types/#type-fieldexpression) as keys. Note that none of these are validated. Objection cannot know what their values will be at the time the validation is done.

```js
const { ref, raw } = require('objection');

await Movie.query().patch({
  runtimeMinutes: Movie.query().avg('runtimeMinutes'),
  // You can use knex.raw instead of `raw()` if
  // you prefer.
  title: raw('upper(?)', ['the long night']),
  'metadata:boxOffice': ref('metadata:budget'),
  // This updates a value nested deep inside a
  // json column `metadata`.
  'metadata:genres[0]': 'drama'
});
```

Field expression keys work on postgres, MySQL and [SQLite](/api/types/#on-sqlite), and throw on other databases. Only the given field changes, the rest of the JSON column is kept. If the column is `NULL`, the patch creates the object, or an array if the path starts with an index. See [JSON field expressions](/fork/mysql.md#json-field-expressions) and [Breaking changes](/fork/breaking-changes.md#patching-a-field-of-a-null-json-column-creates-the-object).

A patch can have joins, which limit it to the rows that they match:

::: code-group

```js [String]
// Removes the mentor of the people who acted in Paper Moons.
await Person.query()
  .patch({ mentorId: null })
  .joinRelated('actedIn')
  .where('actedIn.title', 'Paper Moons');
```

```js [Object]
// Removes the mentor of the people who acted in Paper Moons.
await Person.query()
  .patch({ mentorId: null })
  .joinRelated({ actedIn: true })
  .where('actedIn.title', 'Paper Moons');
```

:::

MySQL and MariaDB compile the joins into the update, with the columns that it sets qualified by the table. On the other databases, whose updates can't have joins, the rows are filtered by their ids in a subquery that has the joins and the where clauses, so the model needs an [idColumn](/api/model/static-properties.html#static-idcolumn).

The values can read the joined tables:

::: code-group

```js [String]
// The director of The Long Night becomes the mentor of its actors.
await Person.query()
  .patch({ mentorId: ref('actedIn.directorId') })
  .joinRelated('actedIn')
  .where('actedIn.title', 'The Long Night');
```

```js [Object]
// The director of The Long Night becomes the mentor of its actors.
await Person.query()
  .patch({ mentorId: ref('actedIn.directorId') })
  .joinRelated({ actedIn: true })
  .where('actedIn.title', 'The Long Night');
```

:::

On the databases without joins in updates, each such value is read from a query of the updated row with the joins: `set "mentorId" = (select "actedIn"."directorId" from "people" as "objection_joined_row" inner join ... where ... and "objection_joined_row"."id" = "people"."id" limit 1)`. When the joins match a row several times, it gets the value of one of them, as on MySQL.

A patch through a many-to-many relation, like `movie.$relatedQuery('actors').patch()`, has its joins in the subquery that finds the rows on every database, so its values can't read the joined tables. Give it a subquery instead, like `Person.relatedQuery('agency').select('name')`.

## patchAndFetchById()

```js
queryBuilder = queryBuilder.patchAndFetchById(id, modelOrObject);
```

Just like [patch](/api/query-builder/mutate-methods.html#patch) for a single item, but also fetches the updated row from the database afterwards.

On PostgreSQL, the update reads the row back itself, with `returning *`, so there's no second query. The find query after the update stays when the query has a `select()`, and in the cases listed in [insertAndFetch()](#insertandfetch). The same goes for `patchAndFetch()`, `updateAndFetchById()` and `updateAndFetch()`.

It resolves to `undefined` when no row matches the query, so nothing was updated. A patch can change the id of the row, or move it out of the relation, like `person.$relatedQuery('mentees').patchAndFetchById(5, { mentorId: 7 })`: the query still resolves to the updated row, since 5.20.0 on every database. Only a new id that the database computes, like `raw('id + 1')`, can't be read back, except on PostgreSQL.

With an empty patch, like `patchAndFetchById(1, {})`, nothing is written, and the unchanged model is returned if a row matches the query, or `undefined` if none does.

##### Arguments

| Argument      | Type                                         | Description                                               |
| ------------- | -------------------------------------------- | --------------------------------------------------------- |
| id            | any                                          | Identifier of the item to update. Can be a composite key. |
| modelOrObject | Object&nbsp;&#124;&nbsp;[Model](/api/model/) | The patch object                                          |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

The fetch selects what the query selects, and the returned model also has the values of the patch:

```js
// select `id`, `name` from `people` where `people`.`id` = 1
const person = await Person.query().patchAndFetchById(1, { birthDate: '1970-03-02' }).select('id', 'name');
// { birthDate: '1970-03-02', id: 1, name: 'Ada Brook' }
```

```js
const updatedPerson = await Person.query().patchAndFetchById(1, { birthDate: '1970-03-02' });

console.log(updatedPerson.name);
```

## patchAndFetch()

```js
queryBuilder = queryBuilder.patchAndFetch(modelOrObject);
```

Just like [patchAndFetchById](/api/query-builder/mutate-methods.html#patchandfetchbyid) but can be used in an instance [\$query](/api/model/instance-methods.html#query) without the need to specify the id.

##### Arguments

| Argument      | Type                                         | Description      |
| ------------- | -------------------------------------------- | ---------------- |
| modelOrObject | Object&nbsp;&#124;&nbsp;[Model](/api/model/) | The patch object |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const ada = await Person.query().findOne({ name: 'Ada Brook' });
const updatedAda = await ada.$query().patchAndFetch({ birthDate: '1970-03-02' });

console.log(updatedAda.name);
```

## patchMany()

```js
queryBuilder = queryBuilder.patchMany(rows, options);
```

Updates each row of a list by its id, with the values of that row, in one statement, and returns how many rows it found. Use it when each row gets different values, like the new prices of a list of products. [patch()](/api/query-builder/mutate-methods.html#patch) gives all the rows it finds the same values.

```js
const numberOfUpdatedRows = await Movie.query().patchMany([
  { id: 1, runtimeMinutes: 131 },
  { id: 2, title: 'Northern Lights (restored)', runtimeMinutes: 104 },
  { id: 3, releaseYear: 2022 },
]);

console.log(numberOfUpdatedRows); // 3
```

Every value is bound, and each column gets a `case` of the ids of the rows that set it:

```sql
-- MySQL and MariaDB
update `movies` set
  `runtimeMinutes` = case `id` when ? then ? when ? then ? else `runtimeMinutes` end,
  `title` = case `id` when ? then ? else `title` end,
  `releaseYear` = case `id` when ? then ? else `releaseYear` end
where `movies`.`id` in (?, ?, ?)
```

Postgres and SQLite get the same statement, with their quotes. A column that a row leaves out keeps its value, through the `else`: above, The Long Night keeps its title.

What it does with the rows:

- Each row needs its id, all the columns of a composite id, and no two rows may have the same id. Otherwise the query rejects with a [ValidationError](/api/types/#class-validationerror) before any hook runs. Two ids that the database takes as equal are the same id, like `us` and `US` with the default collations of MySQL and MariaDB, a UUID in upper and lower case on PostgreSQL, or `'2026-01-02'` and the `Date` of that day in a composite id. When a list has ids that could be equal, one more query asks the database.
- Each row is validated like the object of `patch()`: against the [jsonSchema](/api/model/static-properties.html#static-jsonschema), without its `required` properties. [updateMany()](#updatemany) validates them with the `required` properties, like `update()`. The id only finds the row, so a schema with `additionalProperties: false` doesn't have to list it. If a row fails, nothing is written.
- `$beforeUpdate()` and `$afterUpdate()` run for every row, with `opt.patch` set, as for `patch()`. What `$beforeUpdate()` sets, like an `updatedAt`, is written too. The static `beforeUpdate()` and `afterUpdate()` hooks run once, with the rows in `inputItems`, and `asFindQuery()` finds the rows of the list.
- The values can be [raw](/api/objection/#raw), [ref](/api/objection/#ref) and other query properties, and the keys [FieldExpressions](/api/types/#type-fieldexpression) on postgres, MySQL and MariaDB, all per row. JSON columns take objects and arrays.
- The id filter is a where clause of its own, so the query's other where clauses still apply: `Movie.query().where('studioId', studioId).patchMany(rows)` only updates the rows of that studio, also when the query has an `orWhere()`.
- An empty list, or rows with only their ids, resolve to `0` without a statement.

It returns the number of rows the statement found, also those whose values were already stored, and not rows whose ids aren't in the table. MySQL itself counts only the changed rows, but the `mysql2` and `mariadb` drivers turn on its `FOUND_ROWS` flag, which counts the rows found. A `mysql2` connection with `flags: ['-FOUND_ROWS']` gets the number of changed rows.

A long list is written in batches of 500 rows, one statement each. Each statement compares every row it updates with the ids of its `case`, so large statements get slow: patching 10,000 rows took 3.2 seconds on postgres in statements of 5,000 rows, and 0.17 seconds in statements of 500. The `batchSize` option sets another size. The batches run in the transaction of the query, so run it in a [transaction](/guide/transactions.html) to write all of them or none:

```js
await Movie.transaction(async (trx) => {
  await Movie.query(trx).patchMany(rows, { batchSize: 200 });
});
```

`patchMany()` only works on the query of a table, like `Movie.query()`. It throws on [\$query()](/api/model/instance-methods.html#query) and relation queries, and with joins, `limit()` or `offset()`: it picks the rows by their ids. Use `whereExists()` to update only the rows that have related rows.

##### Arguments

| Argument | Type | Description |
| --- | --- | --- |
| rows | Array&lt;Object&nbsp;&#124;&nbsp;[Model](/api/model/)&gt; | The rows, each with its id and the values to set |
| options | Object | `batchSize`: the most rows one statement writes, 500 by default |

##### Return value

| Type | Description |
| --- | --- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. It resolves to the number of rows found. |

## update()

```js
queryBuilder = queryBuilder.update(modelOrObject, returning, returningOptions);
```

Creates an update query.

The update object is validated against the model's [jsonSchema](/api/model/static-properties.html#static-jsonschema). If validation fails the Promise is rejected with a [ValidationError](/api/types/#class-validationerror).

Use `update` if you update the whole row with all its columns. Otherwise, using the [patch](/api/query-builder/mutate-methods.html#patch) method is recommended. When `update` method is used, the validation respects the schema's `required` properties and throws a [ValidationError](/api/types/#class-validationerror) if any of them are missing. [patch](/api/query-builder/mutate-methods.html#patch) ignores the `required` properties and only validates the ones that are found.

The return value of the query will be the number of affected rows. If you want to update a single row and retrieve the updated row as a result, you may want to use the [updateAndFetchById](/api/query-builder/mutate-methods.html#updateandfetchbyid) method or _take a look at [this recipe](/recipes/returning-tricks.html) if you're using Postgres_.

##### Arguments

| Argument      | Type                                         | Description       |
| ------------- | -------------------------------------------- | ----------------- |
| modelOrObject | Object&nbsp;&#124;&nbsp;[Model](/api/model/) | The update object |
| returning | string&nbsp;&#124;&nbsp;string[] | Optional. The columns to return, as in knex: `update(data, '*')` is `update(data).returning('*')`, and the query returns the rows in place of their number |
| returningOptions | Object | Optional. The options of [returning()](/api/query-builder/find-methods.html#returning) |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const numberOfAffectedRows = await Person.query()
  .update({ name: 'Ada Brook', birthDate: '1970-03-02', mentorId: null })
  .where('id', 1);

console.log(numberOfAffectedRows);
```

You can also give raw expressions, subqueries and `ref()` as values like this:

```js
const { raw, ref } = require('objection');

await Movie.query().update({
  title: raw('upper(?)', ['the long night']),
  releaseYear: 2024,
  runtimeMinutes: Movie.query().avg('runtimeMinutes'),
  studioId: ref('studioId') // same as knex.raw('??', ['studioId'])
});
```

Updating single value inside json column and referring attributes inside json columns (postgres, MySQL and SQLite) etc.:

```js
await Person.query()
  .update({
    name: ref('contact:email').castText(),
    'contact:phone': '555-0101'
  })
  .where('id', 1);
```

## updateAndFetchById()

```js
queryBuilder = queryBuilder.updateAndFetchById(id, modelOrObject);
```

Just like [update](/api/query-builder/mutate-methods.html#update) for a single item, but also fetches the updated row from the database afterwards.

##### Arguments

| Argument      | Type                                         | Description                                               |
| ------------- | -------------------------------------------- | --------------------------------------------------------- |
| id            | any                                          | Identifier of the item to update. Can be a composite key. |
| modelOrObject | Object&nbsp;&#124;&nbsp;[Model](/api/model/) | The update object                                         |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const updatedPerson = await Person.query().updateAndFetchById(1, person);

console.log(updatedPerson.name);
```

## updateAndFetch()

```js
queryBuilder = queryBuilder.updateAndFetch(modelOrObject);
```

Just like [updateAndFetchById](/api/query-builder/mutate-methods.html#updateandfetchbyid) but can be used in an instance [\$query](/api/model/instance-methods.html#query) without the need to specify the id.

##### Arguments

| Argument      | Type                                         | Description       |
| ------------- | -------------------------------------------- | ----------------- |
| modelOrObject | Object&nbsp;&#124;&nbsp;[Model](/api/model/) | The update object |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const ada = await Person.query().findOne({ name: 'Ada Brook' });
const updatedAda = await ada.$query().updateAndFetch({ name: 'Ada Brook', birthDate: '1970-03-02' });

console.log(updatedAda.name);
```

## updateMany()

```js
queryBuilder = queryBuilder.updateMany(rows, options);
```

Like [patchMany()](#patchmany), but each row is validated like the object of [update()](/api/query-builder/mutate-methods.html#update): with the `required` properties of the [jsonSchema](/api/model/static-properties.html#static-jsonschema). `$beforeUpdate()` and `$afterUpdate()` get `opt.patch` unset. A column that a row leaves out still keeps its value: unlike its name, it doesn't replace the whole row.

```js
await Movie.query().updateMany([
  { id: 1, title: 'The Long Night', runtimeMinutes: 131 },
  { id: 2, title: 'Northern Lights', runtimeMinutes: 104 },
]);
```

##### Arguments

| Argument | Type | Description |
| --- | --- | --- |
| rows | Array&lt;Object&nbsp;&#124;&nbsp;[Model](/api/model/)&gt; | The rows, each with its id and the values to set |
| options | Object | `batchSize`: the most rows one statement writes, 500 by default |

##### Return value

| Type | Description |
| --- | --- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. It resolves to the number of rows found. |

## upsertGraph()

```js
queryBuilder = queryBuilder.upsertGraph(graph, options);
```

See the [section about graph upserts](/guide/query-examples.html#graph-upserts). To delete or unrelate one row whatever the options say, mark it with `'#delete': true` or `'#unrelate': true`, see [deleting or unrelating one row](/guide/query-examples.html#deleting-or-unrelating-one-row).

::: warning
WARNING!

Before you start using `upsertGraph` beware that it's not the silver bullet it seems to be. If you start using it because it seems to provide a "mongodb API" for a relational database, you are using it for a wrong reason!

Our suggestion is to first try to write any code without it and only use `upsertGraph` if it saves you **a lot** of code and makes things simpler. Over time you'll learn where `upsertGraph` helps and where it makes things more complicated. Don't use it by default for everything. You can search through the objection issues to see what kind of problems `upsertGraph` can cause if used too much.

For simple things `upsertGraph` calls are easy to understand and remain readable. When you start passing it a bunch of options it becomes increasingly difficult for other developers (and even yourself) to understand.

It's also really easy to create a server that doesn't work well with multiple users by overusing `upsertGraph`. That's because you can easily get into a situation where you override other user's changes if you always upsert large graphs at a time. Always try to update the minimum amount of rows and columns and you'll save yourself a lot of trouble in the long run.
:::

##### Arguments

| Argument | Type                                                                                                           | Description       |
| -------- | -------------------------------------------------------------------------------------------------------------- | ----------------- |
| graph    | Object&nbsp;&#124;&nbsp;[Model](/api/model/)&nbsp;&#124;&nbsp;Object[]&nbsp;&#124;&nbsp;[Model](/api/model/)[] | Objects to upsert |
| options  | [UpsertGraphOptions](/api/types/#type-upsertgraphoptions)                                                      | Optional options. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## upsertGraphAndFetch()

Exactly like [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) but also fetches the graph from the db after the upsert operation.

For an array, the models come back in the order of the array.

## delete()

```js
queryBuilder = queryBuilder.delete();
```

Creates a delete query.

The return value of the query will be the number of deleted rows. With [returning()](/api/query-builder/find-methods.html#returning), it's the deleted rows as models instead, on Postgres, SQLite 3.35 or newer, and MariaDB with knex's `mariadb` client. See [this recipe](/recipes/returning-tricks.html).

Also see [deleteById](/api/query-builder/mutate-methods.html#deletebyid).

`limit()`, `offset()` and `orderBy()` pick the rows that a delete or an update changes, like they pick the rows of a find. Where the database has no such clauses in writes, the rows are filtered by their ids in a subquery that has them. [page](/api/query-builder/other-methods.html#page) and [range](/api/query-builder/other-methods.html#range) throw in writes, as they count the rows of a find. See [Updates and deletes with a limit or an offset](/fork/knex.md#updates-and-deletes-with-a-limit-or-an-offset).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const numberOfDeletedRows = await Person.query()
  .delete()
  .where('birthDate', '<', '1900-01-01');

console.log('removed', numberOfDeletedRows, 'people');
```

You can always use subqueries and all query building methods with `delete` queries, just like with every query in objection, joins too:

::: code-group

```js [String]
// This query deletes all people that directed a movie titled "Paper Moons".
await Person.query().delete().joinRelated('directedMovies').where('directedMovies.title', 'Paper Moons');
```

```js [Object]
// This query deletes all people that directed a movie titled "Paper Moons".
await Person.query()
  .delete()
  .joinRelated({ directedMovies: true })
  .where('directedMovies.title', 'Paper Moons');
```

:::

SQLite can't compile a delete with joins, so there the rows are filtered by their ids in a subquery that has the joins and the where clauses, and the model needs an [idColumn](/api/model/static-properties.html#static-idcolumn). The same queries written with subqueries:

::: code-group

```js [String]
// This query deletes all people that directed a movie titled "Paper Moons".
await Person.query()
  .delete()
  .whereIn(
    'id',
    Person.query()
      .select('people.id')
      .joinRelated('directedMovies')
      .where('directedMovies.title', 'Paper Moons')
  );

// This is another way to implement the same query.
await Person.query()
  .delete()
  .whereExists(Person.relatedQuery('directedMovies').where('directedMovies.title', 'Paper Moons'));
```

```js [Object]
// This query deletes all people that directed a movie titled "Paper Moons".
await Person.query()
  .delete()
  .whereIn(
    'id',
    Person.query()
      .select('people.id')
      .joinRelated({ directedMovies: true })
      .where('directedMovies.title', 'Paper Moons')
  );

// This is another way to implement the same query.
await Person.query()
  .delete()
  .whereExists(Person.relatedQuery('directedMovies').where('directedMovies.title', 'Paper Moons'));
```

:::

Delete can of course be used with [\$relatedQuery](/api/model/instance-methods.html#relatedquery) and [\$query](/api/model/instance-methods.html#query) too.

```js
const movie = await Movie.query().findById(1);

// Delete all reviews but the ones that score 9 or 10 of a movie.
await movie
  .$relatedQuery('reviews')
  .delete()
  .whereNotIn('score', [9, 10]);

// Delete all reviews of a movie.
await movie.$relatedQuery('reviews').delete();
```

The where clauses you add are wrapped in parentheses, so an `orWhere()` can't delete the rows of other owners. See [Breaking changes](/fork/breaking-changes.md#orwhere-no-longer-escapes-the-conditions-objection-adds).

## del()

```js
queryBuilder = queryBuilder.del();
```

The same as [delete](/api/query-builder/mutate-methods.html#delete).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## using()

```js
await Person.query()
  .delete()
  .using('movies')
  .where('movies.directorId', ref('people.id'))
  .where('movies.title', 'Paper Moons');
```

postgres only. The tables a delete query can refer to: `delete from "people" using "movies" where ...`. On other databases it throws. See [knex documentation](https://knexjs.org/guide/query-builder.html#using) and [knex methods](/fork/knex.md#new-methods).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## deleteById()

```js
queryBuilder = queryBuilder.deleteById(id);
```

Deletes an item by id.

The return value of the query will be the number of deleted rows. If you're using Postgres, or MariaDB 10.5 or newer with knex's `mariadb` client, and want to get the deleted rows, _take a look at [this recipe](/recipes/returning-tricks.html)_.

##### Arguments

| Argument | Type                       | Description                                                                                                |
| -------- | -------------------------- | ---------------------------------------------------------------------------------------------------------- |
| id       | any&nbsp;&#124;&nbsp;any[] | The id. Array for composite keys. This method doesn't accept multiple identifiers! See the examples below. `undefined` or `null`, or a part of a composite id that is, throws before any hook runs. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const numberOfDeletedRows = await Person.query().deleteById(1);

console.log('removed', numberOfDeletedRows, 'people');
```

Delete single item with a composite key:

```js
class MovieActor extends Model {
  static tableName = 'movie_actors';
  static idColumn = ['movieId', 'personId'];
}

const numberOfDeletedRows = await MovieActor.query().deleteById([1, 2]);

console.log('removed', numberOfDeletedRows, 'actors');
```

## relate()

```js
queryBuilder = queryBuilder.relate(ids);
```

Relate (attach) an existing item to another item through a relation.

This method doesn't create a new item but only updates the foreign keys. In
the case of a many-to-many relation, creates a join row to the join table.

For HasMany and ManyToMany relations, several items can be related at once by giving an array of identifiers. A ManyToMany relation can relate items to several owners at once only on postgres, and only when they are given as models or ids, not as a query.

A `where()`, and the [filters()](/api/query-builder/other-methods.md#filters) of the related model class, choose the items that are related: `relate(ids).where('studioId', 1)` relates the ones of studio 1. They are looked up in a query before the write, for HasMany relations in the write itself.

The return value of the query is the number of related items. With `onConflict().ignore()` on a ManyToMany relation, it also counts the ones that were related already.

##### Arguments

| Argument | Type                                                                          | Description                             |
| -------- | ----------------------------------------------------------------------------- | --------------------------------------- |
| ids      | number&nbsp;&#124;&nbsp;string&nbsp;&#124;&nbsp;Array&nbsp;&#124;&nbsp;Object | Identifier(s) of the model(s) to relate |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

In the following example we relate an actor to a movie. In this example the relation between `Person` and `Movie` is a many-to-many relation but `relate` also works for all other relation types.

```js
const actor = await Person.query().findById(5);
```

```sql
select "people".* from "people" where "people"."id" = 5
```

```js
const movie = await Movie.query().findById(2);
```

```sql
select "movies".* from "movies" where "movies"."id" = 2
```

```js
await actor.$relatedQuery('actedIn').relate(movie);
```

```sql
insert into "movie_actors" ("movieId", "personId") values (2, 5) returning "movieId"
```

You can also pass the id `2` directly to `relate` instead of passing a model instance. A more objectiony way of doing this would be to utilize the static [relatedQuery](/api/model/static-methods.html#static-relatedquery) method:

```js
await Person.relatedQuery('actedIn')
  .for(5)
  .relate(2);
```

```sql
insert into "movie_actors" ("movieId", "personId") values (2, 5) returning "movieId"
```

The next example relates three movies to the first person whose name is Theo Grant.

```js
await Person.relatedQuery('actedIn')
  .for(
    Person.query()
      .where('name', 'Theo Grant')
      .limit(1)
  )
  .relate([1, 2, 3]);
```

The `relate` method returns the amount of affected rows.

```js
const numRelatedRows = await Person.relatedQuery('actedIn')
  .for(5)
  .relate(1);

console.log('movie 1 is now related to person 5 through `actedIn` relation');
```

Relate multiple:

```js
const numRelatedRows = await Person.relatedQuery('actedIn')
  .for(4)
  .relate([1, 2, 3]);

console.log(`${numRelatedRows} rows were related`);
```

Composite key can either be provided as an array of identifiers or using an object like this:

```js
const numRelatedRows = await Person.relatedQuery('actedIn')
  .for(4)
  .relate({ foo: 50, bar: 20, baz: 10 });

console.log(`${numRelatedRows} rows were related`);
```

Fields marked as [extras](/api/types/#type-relationthrough) for many-to-many relations in [relationMappings](/api/model/static-properties.html#static-relationmappings) are automatically written to the join table. The `characterName` field in the following example is written to the join table if the `extra` array of the relation mapping contains the string `'characterName'`.

```js
const numRelatedRows = await Movie.relatedQuery('actors')
  .for(2)
  .relate({
    id: 5,
    characterName: 'Ilse'
  });

console.log(`${numRelatedRows} rows were related`);
```

## unrelate()

```js
queryBuilder = queryBuilder.unrelate();
```

Remove (detach) a connection between two items.

Doesn't delete the items. Only removes the connection. For ManyToMany relations this
deletes the join row from the join table. For other relation types this sets the
join columns to null.

With a composite key, all its columns are set to null, except the ones that are part of the id of the row. So a movie that belongs to a studio by `['movies.studioId', 'movies.tenantId']` loses its `tenantId` too when the id of a movie is only `id`, and with a `NOT NULL` `tenantId` the query fails. Name the columns to clear in the relation, with [setNull](/recipes/composite-keys.md#a-tenant-in-the-foreign-keys). The same goes for the relations that [upsertGraph](/api/query-builder/mutate-methods.md#upsertgraph) removes.

Note that, unlike for `relate`, you shouldn't pass arguments for the `unrelate` method.
Use `unrelate` like `delete` and filter the rows using the returned query builder.

`limit()`, `offset()` and `orderBy()` pick the rows to unrelate, like they pick the rows of a find. For many owners, as in `relatedQuery().for([1, 2])`, they pick from the rows of all of them. Join rows of a many-to-many relation are picked by the ids of the owner and the related row, so two join rows with the same ids are both deleted.

In the filters of a belongs-to-one relation, the related table has the name of the relation: `movie.$relatedQuery('director').unrelate().where('director.name', 'Ann')`, not `people.name`.

The return value of the query is the number of affected items.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const actor = await Person.query().findById(3);
```

```sql
select "people".* from "people" where "people"."id" = 3
```

```js
await actor
  .$relatedQuery('actedIn')
  .unrelate()
  .where('title', 'like', 'Northern%');
```

```sql
delete from "movie_actors"
where "movie_actors"."personId" in (3)
and exists (
  select 1
  from "movies"
  where "movies"."id" = "movie_actors"."movieId"
  and "title" like 'Northern%'
)
```

The same using the static [relatedQuery](/api/model/static-methods.html#static-relatedquery) method:

```js
await Person.relatedQuery('actedIn')
  .for(3)
  .unrelate()
  .where('title', 'like', 'Northern%');
```

```sql
delete from "movie_actors"
where "movie_actors"."personId" in (3)
and exists (
  select 1
  from "movies"
  where "movies"."id" = "movie_actors"."movieId"
  and "title" like 'Northern%'
)
```

The next query removes all the movies whose title starts with Northern from Lia Park:

```js
// Note that we don't await this query. This query is not executed.
// It's a placeholder that will be used to build a subquery when
// the `relatedQuery` gets executed.
const lia = Person.query().findOne({
  name: 'Lia Park',
  birthDate: '1992-11-05'
});

await Person.relatedQuery('actedIn')
  .for(lia)
  .unrelate()
  .where('title', 'like', 'Northern%');
```

```sql
delete from "movie_actors"
where "movie_actors"."personId" in (
  select "people"."id"
  from "people"
  where "name" = 'Lia Park'
  and "birthDate" = '1992-11-05'
)
and exists (
  select 1
  from "movies"
  where "movies"."id" = "movie_actors"."movieId"
  and "title" like 'Northern%'
)
```

`unrelate` returns the number of affected rows.

```js
const person = await Person.query().findById(2);

const numUnrelatedRows = await person
  .$relatedQuery('actedIn')
  .unrelate()
  .where('id', 3);

console.log(
  'movie 3 is no longer related to person 2 through `actedIn` relation'
);
```

## increment()

```js
queryBuilder = queryBuilder.increment(propertyName, amount);
queryBuilder = queryBuilder.increment({ propertyName: amount, ... });
```

Adds `amount` to a column. This is a [patch](/api/query-builder/mutate-methods.html#patch) query that sets the column to `column + amount`, so the result is the number of affected rows. Like knex's `increment()`, `amount` defaults to 1, and an object changes each of its properties by its own amount in one query.

`amount` is bound, and must be a number, a string of a decimal number (like the `DECIMAL` columns that MySQL drivers return as strings) or a BigInt. Anything else, like `null`, `NaN` or `'ten'`, rejects the query before it runs: `null` used to set the column to `NULL`. SQLite's `sqlite3` driver binds a BigInt as `NULL`, in every query, so use numbers there.

```js
await Movie.query().increment('runtimeMinutes').where('id', 1);
// update "movies" set "runtimeMinutes" = "runtimeMinutes" + 1 where "id" = 1

await Movie.query().increment({ runtimeMinutes: 5, releaseYear: 1 }).where('id', 1);
// update "movies" set "runtimeMinutes" = "runtimeMinutes" + 5, "releaseYear" = "releaseYear" + 1 where "id" = 1
```

In a query with a join, the column is always the one of the query's own table, also when a joined table has a column of the same name.

##### Arguments

| Argument     | Type                           | Description                                      |
| ------------ | ------------------------------ | ------------------------------------------------ |
| propertyName | string&nbsp;&#124;&nbsp;Object | A property, or an object of amounts by property. |
| amount       | number                         | How much to add. Defaults to 1.                  |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## decrement()

```js
queryBuilder = queryBuilder.decrement(propertyName, amount);
queryBuilder = queryBuilder.decrement({ propertyName: amount, ... });
```

Subtracts `amount` from a column, 1 by default. Like [increment](/api/query-builder/mutate-methods.html#increment), this is a patch query, and takes an object of amounts.

```js
await Movie.query().decrement('runtimeMinutes', 3).where('id', 1);
// update "movies" set "runtimeMinutes" = "runtimeMinutes" - 3 where "id" = 1
```

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## truncate()

See [knex documentation](https://knexjs.org/guide/query-builder.html#truncate)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## onConflict()

See [knex documentation](https://knexjs.org/guide/query-builder.html#onconflict)

Use `insert(...).onConflict(columns).merge()` to upsert. It works on postgres, MySQL and SQLite. On MySQL it compiles to `on duplicate key update`, and the columns don't appear in the SQL. See [Upserts](/fork/knex.md#upserts), and the recipe [upserts and bulk writes](/recipes/upserts-and-bulk-writes.md) for counters and imports.

A query has one `onConflict()`, followed by one `ignore()` or `merge()`. A second `onConflict()` throws `onConflict() can only be used once in a query.`: list all the conflict columns in one call, like `onConflict(['movieId', 'url'])`. `ignore()` or `merge()` without `onConflict()` before it, or after another one, throws too, and so does a query with an `onConflict()` that has neither.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## ignore()

See [knex documentation](https://knexjs.org/guide/query-builder.html#ignore)

`insert()` and `insertAndFetch()` still return all the input models when rows are ignored. Rows returned by the database are merged into the models by the columns passed to `onConflict()` (or the identifiers if no columns are passed), so ignored models never receive another row's values. When the database returns a key in another form than the model has it, like a `Date` for `'2026-01-01'`, a second query compares the keys in the database. Ignored models keep their input values, and an ignored model without an explicit identifier gets no `id` and isn't fetched by `insertAndFetch()`. On MySQL there is no `returning`, so objection can't tell which rows of a multi-row insert were ignored.

```js
const posters = await Poster.query()
  .insert([
    { movieId: 1, url: 'https://example.com/long-night-2.jpg' },
    { movieId: 3, url: 'https://example.com/paper-moons.jpg' }
  ])
  .onConflict('movieId')
  .ignore();

console.log(posters[0].id); // undefined, the row was ignored
console.log(posters[1].id); // the id of the inserted row (postgres and SQLite)
```

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## merge()

See [knex documentation](https://knexjs.org/guide/query-builder.html#merge)

`merge()` updates all the columns of the insert, `merge('name')` one of them, and `merge(['name', 'birthDate'])` some of them. `merge({ name: 'x' })` writes other values than the insert.

`merge()` leaves an existing row its id when the database gives the id of the insert: with `id: null`, `id: 0` on MySQL and MariaDB, or a list in which only some rows have an id. An id that your app gives is a column like the others, so `insert({ id: 7, email }).onConflict('email').merge()` changes the id of the existing row to 7. Name the columns to keep it: `merge(['name'])`.

The keys of the merge object can be [field expressions](/api/types/#type-fieldexpression), like `merge({ 'metadata:boxOffice': 98000000 })`, which keeps the other fields of the column. Use [fn.excluded()](/fork/expressions.md#fn-excluded) for the value the upsert tried to insert. See [Upserts](/fork/knex.md#upserts).

A `where()` after `merge()` chooses the rows that it updates. The other rows that exist stay as they are, and their models get no id. [filters()](/api/query-builder/other-methods.md#filters) do the same. Name the table in the condition: on PostgreSQL, a column alone is ambiguous.

```js
await Movie.query()
  .insert({ id: 1, title: 'The Long Night', runtimeMinutes: 120 })
  .onConflict('id')
  .merge(['runtimeMinutes'])
  .where('movies.releaseYear', '<', 2000);
```

MySQL and MariaDB have no `where` for an upsert, so each column gets the condition there: `` `runtimeMinutes` = if(`movies`.`releaseYear` < 2000, values(`runtimeMinutes`), `runtimeMinutes`) ``. MySQL sets the columns from left to right, so objection puts the one that the condition reads last, in any order of `merge()`. Only one of the updated columns can be in the condition, and more of them throw. On MariaDB, `returning()` can't be combined with such a condition.

The returned model gets the id of the inserted or the existing row, also when it was inserted with another id. On MySQL, that's the case when one model is inserted and its table has an `AUTO_INCREMENT` id. A multi-row upsert, or a table with another kind of id, returns models without an id when their rows existed. See [The id of a MySQL upsert](/fork/knex.md#the-id-of-a-mysql-upsert).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |
