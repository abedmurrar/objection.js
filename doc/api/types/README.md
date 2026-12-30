---
sidebar: auto
---

# Types

This page contains the documentation of all other types and classes than [Model](/api/model/) and [QueryBuilder](/api/query-builder/). There are two types of items on this page:

1. `type`: A type is just a POJO (Plain Old Javascript Object) with a set of properties.
2. `class`: A class is a JavaScript class with properties and methods.

The TypeScript-only types are listed in [TypeScript types](#typescript-types) at the end of the page.

## `type` RelationMapping

| Property     | Type                                                                                               | Description                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------ | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| relation     | function                                                                                           | The relation type. One of `Model.BelongsToOneRelation`, `Model.HasOneRelation`, `Model.HasManyRelation`, `Model.ManyToManyRelation` and `Model.HasOneThroughRelation`.                                                                                                                                                                                                                                                             |
| modelClass   | [Model](/api/model/)<br>function<br>string                                                         | Constructor of the related model class, a function that returns one, an absolute path to a module that exports one or a path relative to [modelPaths](/api/model/static-properties.html#static-modelpaths) that exports a model class.                                                                                                                                                                                             |
| join         | [RelationJoin](/api/types/#type-relationjoin)                                                      | Describes how the models are related to each other. See [RelationJoin](/api/types/#type-relationjoin).                                                                                                                                                                                                                                                                                                                             |
| modify       | function([QueryBuilder](/api/query-builder/))<br>string<br>object                                  | Optional modifier for the relation query. If specified as a function, it will be called each time before fetching the relation. If specified as a string, modifier with specified name will be applied each time when fetching the relation. If specified as an object, it will be used as an additional query parameter - e. g. passing {name: 'Ada Brook'} would additionally narrow fetched rows to the ones with the name 'Ada Brook'. |
| filter       | function([QueryBuilder](/api/query-builder/))<br>string<br>object                                  | Alias for modify.                                                                                                                                                                                                                                                                                                                                                                                                                  |
| beforeInsert | function([Model](/api/model/),&nbsp;[QueryContext](/api/query-builder/other-methods.html#context)) | Optional insert hook that is called for each inserted model instance. This function can be async.                                                                                                                                                                                                                                                                                                                                  |

In TypeScript, the types of the relation properties are inferred from the mappings when `relationMappings` has no type annotation. Wrap them in [defineRelations()](/api/objection/#definerelations) to also keep the names of `extra` columns. See [Relations inferred from `relationMappings`](/fork/typescript.html#relations-inferred-from-relationmappings).

## `type` RelationJoin

| Property | Type                                                       | Description                                                                                                                                                                                                                                                                                                                                                                                         |
| -------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| from     | string<br>[ReferenceBuilder](/api/objection/#ref)<br>Array | The relation column in the owner table. Must be given with the table name. For example `people.id`. Composite key can be specified using an array of columns e.g. `['people.a', 'people.b']`. Note that neither this nor `to` need to be foreign keys or primary keys. You can join any column to any column. You can even join nested json fields using the [ref](/api/objection/#ref) helper.  |
| to       | string<br>[ReferenceBuilder](/api/objection/#ref)<br>Array | The relation column in the related table. Must be given with the table name. For example `movies.id`. Composite key can be specified using an array of columns e.g. `['movies.a', 'movies.b']`. Note that neither this nor `from` need to be foreign keys or primary keys. You can join any column to any column. You can even join nested json fields using the [ref](/api/objection/#ref) helper. |
| setNull  | string<br>[ReferenceBuilder](/api/objection/#ref)<br>Array | The columns of a composite foreign key that removing the relation sets to null, with [unrelate](/api/query-builder/mutate-methods.md#unrelate) or [upsertGraph](/api/query-builder/mutate-methods.md#upsertgraph), like `movies.studioId` for a key of `['movies.studioId', 'movies.tenantId']`. By default, all of them that aren't part of the id of the row. Not for relations through a join table. See [a tenant in the foreign keys](/recipes/composite-keys.md#a-tenant-in-the-foreign-keys). |
| through  | [RelationThrough](/api/types/#type-relationthrough)        | Describes the join table if the models are related through one.                                                                                                                                                                                                                                                                                                                                     |

## `type` RelationThrough

| Property     | Type                                                                                               | Description                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------ | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| from         | string<br>[ReferenceBuilder](/api/objection/#ref)<br>Array                                         | The column that is joined to `from` property of the `RelationJoin`. For example `movie_actors.personId` where `movie_actors` is the join table. Composite key can be specified using an array of columns e.g. `['movie_actors.a', 'movie_actors.b']`. You can join nested json fields using the [ref](/api/objection/#ref) helper.                                                                                              |
| to           | string<br>[ReferenceBuilder](/api/objection/#ref)<br>Array                                         | The column that is joined to `to` property of the `RelationJoin`. For example `movie_actors.movieId` where `movie_actors` is the join table. Composite key can be specified using an array of columns e.g. `['movie_actors.a', 'movie_actors.b']`. You can join nested json fields using the [ref](/api/objection/#ref) helper.                                                                                                |
| modelClass   | string<br>ModelClass                                                                               | If you have a model class for the join table, you should specify it here. This is optional so you don't need to create a model class if you don't want to.                                                                                                                                                                                                                                                                           |
| extra        | string<br>string[]<br>Object                                                                       | Join table columns listed here are automatically joined to the related objects when they are fetched and automatically written to the join table instead of the related table on insert and update. The values can be aliased by providing an object `{propertyName: 'columnName', otherPropertyName: 'otherColumnName'} instead of array` See [this recipe](/recipes/extra-properties.html) for more info.                          |
| modify       | function([QueryBuilder](/api/query-builder/))<br>string<br>object                                  | Optional modifier for the join table query. If specified as a function, it will be called each time before fetching the relation. If specified as a string, modifier with specified name will be applied each time when fetching the relation. If specified as an object, it will be used as an additional query parameter - e. g. passing {credit: 'producer'} would additionally narrow fetched rows to the ones with the credit 'producer'. |
| filter       | function([QueryBuilder](/api/query-builder/))<br>string<br>object                                  | Alias for modify.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| beforeInsert | function([Model](/api/model/),&nbsp;[QueryContext](/api/query-builder/other-methods.html#context)) | Optional insert hook that is called for each inserted join table model instance. This function can be async.                                                                                                                                                                                                                                                                                                                         |

## `type` ModelOptions

| Property       | Type    | Description                                                                                                                                                                                                 |
| -------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| patch          | boolean | If `true` the json is treated as a patch and the `required` field of the json schema is ignored in the validation. This allows us to create models with a subset of required properties for patch operations. |
| skipValidation | boolean | If `true` the json schema validation is skipped                                                                                                                                                               |
| old            | object  | The old values for methods like `$beforeUpdate` and `$beforeValidate`.                                                                                                                                      |

## `type` CloneOptions

| Property | Type    | Description                    |
| -------- | ------- | ------------------------------ |
| shallow  | boolean | If `true`, relations are ignored |

## `type` ToJsonOptions

| Property | Type                | Description                                                                                                                                                                                                                                                                       |
| -------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| shallow  | boolean             | If `true`, relations are ignored. Default is `false`.                                                                                                                                                                                                                                 |
| virtuals | boolean<br>string[] | If `false`, virtual attributes are omitted from the output. Default is `true`. You can also pass an array of property names and only those virtual properties get picked. You can even pass in property/function names that are not included in the static `virtualAttributes` array. |

## `type` GraphOptions

| Property      | Type    | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| minimize      | boolean | If `true` the aliases of the joined tables and columns created by `withGraphJoined` are minimized. This is sometimes needed because of identifier length limitations of some database engines. objection throws an exception when a query exceeds the length limit. You need to use this only in those cases.                                                                                                                                                                   |
| separator     | string  | Separator between relations in nested `withGraphJoined` query. Defaults to `:`. Dot (`.`) cannot be used at the moment because of the way knex parses the identifiers.                                                                                                                                                                                                                                                                                                        |
| aliases       | Object  | Aliases for relations in a `withGraphJoined` query. Defaults to an empty object.                                                                                                                                                                                                                                                                                                                                                                                              |
| joinOperation | string  | Which join type to use `['leftJoin', 'innerJoin', 'rightJoin', ...]` or any other knex join method name. Defaults to `leftJoin`. Only applies to the relations of the `withGraphJoined()` call it's passed to.                                                                                                                                                                                                                                                                                                                                              |
| maxBatchSize  | integer | For how many parents should a relation be fetched using a single query at a time. If you set this to `1` then a separate query is used for each parent to fetch a relation. For example if you want to fetch the directed movies of 5 people, you get five queries (one for each person). Setting this to `1` will allow you to use stuff like `limit` and aggregate functions in `modifyGraph` and other graph modifiers. This can be used to replace the `naiveEager` objection 1.x had. Without it, the limit depends on the database and the key, see [defaultGraphOptions](/api/model/static-properties.md#static-defaultgraphoptions). |

## `type` UpsertGraphOptions

| Property      | Type                | Description                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| relate        | boolean<br>string[] | If `true`, relations are related instead of inserted. Relate functionality can be enabled for a subset of relations of the graph by providing a list of relation expressions. See the examples [here](/guide/query-examples.html#graph-upserts).                                                                                                                                                                  |
| unrelate      | boolean<br>string[] | If `true`, relations are unrelated instead of deleted. Unrelate functionality can be enabled for a subset of relations of the graph by providing a list of relation expressions. See the examples [here](/guide/query-examples.html#graph-upserts). The row of a `HasOneRelation` that the graph moves to another owner leaves its slot first, so that rows can swap slots with a unique key: its key is set to null without validation, if the column allows null. |
| insertMissing | boolean<br>string[] | If `true`, models that have identifiers _and_ are not found in the database, are inserted. By default this is `false` and an error is thrown. This functionality can be enabled for a subset of relations of the graph by providing a list of relation expressions. See the examples [here](/guide/query-examples.html#graph-upserts). A model with `relate` whose row another place of the graph inserts this way is related to it once it's inserted, and when several places insert the same row, the first inserts it and the others relate it. |
| update        | boolean<br>string[] | If `true`, update operations are performed instead of patch when altering existing models, affecting the way the data is validated. With update operations, all required fields need to be present in the data provided, and schema defaults fill in the properties a changed model leaves out, replacing the values in the database. Models that don't differ from the database aren't updated or validated. See [`upsertGraph()` with `update: true`](/guide/validation.html#upsertgraph-with-update-true). This functionality can be enabled for a subset of relations of the graph by providing a list of relation expressions. See the examples [here](/guide/query-examples.html#graph-upserts). |
| noInsert      | boolean<br>string[] | If `true`, no inserts are performed. Inserts can be disabled for a subset of relations of the graph by providing a list of relation expressions. Nothing is inserted or related below the models that aren't inserted, unless `#ref` references point there. See the examples [here](/guide/query-examples.html#graph-upserts).                                                                                                                                                                                               |
| noUpdate      | boolean<br>string[] | If `true`, no updates are performed. Updates can be disabled for a subset of relations of the graph by providing a list of relation expressions. See the examples [here](/guide/query-examples.html#graph-upserts). The related rows of a model that isn't updated read the keys that it has in the database, not the ones that the graph gives. |
| noDelete      | boolean<br>string[] | If `true`, no deletes are performed. Deletes can be disabled for a subset of relations of the graph by providing a list of relation expressions. See the examples [here](/guide/query-examples.html#graph-upserts).                                                                                                                                                                                               |
| noRelate      | boolean<br>string[] | If `true`, no relates are performed. Relate operations can be disabled for a subset of relations of the graph by providing a list of relation expressions. See the examples [here](/guide/query-examples.html#graph-upserts).                                                                                                                                                                                     |
| noUnrelate    | boolean<br>string[] | If `true`, no unrelate operations are performed. Unrelate operations can be disabled for a subset of relations of the graph by providing a list of relation expressions. See the examples [here](/guide/query-examples.html#graph-upserts).                                                                                                                                                                       |
| allowRefs     | boolean             | This needs to be `true` if you want to use `#ref` in your graphs. See [this section](/guide/query-examples.html#graph-inserts) for `#ref` usage examples.                                                                                                                                                                                                                                                         |
| fetchStrategy | string              | Which existing rows the graph fetches to compare itself with: `'OnlyNeeded'` (the default) fetches the columns that the graph has, `'OnlyIdentifiers'` only the ids and the relation columns, and `'Everything'` all of them. A prop that the fetched row doesn't have counts as changed, so the row is patched and its `$beforeUpdate()` runs, unless the model doesn't write it to the database, like a prop that [$formatDatabaseJson](/api/model/instance-methods.html#formatdatabasejson) leaves out. |
| insertBatchSize | integer | How many rows of a table one insert statement writes. The default is 100 on postgres, MySQL, MariaDB and SQLite, and 1 on the other databases. See [the batch size of graph inserts](/fork/mysql.md#the-batch-size-of-graph-inserts). |
| updateBatchSize | integer | How many rows of a table one update statement writes. The default is 1: a statement per changed row. Models with update hooks are always updated one at a time. See [the batch size of graph updates](/fork/mysql.md#the-batch-size-of-graph-updates), also for unique keys. |
| strict | boolean | If `true`, `upsertGraph()` throws instead of skipping what it doesn't write: an option that it doesn't take, like a misspelled one, a relation path that names no relation, and a model that no option inserts, relates or patches, like a new model that `noInsert` turns off. Nothing is written when it throws. See [strict graph writes](/guide/query-examples.md#strict-graph-writes). |

## `type` InsertGraphOptions

| Property  | Type                | Description                                                                                                                                                                                                                                              |
| --------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| relate    | boolean<br>string[] | If `true`, models with an `id` are related instead of inserted. Relate functionality can be enabled for a subset of relations of the graph by providing a list of relation expressions. See the examples [here](/guide/query-examples.html#graph-inserts). |
| allowRefs | boolean             | This needs to be `true` if you want to use `#ref` in your graphs. See [this section](/guide/query-examples.html#graph-inserts) for `#ref` usage examples.                                                                                                  |
| insertBatchSize | integer | How many rows of a table one insert statement writes. The default is 100 on postgres, MySQL, MariaDB and SQLite, and 1 on the other databases. See [the batch size of graph inserts](/fork/mysql.md#the-batch-size-of-graph-inserts). |
| strict | boolean | If `true`, `insertGraph()` throws instead of skipping what it doesn't write: an option that it doesn't take, like a misspelled one, a relation path that names no relation, and a model that no option inserts, relates or patches, like a new model that `noInsert` turns off. Nothing is written when it throws. See [strict graph writes](/guide/query-examples.md#strict-graph-writes). |

## `type` FetchGraphOptions

| Property     | Type                | Description                                                                                                                  |
| ------------ | ------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| transaction  | knex<br>Transaction | Optional transaction or knex instance for the query. This can be used to specify a transaction or even a different database. |
|  skipFetched | boolean             | If `true`, only fetch relations that don't yet exist in the object.                                                            |

## `type` TableMetadataFetchOptions

| Property | Type                | Description                                                 |
| -------- | ------------------- | ----------------------------------------------------------- |
| table    | string              | A custom table name. If not given, Model.tableName is used. |
| knex     | knex<br>Transaction | A knex instance or a transaction                            |
| force    | boolean             | If `true`, the metadata is fetched again even if it's cached. |

## `type` TableMetadataOptions

| Property | Type   | Description                                                 |
| -------- | ------ | ----------------------------------------------------------- |
| table    | string | A custom table name. If not given, Model.tableName is used. |

## `type` TableMetadata

| Property | Type     | Description                          |
| -------- | -------- | ------------------------------------ |
| columns  | string[] | Names of all the columns in a table. |

## `type` StaticHookArguments

| Property    | Type                                                | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| items       | Model[]                                             | Items for which the query was started. For example in case of an instance query `person.$query()` or `person.$relatedQuery('directedMovies')` `items` would equal `[person]`. In case of `Person.relatedQuery('directedMovies').for([ada, theo])` `items` would equal `[ada, theo]`. In many cases like `Person.query()` or `Person.query().findById(1)` this array is empty. It's only populated when the query has been explicitly started for a set of model instances.                                                                                                                     |
| inputItems  | Model[]                                             | Items that were passed as an input for the query. For example in case of `Person.query().insert(person)` or `Person.query().patch(person)` `inputItems` would equal `[person]`.                                                                                                                                                                                                                                                                                                                                                                                                      |
| asFindQuery | ()&nbsp;=>&nbsp;[QueryBuilder](/api/query-builder/) | A function that returns a query builder that can be used to fetch the items that were/would get affected by the query being executed. Modifying this query builder doesn't affect the query being executed. For example calling `await asFindQuery().select('id')` in a `beforeDelete` hook would get you the identifiers of all the items that will get deleted by the query. This query is automatically executed inside any existing transaction. The conditions that you add to it are grouped apart from those of the query being executed, so they only narrow its rows, also with `orWhere()`. This query builder always returns an array even if the query being executed would return an object, a number or something else. Neither is the value that the query being executed was resolved with, e.g. by `cancelQuery()` or [resolve](/api/query-builder/other-methods.html#resolve), used: the returned query still fetches the rows. In the `after` hooks of a many-to-many patch with join table extras, it finds the patched rows by their ids. |
| transaction | knex<br>Transaction                                 | If the query being executed has a transaction, this property will contain it. Otherwise this holds the knex instance installed for the query. Either way, this can and should be passed to any queries executed in the static hooks.                                                                                                                                                                                                                                                                                                                                                 |
| context     | object                                              | The context of the query. See [context](/api/query-builder/other-methods.html#context).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| modelOptions | [ModelOptions](#type-modeloptions)                 | The model options of an insert, update or patch query, like `{ patch: true }` for a patch. `undefined` for other queries.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| relation    | [Relation](#class-relation)                         | If the query is for a relation, this property holds the [Relation](#class-relation) object. For example when you call `person.$relatedQuery('directedMovies')` or `Person.relatedQuery('actedIn')` the `relation` will be a relation object for directedMovies and actedIn relation of `Person` respectively.                                                                                                                                                                                                                                                                                               |
| cancelQuery | function(any)                                       | Cancels the query being executed. You can pass an arugment for the function and that value will be the result of the query.                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| result      | any[]                                               | The result of the query. Only available in `after*` hooks.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

## `type` FieldExpression

Field expressions are strings that allow you to refer to fields inside JSON columns. They work on postgres (`jsonb` columns), MySQL (`json` columns) and [SQLite](#on-sqlite) (JSON in `text` columns). On other databases they throw an error. The keys are escaped, so a key can't change the SQL. See [JSON field expression keys are escaped](/fork/breaking-changes.html#security-json-field-expression-keys-are-escaped).

Syntax: `<column reference>[:<json field reference>]`

e.g. `movies.metadata:genres[1]` would refer to value `'thriller'` in column `movies.metadata` which has
`{ genres: ['drama', 'thriller', 'mystery'] }` object stored in it.

First part `<column reference>` is compatible with column references used in knex e.g. `MyFancyTable.tributeToThBestColumnNameEver`.

Second part describes a path to an attribute inside the referred column. It is optional and it always starts with colon which follows directly with first path element. e.g. `Table.jsonObjectColumnName:jsonFieldName` or `Table.jsonArrayColumn:[321]`.

Syntax supports `[<key or index>]` and `.<key or index>` flavors of reference to json keys / array indexes:

e.g. on postgres both `Table.myColumn:[1][3]` and `Table.myColumn:1.3` would access correctly both of the following objects `[null, [null,null,null, "I was accessed"]]` and `{ "1": { "3" : "I was accessed" } }`. On MySQL and SQLite, `[1]` only accesses an array item and `.1` only an object key.

Caveats when using special characters in keys:

1. `objectColumn.key` This is the most common syntax, good if you are not using dots or square brackets `[]` in your json object key name.
2. Keys containing dots `objectColumn:[keywith.dots]` Column `{ "keywith.dots" : "I was referred" }`
3. Keys containing square brackets `objectColumn:['[]']` `{ "[]" : "This is getting ridiculous..." }`
4. Keys containing square brackets and quotes `objectColumn:['Double."Quote".[]']` and `objectColumn:["Sinlge.'Quote'.[]"]` Column `{ "Double.\"Quote\".[]" : "I was referred", "Sinlge.'Quote'.[]" : "Mee too!" }`
5. Empty keys `objectColumn:[""]` or `objectColumn:['']` Column `{ "" : "I was referred" }`. Quotes that aren't followed by the closing bracket are part of the key.
6. Keys containing dots, square brackets, single quotes and double quotes in one json key is not currently supported

### On SQLite

SQLite has no JSON type: the JSON is text, and its JSON functions read it. objection writes them for field expressions and the `whereJson*` methods, and they find the same rows as on postgres and MySQL. They need SQLite 3.38 or newer, where the JSON functions are built in.

- `ref('data:a.b')` is `json_extract(data, '$.a.b')`. A scalar is a SQL value, so `where(ref('data:year'), 1979)` and `ref('data:year').castInt()` work as they are, and a JSON `true` is 1. A field that holds an object or an array is selected as its JSON text, like `'{"n":1}'`, as SQLite has no JSON type for the driver to parse. `castJson()` gives the JSON text of any value: `data -> '$.a'`. A path of plain keys and indexes is written into the SQL, so an index on the same expression, like `create index movies_year on movies (json_extract(metadata, '$.year'))`, is used by `where(ref('metadata:year'), 1979)`. A path with any other key is quoted and bound.
- `patch({ 'data:a.b': value })` is `json_set(data, path, json(?))`, and `val(object)` and `val(x).castJson()` are `json(?)`, so the value is nested as JSON, not stored as a string. `patch({ 'data:a': ref('data:b') })` copies the JSON of the field, also `true` and `false`. A whole column is only text to SQLite: copy its JSON with `ref('other').castTo('json')`.
- `whereJsonSupersetOf()` and `whereJsonSubsetOf()` take a JSON value on the right, and the test is written from its shape with `json_type()`, `json_extract()` and `json_each()`. A field expression on the right, like `whereJsonSupersetOf('data:a', 'data:b')`, throws: the test would need the shape of a value that only the row has.
- `whereJsonObject(column, value)` compares the JSON by value, as postgres does with `jsonb`: the same keys in any order, with equal values, and arrays with the same items in the same order. knex compared the JSON as text, `meta = '{"year":2005,"lang":"fr"}'`, so `{ lang: 'fr', year: 2005 }` didn't find that row. `whereNotJsonObject()` finds the rows whose JSON is another value, and leaves out a NULL column, as on postgres.
- `whereJsonOverlaps()` is MySQL only, as before.

There are some special methods that accept `FieldExpression` strings directly, like [whereJsonSupersetOf](/api/query-builder/find-methods.html#wherejsonsupersetof) but you can use `FieldExpressions` anywhere with [ref](/api/objection/#ref). Here's an example:

```js
const { ref } = require('objection');

await Movie.query()
  .select([
    'movies.id',
    ref('movies.metadata:budget').castInt().as('budget'),
    ref('movies.metadata:genres[0]').castText().as('genre'),
  ])
  .join(
    'studios',
    ref('movies.studioId'),
    '=',
    ref('studios.id')
  )
  .where(ref('movies.metadata:boxOffice').castInt(), '>', ref('movies.metadata:budget').castInt());
```

In the above example, we assume `movies` table has a column named `metadata` of type `jsonb` on postgres or `json` on MySQL.

Field expressions can also be used as keys in [patch](/api/query-builder/mutate-methods.html#patch), [update](/api/query-builder/mutate-methods.html#update) and `onConflict().merge()` to change a single field. A `NULL` column is treated as an empty object (or array, if the path starts with an index):

```js
await Person.query()
  .patch({ 'contact:phone': '555-0199' })
  .where(ref('contact:email').castText(), 'ada@example.com');
```

| SQL                 | postgres                                | MySQL                                              |
| ------------------- | --------------------------------------- | -------------------------------------------------- |
| `ref('contact:a')`  | `"contact"#>'{a}'`                      | `JSON_EXTRACT(contact, '$.a')`                   |
| `.castText()`       | `CAST("contact"#>>'{a}' AS text)`       | `JSON_UNQUOTE(JSON_EXTRACT(contact, '$.a'))`     |
| `.castInt()`        | `CAST("contact"#>>'{a}' AS integer)`    | `CAST(JSON_UNQUOTE(JSON_EXTRACT(…)) AS SIGNED)`    |
| `.castBool()`       | `CAST("contact"#>>'{a}' AS boolean)`    | `(JSON_UNQUOTE(JSON_EXTRACT(…)) IN ('true', '1'))` |
| patch `'contact:a'` | `jsonb_set(COALESCE(contact, '{}'), …)` | `JSON_SET(COALESCE(contact, JSON_OBJECT()), …)`    |

On MySQL the casts use MySQL's types: `castInt()` and `castBigInt()` cast to `SIGNED`, `castText()` to `CHAR`, `castDecimal()` to `DECIMAL(65,30)`, `castReal()` to `DOUBLE` and `castJson()` to `JSON`. `castText()` of a JSON field doesn't cast at all, so the value keeps the same case sensitive collation as MySQL's `->>` operator. A JSON `null` in the field isn't `NULL` in a cast on MySQL and MariaDB: `castText()` gives `'null'` and `castInt()` gives `0`. See [JSON field expressions](/fork/mysql.md#json-field-expressions) for the ways around it.

## `type` RelationExpression

A relation expression names the tree of relations to load, insert or join. It can be a string, or an object in the [object notation](#relationexpression-object-notation): the two are equivalent, every method that takes a relation expression takes both, and the examples below show each. The object notation also takes modifier functions, where the string takes modifier names only.

These strings are all valid relation expressions:

- `mentees`
- `mentees.actedIn`
- `[mentees, directedMovies]`
- `[mentees.actedIn, directedMovies]`
- `[mentees.[actedIn, directedMovies], directedMovies]`
- `[mentees.[actedIn.actors.[mentees, directedMovies], directedMovies], directedMovies]`
- `[mentees as students, directedMovies(dramas) as dramas]`

There are two tokens that have special meaning: `*` and `^`. `*` means "all relations recursively" and `^` means "this relation recursively".

For example `mentees.*` means "relation `mentees` and all its relations, and all their relations and ...".

::: warning
The \* token, and `$allRecursive` in the object notation, must be used with caution or you will end up fetching your entire database. On relations that lead back to where they started, like the [example schema](/guide/example-schema.md)'s people, their movies and the movies' people, it never ends: each level loads the next one again. Use it only on relations that form a tree, or name the relations with a depth, like `mentor.^3`.
:::

Expression `mentor.^` is equivalent to `mentor.mentor.mentor.mentor...` up to the point a relation no longer has results for the `mentor` relation. The recursion can be limited to certain depth by giving the depth after the `^` character. For example `mentor.^3` is equal to `mentor.mentor.mentor`.

The relations after `^` are loaded on each level: `mentor.^3.actedIn` is equal to `mentor.[actedIn, mentor.[actedIn, mentor.actedIn]]`, and `mentor.^.[actedIn, directedMovies]` loads both for every mentor. They can't have the name of the recursive relation, which is that of the next level: give such a relation an alias, like `mentor.^.mentor as other`. Before 5.20.0, relations after `^` were left out without an error.

Relations can be aliased using the `as` keyword.

For example the expression `mentees.[actedIn.actors.[directedMovies, mentees], directedMovies]` represents a tree:

```
                 mentees
                 (Person)
                    |
          ---------------------
          |                   |
       actedIn          directedMovies
       (Movie)             (Movie)
          |
        actors
       (Person)
          |
    ------------------
    |                |
directedMovies    mentees
   (Movie)        (Person)

```

The model classes are shown in parenthesis. When given to `withGraphFetched` method, this expression would fetch all relations as shown in the tree above:

::: code-group

```js [String]
const people = await Person.query().withGraphFetched(
  'mentees.[actedIn.actors.[directedMovies, mentees], directedMovies]'
);

// All people have the given relation tree fetched.
console.log(people[0].mentees[0].actedIn[0].actors[0].name);
```

```js [Object]
const people = await Person.query().withGraphFetched({
  mentees: {
    actedIn: { actors: { directedMovies: true, mentees: true } },
    directedMovies: true,
  },
});

// All people have the given relation tree fetched.
console.log(people[0].mentees[0].actedIn[0].actors[0].name);
```

:::

Relation expressions can have arguments. Arguments are used to refer to modifier functions (either [global](/api/model/static-properties.html#static-modifiers) or [local](/api/query-builder/other-methods.md#modifiers)). Arguments are listed in parenthesis after the relation names like this:

::: code-group

```js [String]
Person.query().withGraphFetched(
  `mentees(arg1, arg2).[actedIn.actors(arg3), directedMovies]`
);
```

```js [Object]
Person.query().withGraphFetched({
  mentees: {
    $modify: ['arg1', 'arg2'],
    actedIn: { actors: { $modify: 'arg3' } },
    directedMovies: true,
  },
});
```

```js [Functions]
// `$modify` also takes functions, which the string can't.
const orderByName = (query) => query.orderBy('name');
const selectIdAndName = (query) => query.select('id', 'name');

Person.query().withGraphFetched({
  mentees: {
    $modify: [orderByName, 'arg2'],
    actedIn: { actors: { $modify: selectIdAndName } },
    directedMovies: true,
  },
});
```

:::

You can spread relation expressions to multiple lines and add whitespace:

::: code-group

```js [String]
Person.query().withGraphFetched(`[
    mentees.[
      directedMovies,
      actedIn.actors.[
        directedMovies,
        mentees
      ]
    ]
  ]`);
```

```js [Object]
Person.query().withGraphFetched({
  mentees: {
    directedMovies: true,
    actedIn: { actors: { directedMovies: true, mentees: true } },
  },
});
```

:::

Relation expressions can be aliased using `as` keyword:

::: code-group

```js [String]
Person.query().withGraphFetched(`[
    mentees as students.[
      directedMovies(dramas) as dramas,
      directedMovies(comedies) as comedies,

      actedIn.actors.[
        directedMovies,
        mentees as students
      ]
    ]
  ]`);
```

```js [Object]
Person.query().withGraphFetched({
  students: {
    $relation: 'mentees',
    dramas: { $relation: 'directedMovies', $modify: 'dramas' },
    comedies: { $relation: 'directedMovies', $modify: 'comedies' },
    actedIn: { actors: { directedMovies: true, students: { $relation: 'mentees' } } },
  },
});
```

:::

### RelationExpression object notation

Every string expression has an object form that loads the same relations, and the methods take either. The keys of an object are the relations to load, or their aliases, and these keys that start with `$`:

| Key             | Value                                         | String form              |
| --------------- | --------------------------------------------- | ------------------------ |
| `$relation`     | The name of the relation when the key is an alias. | `mentees as students` |
| `$modify`       | A modifier name, a modifier function, an object of `where()` values, or an array of them. The functions get the query builder of the related model. | `mentees(dramas)`, names only |
| `$recursive`    | `true` to load the relation recursively, or the depth as a number. The other relations of the object are loaded on each level. | `mentor.^`, `mentor.^5`, `mentor.^.actedIn` |
| `$allRecursive` | `true` to load all relations recursively. See the warning above. | `mentor.*` |

A relation's value is `true` to load it, `false` to leave it out, or an object for its own relations and keys. `false` makes it easy to build an expression from conditions, like `{ directedMovies: includeMovies }`.

A key that starts with `$` but isn't one of these, like `$modfy`, and a value of the wrong type, like `{ mentor: 1 }` or `$recursive: 'yes'`, throw a `ValidationError` that names the key and its path, instead of being ignored. In TypeScript they are compile errors, and the functions of `$modify` get the query builder of their relation without a type annotation: see [relation expressions are checked](/fork/typescript.md#relation-expressions-are-checked).

```js
const people = await Person.query().withGraphFetched({
  directedMovies: {
    // A name, a function or both, in order.
    $modify: ['orderByReleaseYear', (query) => query.where('releaseYear', '>', 2020)],
    reviews: { $modify: (query) => query.where('score', '>=', 7) },
  },
  mentor: { $recursive: 3 },
  actedIn: includeActedIn,
});
```

The string expression in the comment is equivalent to the object expression below it:

```js
// `mentees`
{
  mentees: true
}
```

```js
// `mentees.actedIn`
{
  mentees: {
    actedIn: true
  }
}
```

```js
// `[mentees, directedMovies]`
{
  mentees: true,
  directedMovies: true
}
```

```js
// `[mentees.[actedIn, directedMovies], directedMovies]`
{
  mentees: {
    actedIn: true,
    directedMovies: true
  },
  directedMovies: true
}
```

```js
// `mentor.^`
{
  mentor: {
    $recursive: true
  }
}
```

```js
// `mentor.^5`
{
  mentor: {
    $recursive: 5
  }
}
```

```js
// `mentor.^.[actedIn, directedMovies]`
{
  mentor: {
    $recursive: true,
    actedIn: true,
    directedMovies: true
  }
}
```

```js
// `mentor.*`
{
  mentor: {
    $allRecursive: true
  }
}
```

```js
// `[mentees as students, directedMovies(dramas) as dramas]`
{
  students: {
    $relation: 'mentees'
  },

  dramas: {
    $relation: 'directedMovies',
    $modify: ['dramas']
  }
}
```

## `type` TransactionObject

This is nothing more than a knex transaction object. It can be used as a knex query builder, it can be [passed to objection queries](/guide/transactions.html#passing-around-a-transaction-object) and [models can be bound to it](/guide/transactions.html#binding-models-to-a-transaction)

See the section about [transactions](/guide/transactions.html) for more info and examples.

### Instance Methods

#### commit()

```js
const promise = trx.commit();
```

Call this method to commit the transaction. This only needs to be called if you use `transaction.start()` method.

#### rollback()

```js
const promise = trx.rollback(error);
```

Call this method to rollback the transaction. This only needs to be called if you use `transaction.start()` method. You need to pass the error to the method as the only argument.

## `class` ValidationError

```js
const { ValidationError } = require('objection');

throw new ValidationError({ type, message, data });
```

For each `key`, a list of errors is given. Each error contains the default `message` (as returned by the validator), an optional `keyword` string to identify the validation rule which didn't pass and a `params` object which optionally contains more details about the context of the validation error.

If `type` is anything else but `"ModelValidation"`, `data` can be any object that describes the error.

Error of this class is thrown by default if validation of any input fails. By input we mean any data that can come from the outside world, like model instances (or POJOs), relation expressions object graphs etc.

You can replace this error by overriding [Model.createValidationError()](/api/model/static-methods.html#static-createvalidationerror) method.

See the [error handling recipe](/recipes/error-handling.html) for more info.

| Property   | Type   | Description                                                                                                                                                                                    |
| ---------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| statusCode | number | HTTP status code for interop with express error handlers and other libraries that search for status code from errors.                                                                          |
| type       | string | One of "ModelValidation", "RelationExpression", "UnallowedRelation", "InvalidGraph" and "InvalidCursor" (a cursor that [cursorPage()](/api/query-builder/other-methods.html#cursorpage) didn't make). This can be any string for your own custom errors. The listed values are used internally by objection. |
| data       | object | The content of this property is documented below for "ModelValidation" errors. For other types, this can be any data.                                                                          |

If `type` is `"ModelValidation"` then `data` object should follow this pattern:

```js
{
  key1: [{
    message: '...',
    keyword: 'required',
    params: null
  }, {
    message: '...',
    keyword: '...',
    params: {
      ...
    }
  }, ...],

  key2: [{
    message: '...',
    keyword: 'minLength',
    params: {
      limit: 1,
      ...
    }
  }, ...],

  ...
}
```

## `class` NotFoundError

```js
const { NotFoundError } = require('objection');

throw new NotFoundError(data);
```

Error of this class is thrown by default by [throwIfNotFound()](/api/query-builder/other-methods.html#throwifnotfound)

You can replace this error by overriding [Model.createNotFoundError()](/api/model/static-methods.html#static-createnotfounderror) method.

See the [error handling recipe](/recipes/error-handling.html) for more info.

## `class` ModifierNotFoundError

```js
const { ModifierNotFoundError } = require('objection');
```

Thrown by the static [modifierNotFound()](/api/model/static-methods.html#static-modifiernotfound) hook when a query uses a modifier that isn't in the model's [modifiers](/api/model/static-properties.html#static-modifiers). `modifierName` is the modifier that wasn't found. It's also `Model.ModifierNotFoundError`.

In `withGraphFetched()`, `withGraphJoined()` and `joinRelated()`, an unknown modifier throws a [ValidationError](#class-validationerror) of type `RelationExpression` instead, as the modifier comes from a relation expression.

```js
try {
  await Person.query().modify('noSuchModifier');
} catch (err) {
  if (err instanceof ModifierNotFoundError) {
    err.modifierName; // 'noSuchModifier'
  }
}
```

## `class` Relation

`Relation` is a parsed and normalized instance of a [RelationMapping](/api/types/#type-relationmapping). `Relation`s can be accessed using the [getRelations](/api/model/static-methods.html#static-getrelations) method.

`Relation` holds a [RelationProperty](/api/types/#class-relationproperty) instance for each property that is used to create the relationship between two tables.

`Relation` is actually a base class for all relation types `BelongsToOneRelation`, `HasManyRelation` etc. You can use `instanceof` to determine the type of the relations (see the example below). Note that `HasOneRelation` is a subclass of `HasManyRelation` and `HasOneThroughRelation` is a subclass of `ManyToManyRelation`. Arrange your `instanceof` checks accordingly.

| Property             | Type                                                   | Description                                                                                                                                                                                                                                    |
| -------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| name                 | string                                                 | Name of the relation. For example `directedMovies` or `mentees`.                                                                                                                                                                                        |
| ownerModelClass      | function                                               | The model class that has defined the relation.                                                                                                                                                                                                 |
| relatedModelClass    | function                                               | The model class of the related objects.                                                                                                                                                                                                        |
| ownerProp            | [RelationProperty](/api/types/#class-relationproperty) | The relation property in the `ownerModelClass`.                                                                                                                                                                                                |
| relatedProp          | [RelationProperty](/api/types/#class-relationproperty) | The relation property in the `relatedModelClass`.                                                                                                                                                                                              |
| joinModelClass       | function                                               | The model class representing the join table. This class is automatically generated by Objection if none is provided in the `join.through.modelClass` setting of the relation mapping, see [RelationThrough](/api/types/#type-relationthrough). |
| joinTable            | string                                                 | The name of the join table (only for `ManyToMany` and `HasOneThrough` relations).                                                                                                                                                              |
| joinTableOwnerProp   | [RelationProperty](/api/types/#class-relationproperty) | The join table property pointing to `ownerProp` (only for `ManyToMany` and `HasOneThrough` relations).                                                                                                                                         |
| joinTableRelatedProp | [RelationProperty](/api/types/#class-relationproperty) | The join table property pointing to `relatedProp` (only for `ManyToMany` and `HasOneThrough` relations).                                                                                                                                       |

Note that `Relation` instances are actually instances of the relation classes used in `relationMappings`. For example:

```js
class Person extends Model {
  static tableName = 'people';

  static get relationMappings() {
    return {
      directedMovies: {
        relation: Model.HasManyRelation,
        modelClass: Movie,
        join: {
          from: 'people.id',
          to: 'movies.directorId',
        },
      },
    };
  }
}

const relations = Person.getRelations();

console.log(relations.directedMovies instanceof Model.HasManyRelation); // --> true
console.log(relations.directedMovies.name); // --> directedMovies
console.log(relations.directedMovies.ownerProp.cols); // --> ['id']
console.log(relations.directedMovies.relatedProp.cols); // --> ['directorId']
```

## `class` RelationProperty

Represents a property that is used to create relationship between two tables. A single `RelationProperty` instance can represent
composite key. In addition to a table column, A `RelationProperty` can represent a nested field inside a column (for example a jsonb column).

### Properties

| Property   | Type     | Description                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| size       | number   | The number of columns. In case of composite key, this is greater than one.                                                                                                                                                                                                                                                                                                                                                               |
| modelClass | function | The model class that owns the property.                                                                                                                                                                                                                                                                                                                                                                                                  |
| props      | string[] | The column names converted to "external" format. For example if `modelClass` defines a snake_case to camelCase conversion, these names are in camelCase. Note that a `RelationProperty` may actually point to a sub-properties of the columns in case they are of json or some other non-scalar type. This array always contains only the converted column names. Use `getProp(obj, idx)` method to get the actual value from an object. |
| cols       | string[] | The column names in the database format. For example if `modelClass` defines a snake_case to camelCase conversion, these names are in snake_case. Note that a `RelationProperty` may actually point to a sub-properties of the columns in case they are of json or some other non-scalar type. This array always contains only the column names.                                                                                         |

### Methods

#### getProp()

```js
const value = property.getProp(obj, index);
```

Gets this property's index:th value from an object. For example if the property represents a composite key `[a, b.d.e, c]`
and obj is `{a: 1, b: {d: {e: 2}}, c: 3}` then `getProp(obj, 1)` would return `2`.

#### setProp()

```js
property.setProp(obj, index, value);
```

Sets this property's index:th value in an object. For example if the property represents a composite key `[a, b.d.e, c]`
and obj is `{a: 1, b: {d: {e: 2}}, c: 3}` then `setProp(obj, 1, 'foo')` would mutate `obj` into `{a: 1, b: {d: {e: 'foo'}}, c: 3}`.

#### ref()

```js
const ref = property.ref(builder, index);
```

Allows you to do things like this:

```js
const builder = Person.query();
const ref = property.ref(builder, 0);
builder.where(ref, '>', 10);
```

Returns a [ReferenceBuilder](/api/objection/#ref) instance that points to the index:th column.

#### patch()

```js
property.patch(patchObj, index, value);
```

Allows you to do things like this:

```js
const builder = Person.query();
const patch = {};
property.patch(patch, 0, 'foo');
builder.patch(patch);
```

Appends an update operation for the index:th column into `patchObj` object.

## `class` ReferenceBuilder

An instance of this is returned from the [ref](/api/objection/#ref) helper function. It also has the [expression methods](/api/objection/#expressions), like `eq()` and `plus()`.

On MySQL, the casts use MySQL's types: `castInt()` and `castBigInt()` cast to `SIGNED`, `castText()` to `CHAR`, `castDecimal()` to `DECIMAL(65,30)` and `castReal()` to `DOUBLE`. `castBool()` compares the value instead, since MySQL can't cast to a boolean. See [Casts use MySQL types](/fork/mysql.html#casts-use-mysql-types).

### Instance Methods

#### castText()

Cast reference to sql type `text`.

#### castInt()

Cast reference to sql type `integer`.

#### castBigInt()

Cast reference to sql type `bigint`.

#### castFloat()

Cast reference to sql type `float`.

#### castDecimal()

Cast reference to sql type `decimal`.

#### castReal()

Cast reference to sql type `real`.

#### castBool()

Cast reference to sql type `boolean`.

#### castTo()

Give custom type to which referenced value is cast to.

`.castTo('mytype') --> CAST(?? as mytype)`

The type is written into the SQL, since a type can't be a binding, so `castTo()` takes only a type name and throws for anything else: words, optionally with a schema (`public.mytype`), numeric arguments (`varchar(255)`, `decimal(10, 2)`), more words (`double precision`, `timestamp(3) with time zone`) and array brackets (`integer[]`). Use [raw()](/api/objection/#raw) for any other cast. Still, don't let a request choose the type.

#### castJson()

In addition to other casts, wraps the reference in `to_jsonb()` on postgres and `CAST(... AS JSON)` on MySQL, so that the final value is JSON.

#### as()

Gives an alias for the reference `.select(ref('runtimeMinutes').as('length'))`

#### model()

Qualifies the column with the table that the query uses for a model class: `ref('name').model(Person)`. The table is looked up when the query is built, so it's the alias of the table if the query has one by then. Unlike [tableRef()](/api/query-builder/other-methods.html#tableref), which returns the name at once, it also gets the aliases that are given later, like the relation name of a [relatedQuery()](/api/model/static-methods.html#static-relatedquery) used as a subquery:

```js
class Person extends Model {
  static tableName = 'people';

  static modifiers = {
    named: (query, name) => query.where(ref('name').model(Person), name)
  };
}

// The subquery selects from `people as actors`, and the modifier's
// condition is on `actors`.`name`.
const movies = await Movie.query().whereExists(
  Movie.relatedQuery('actors').modify('named', 'Ada Brook')
);
```

#### from()

Specifies that table of the reference.

See [this](/api/objection/#ref) for some examples.

## `class` ValueBuilder

An instance of this is returned from the [val](/api/objection/#val) helper function. If an object
is given as a value, it is cast to json by default. It also has the [expression methods](/api/objection/#expressions), like `eq()` and `plus()`. On MySQL, the casts use MySQL's types, like those of [ReferenceBuilder](#class-referencebuilder).

### Instance Methods

#### castText()

Cast to sql type `text`.

#### castInt()

Cast to sql type `integer`.

#### castBigInt()

Cast to sql type `bigint`.

#### castFloat()

Cast to sql type `float`.

#### castDecimal()

Cast to sql type `decimal`.

#### castReal()

Cast to sql type `real`.

#### castBool()

Cast to sql type `boolean`.

#### castTo()

Give custom type to which the value is cast to.

`.castTo('mytype') --> CAST(?? as mytype)`

The type is written into the SQL, since a type can't be a binding, so `castTo()` takes only a type name and throws for anything else: words, optionally with a schema (`public.mytype`), numeric arguments (`varchar(255)`, `decimal(10, 2)`), more words (`double precision`, `timestamp(3) with time zone`) and array brackets (`integer[]`). Use [raw()](/api/objection/#raw) for any other cast. Still, don't let a request choose the type.

#### castJson()

Converts the value to json (jsonb in case of postgresql, JSON on MySQL). The default
cast type for object values.

#### asArray()

Converts the value to a postgres array.

`val([1, 2, 3]).asArray() --> ARRAY[?, ?, ?]`

Can be used in conjuction with `castTo`.

`val([1, 2, 3]).asArray().castTo('real[]') -> CAST(ARRAY[?, ?, ?] AS real[])`

#### as()

Gives an alias for the value `.select(val('lesson').as('type'))`

## `class` RawBuilder

An instance of this is returned from the [raw](/api/objection/#raw) helper function. It also has the [expression methods](/api/objection/#expressions), like `eq()` and `plus()`.

### Instance Methods

#### as()

Gives an alias for the raw expression `.select(raw('concat(foo, bar)').as('fooBar'))`.

You should use this instead of inserting the alias to the SQL to give objection more information about the query. Some edge cases, like using `raw` in `select` inside a `withGraphJoined` modifier won't work unless you use this method.

## `class` FunctionBuilder

An instance of this is returned from the [fn](/api/objection/#fn) helper function and from the [expression methods](/api/objection/#expressions), which it also has.

### Instance Methods

#### as()

Gives an alias for the raw expression `.select(fn('concat', 'foo', 'bar').as('fooBar'))`.

You should use this instead of inserting the alias to the SQL to give objection more information about the query. Some edge cases, like using `fn` in `select` inside a `withGraphJoined` modifier won't work unless you use this method.

#### filter()

```js
fn.count().filter(condition);
```

Only aggregates the rows that match `condition`. Only the aggregate functions have it. See [Filtered aggregates](/api/objection/#filtered-aggregates).

#### over()

```js
fn.rowNumber().over({ partitionBy, orderBy });
```

Turns an aggregate or a window function into a window function call. See [Window functions](/api/objection/#window-functions).

#### when() and else()

```js
fn.case().when(condition, result).else(result);
```

The methods of the builder that [fn.case()](/api/objection/#fn-case) returns. At least one `when()` is required.

## `class` Validator

```js
const { Validator } = require('objection');
```

Abstract class from which model validators must be inherited. See the example for explanation. Also check out the [createValidator](/api/model/static-methods.html#static-createvalidator) method.

`Validator` and `AjvValidator` are ES classes, so they must be extended with `class ... extends`. ES5-style subclasses that call `Validator.call(this)` throw. See [The exported classes are real classes](/fork/breaking-changes.html#the-exported-classes-are-real-classes).

#### Examples

```js
const { Validator } = require('objection');

class MyCustomValidator extends Validator {
  validate(args) {
    // The model instance. May be empty at this point.
    const model = args.model;

    // The properties to validate. After validation these values will
    // be merged into `model` by objection.
    const json = args.json;

    // `ModelOptions` object. If your custom validator sets default
    // values, you need to check the `opt.patch` boolean. If it is true
    // we are validating a patch object and the defaults should not be set.
    const opt = args.options;

    // A context object shared between the validation methods. A new
    // object is created for each validation operation. You can store
    // any data here.
    const ctx = args.ctx;

    // Do your validation here and throw any exception if the
    // validation fails.
    doSomeValidationAndThrowIfFails(json);

    // You need to return the (possibly modified) json.
    return json;
  }

  beforeValidate(args) {
    // Takes the same arguments as `validate`. Usually there is no need
    // to override this.
    return super.beforeValidate(args);
  }

  afterValidate(args) {
    // Takes the same arguments as `validate`. Usually there is no need
    // to override this.
    return super.afterValidate(args);
  }
}

const { Model } = require('objection');

// Override the `createValidator` method of a `Model` to use the
// custom validator.
class BaseModel extends Model {
  static createValidator() {
    return new MyCustomValidator();
  }
}
```

## `class` AjvValidator

```js
const { AjvValidator } = require('objection');
```

The default [Ajv](https://github.com/ajv-validator/ajv) based json schema
validator. You can override the [createValidator](/api/model/static-methods.html#static-createvalidator)
method of [Model](/api/model/) like in the example to modify the validator.

#### Examples

```js
const { Model, AjvValidator } = require('objection');

class BaseModel extends Model {
  static createValidator() {
    return new AjvValidator({
      onCreateAjv: (ajv) => {
        // Here you can modify the `Ajv` instance.
      },
      options: {
        allErrors: true,
        validateSchema: false,
        ownProperties: true,
        v5: true,
      },
    });
  }
}
```

## TypeScript types

These types only exist in the typings. Import them from `'objection'` like the classes: `import { Loaded, ModelRow } from 'objection'`.

| Type                                         | Description                                                                                                                                                                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ModelRow<M>`                                | A row of model `M`: the model without its relation properties. This is the type of query results that don't load relations. See [Results only contain the relations the query loaded](/fork/typescript.html#results-only-contain-the-relations-the-query-loaded). |
| `Loaded<M, E>`                               | Model `M` with the relations of the relation expression `E` loaded, like `Loaded<Person, '[directedMovies.reviews, mentor]'>`. See [`Loaded<M, E>`](/fork/typescript.html#loaded-m-e).                                                     |
| `ModelInstance<MC>`                          | The instance type of model class `MC`, with the relation properties inferred from its `relationMappings`. See [Relations inferred from `relationMappings`](/fork/typescript.html#relations-inferred-from-relationmappings). |
| `RelationsOf<MC>`                            | The relation properties inferred from the `relationMappings` of model class `MC`, for `interface Person extends RelationsOf<typeof Person> {}`.                                                                                  |
| `AnyQueryBuilder<M>`                         | A query builder of model `M` of any result kind. Use it for functions that take query builders. See [`AnyQueryBuilder<M>`](/fork/typescript.html#anyquerybuilder-m).                                                            |
| `QueryBuilderState`, `DefaultQueryBuilderState<M, R>` | The type-level state of a query builder. Custom query builders take it as their third type parameter. See [Custom query builders need one declaration](/fork/typescript.html#custom-query-builders-need-one-declaration). |
| `ModelProps<M>`, `ModelRelations<M>`         | The names of the properties of model `M` that aren't relations, and the names of the relation properties. See [`ModelProps` and `ModelRelations`](/fork/typescript.html#modelprops-and-modelrelations-recognize-more-relation-types). |
| `ModelObject<M>`, `PartialModelObject<M>`, `PartialModelGraph<M>` | A POJO with the data properties of model `M`, one with some of them (the input of `insert()` and `patch()`), and a graph of them (the input of `insertGraph()` and `upsertGraph()`).                         |
| `ModelJson<M>`                               | What `toJSON()` and `$toJson()` of model `M` return: its data properties, with related models as plain objects too, recursively. It also works for `this` in a model's own methods: `this.toJSON().name`. Since 5.0; before, `toJSON()` returned `ModelObject<M>`. |
| `JoinBuilder`                                | The builder passed to join callbacks. Every column can be a `ref()` or `Model.ref()`. See [Join callbacks are typed as `JoinBuilder`](/fork/typescript.html#join-callbacks-are-typed-as-joinbuilder).                           |
| `ReferenceBuilder<T>`, `FunctionBuilder<T>`, `CaseBuilder<T>` | The builders of `ref()`, `fn()` and `fn.case()`. `T` is the type of the value, which the [expression methods](/api/objection/#expressions) check values against. See [Typed `fn` and `ref`](/fork/typescript.html#typed-fn-and-ref). |
| `RelationMappings`, `RelationMappingsThunk`  | The type of `relationMappings`. Annotating `relationMappings` with them turns off the inference of the relation types.                                                                                                          |
| `Modifier<QB>`, `Modifiers<QB>`              | A modifier (a function, a name, a list of names or an object), and an object of named modifiers. Annotating `modifiers` with `Modifiers` turns off the checks of modifier names. See [Named modifiers are checked](/fork/typescript.html#named-modifiers-are-checked). |
| `Page<T>`                                    | The result of [page()](/api/query-builder/other-methods.html#page): `{ results: T[], total: number }`.                                                                                                                          |
| `Transaction`, `TransactionOrKnex`           | A knex transaction, and a knex transaction or a knex instance.                                                                                                                                                                 |
