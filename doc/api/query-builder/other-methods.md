# Other Methods

## debug()

```js
queryBuilder = queryBuilder.debug(enabled);
```

Chaining this method to any query will print all the executed SQL to console, also of the queries it starts, like those of `withGraphFetched()`. `debug(false)` turns it off again, as in knex; it used to turn it on.

See [knex documentation](https://knexjs.org/guide/query-builder.html#debug)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## toKnexQuery()

```js
knexQueryBuilder = queryBuilder.toKnexQuery();
```

Compiles the query into a knex query and returns the knex query builder instance.

Some objection queries, like when `withGraphFetched` is used, actually execute multiple queries. In these cases, the query builder of the first query is returned.

When you run the knex query yourself, it's a query of knex: it resolves to plain rows, and nothing runs that objection does around a query. Hooks like `beforeFind()` and `$afterFind()` aren't called, and the tags of [sqlTags()](/api/query-builder/other-methods.md#sqltags) and the `signal()` of the query are left out. The [checks for older MySQL drivers](/fork/mysql.md#a-in-a-name-with-older-drivers) don't see it either.

`toKnexQuery()` throws the errors of [for()](/api/query-builder/other-methods.html#for), so no SQL is generated for a query that would be rejected.

In some rare cases the knex query cannot be built synchronously. In these cases you will get a clear error message. These cases can be handled by calling the optional [initialize](/api/objection/#initialize) method once before the failing `toKnexQuery` method is called.

```js
const { initialize } = require('objection');

await initialize([Person, Movie, Studio, Review, Poster, Agency]);
```

## explain()

```js
const plan = await queryBuilder.explain(options);
```

Resolves to the plan of the query: the rows of the database's `EXPLAIN` of the query's SQL, with the values bound, on the query's connection or transaction. A write is explained, not run. With `withGraphFetched()`, the plan is that of the first query.

| Database   | SQL                                           | `format`                        |
| ---------- | --------------------------------------------- | ------------------------------- |
| MySQL      | `EXPLAIN`, `EXPLAIN ANALYZE` (8.0.18+)        | `traditional` (default), `tree`, `json` |
| MariaDB    | `EXPLAIN`, `ANALYZE`                          | `json`                          |
| PostgreSQL | `EXPLAIN (ANALYZE, FORMAT ...)`               | `text`, `json`, `yaml`, `xml`   |
| SQLite     | `EXPLAIN QUERY PLAN`                          | none                            |

`analyze: true` runs the query and adds what happened, like the rows read and the time. It only takes selects, because it would run a write. Other formats and options throw, and only the names in the table reach the SQL.

On MySQL, the plan is one row per table on every version, with columns like `table`, `type` and `key`. A plain `EXPLAIN` in the `mysql` client prints a tree since MySQL 9.5; pass `format: 'tree'` for that.

```js
// EXPLAIN FORMAT=TREE select `movies`.* from `movies` where `releaseYear` = ?
// One row, whose EXPLAIN column is the plan as text, like `-> Filter: ...`.
const [{ EXPLAIN }] = await Movie.query().where('releaseYear', 1979).explain({ format: 'tree' });
console.log(EXPLAIN);

// EXPLAIN (ANALYZE) select ... on PostgreSQL: one row per line of the plan.
const plan = await Movie.query().where('releaseYear', 1979).explain({ analyze: true });
console.log(plan.map((row) => row['QUERY PLAN']).join('\n'));
```

##### Arguments

| Argument | Type                                          | Description                    |
| -------- | --------------------------------------------- | ------------------------------ |
| options  | `{ analyze?: boolean, format?: string }`      | See above. Optional.           |

##### Return value

| Type                                  | Description                                  |
| ------------------------------------- | -------------------------------------------- |
| `Promise<Record<string, unknown>[]>`  | The rows of the plan, as the database sends them. |

## for()

```js
queryBuilder = queryBuilder.for(relationOwner);
```

This method can only be used in conjunction with the static [relatedQuery](/api/model/static-methods.html#static-relatedquery) method. See the [relatedQuery](/api/model/static-methods.html#static-relatedquery) documentation on how to use it.

This method takes one argument (the owner(s) of the relation) and it can have any of the following types:

- A single identifier (can be composite)
- An array of identifiers (can be composite)
- A [QueryBuilder](/api/query-builder/)
- A model instance.
- An array of model instances.

The identifiers are the ids of the owners, also when the relation starts from another column: `Movie.relatedQuery('studio').for(1)` finds the studio of movie 1 by its `studioId`. An identifier can be an object with the id in it, `{ id: 1 }`, and its other properties are ignored. A relation can start from the id and more columns, like `['id', 'tenantId']`. An array is the values of all these columns then, `for([1, 7])`, not two ids.

A query, like `for(Person.query().where('name', 'Ada Brook'))`, may find nobody. The rows of nobody are none, so a find, `patch()`, `delete()`, `relate()` and `unrelate()` do nothing then, and return no rows or 0. `insert()` still inserts the row, with `null` for the owner, and a many-to-many `relate()` inserts such a join row, unless the column is `not null`: find the owner first when it may be missing.

The query is rejected (and `toKnexQuery()` throws) without running any hooks or SQL if:

- `for()` is used on a query that wasn't created using `relatedQuery`. Before this was checked, `Person.query().for(1).delete()` deleted every row.
- A write method (`insert`, `update`, `patch`, `delete`, `relate`, `unrelate`, `increment`, `decrement`) is called on a `relatedQuery` without calling `for()` first, or `for()` is called after the write method.

```js
// OK
await Person.relatedQuery('directedMovies').for(1).delete();

// Rejected
await Person.relatedQuery('directedMovies').delete().for(1);
await Person.query().for(1).delete();
```

See [Breaking changes](/fork/breaking-changes.md#for-is-checked) for the error messages.

## context()

```js
queryBuilder = queryBuilder.context(queryContext);
```

Sets/gets the query context.

Some query builder methods create more than one query. The query context is an object that is shared with all queries started by a query builder.

The context is also passed to [\$beforeInsert](/api/model/instance-methods.html#beforeinsert), [\$afterInsert](/api/model/instance-methods.html#afterinsert), [\$beforeUpdate](/api/model/instance-methods.html#beforeupdate), [\$afterUpdate](/api/model/instance-methods.html#afterupdate), [\$beforeDelete](/api/model/instance-methods.html#beforedelete), [\$afterDelete](/api/model/instance-methods.html#afterdelete) and [\$afterFind](/api/model/instance-methods.html#afterfind) calls that the query creates.

In addition to properties added using this method the query context object always has a `transaction` property that holds the active transaction. If there is no active transaction the `transaction` property contains the normal knex instance. In both cases the value can be passed anywhere where a transaction object can be passed so you never need to check for the existence of the `transaction` property.

This method merges the given object with the current context. You can use `clearContext` to clear the context if needed.

In the [modifier](/recipes/modifiers.html) of a relation, `context()` changes the context of the query of that relation and of the queries it starts. The other relations keep theirs (since 5.21.0).

In a callback, like `where((group) => group.modify('visible'))`, `context()` is the context of the query (since 5.24.0). A subquery, like `Movie.relatedQuery('reviews')`, is a query of its own and has its own context.

See the methods [runBefore](/api/query-builder/other-methods.html#runbefore), [onBuild](/api/query-builder/other-methods.html#onbuild) and [runAfter](/api/query-builder/other-methods.html#runafter)
for more information about the hooks.

##### Arguments

| Argument     | Type   | Description              |
| ------------ | ------ | ------------------------ |
| queryContext | Object | The query context object |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

You can set the context like this:

```js
await Person.query().context({ something: 'hello' });
```

and access the context like this:

```js
const context = builder.context();
```

You can set any data to the context object. You can also register QueryBuilder lifecycle methods for _all_ queries that share the context:

```js
Person.query().context({
  runBefore(result, builder) {
    return result;
  },
  runAfter(result, builder) {
    return result;
  },
  onBuild(builder) {}
});
```

For example the `withGraphFetched` method causes multiple queries to be executed from a single query builder. If you wanted to make all of them use the same schema you could write this:

::: code-group

```js [String]
Person.query()
  .withGraphFetched('[actedIn, mentees.actedIn]')
  .context({
    onBuild(builder) {
      builder.withSchema('someSchema');
    }
  });
```

```js [Object]
Person.query()
  .withGraphFetched({ actedIn: true, mentees: { actedIn: true } })
  .context({
    onBuild(builder) {
      builder.withSchema('someSchema');
    }
  });
```

:::

## clearContext()

```js
queryBuilder = queryBuilder.clearContext();
```

Replaces the current context with an empty object.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## tableNameFor()

```js
const tableName = queryBuilder.tableNameFor(modelClass);
```

Returns the table name for a given model class in the query. Usually the table name can be fetched through `Model.tableName` but if the source table has been changed for example using the [QueryBuilder#table](/api/query-builder/find-methods.html#table) method `tableNameFor` will return the correct value.

##### Arguments

| Argument   | Type     | Description    |
| ---------- | -------- | -------------- |
| modelClass | function | A model class. |

##### Return value

| Type   | Description                                       |
| ------ | ------------------------------------------------- |
| string | The source table (or view) name for `modelClass`. |

## tableRefFor()

```js
const tableRef = queryBuilder.tableRefFor(modelClass);
```

Returns the name that should be used to refer to the `modelClass`'s table in the query.
Usually a table can be referred to using its name, but `tableRefFor` can return a different
value for example in case an alias has been given.

##### Arguments

| Argument   | Type     | Description    |
| ---------- | -------- | -------------- |
| modelClass | function | A model class. |

##### Return value

| Type   | Description                                                    |
| ------ | -------------------------------------------------------------- |
| string | The name that should be used to refer to a table in the query. |

## tableName()

```js
const tableName = queryBuilder.tableName();
queryBuilder = queryBuilder.tableName('people_archive');
```

Without an argument, returns the name of the model's table in the query: the one that [table](/api/query-builder/find-methods.html#table) or `tableName(name)` set, or the model's [tableName](/api/model/static-properties.html#static-tablename). With a name, the query uses that table for the model and returns the query builder. It's `tableNameFor(this.modelClass())`.

##### Return value

| Type                                          | Description                                                      |
| --------------------------------------------- | ---------------------------------------------------------------- |
| string&nbsp;&#124;&nbsp;[QueryBuilder](/api/query-builder/) | The table name, or `this` query builder when a name is given. |

## tableRef()

```js
const tableRef = queryBuilder.tableRef();
```

Returns the name that the query uses for the model's table: its alias, if [alias](/api/query-builder/other-methods.html#alias) gave it one, else its table name. It's `tableRefFor(this.modelClass())`. Use it to qualify columns in custom query builders and modifiers:

```js
class MovieQueryBuilder extends QueryBuilder {
  featureLength() {
    return this.where(`${this.tableRef()}.runtimeMinutes`, '>=', 40);
  }
}
```

`tableRef()` returns the name at once. A static [relatedQuery()](/api/model/static-methods.html#static-relatedquery) used as a subquery, like `whereExists(Movie.relatedQuery('actors'))`, gets its alias, the relation name, when the query is built, after its modifiers ran: there, `tableRef()` in a modifier returns the table name, which the SQL doesn't have. Use [ref(column).model(ModelClass)](/api/types/#class-referencebuilder) there, which looks the table up when the query is built.

##### Return value

| Type   | Description                                       |
| ------ | ------------------------------------------------- |
| string | The alias or the name of the model's table.       |

## emptyInstance()

```js
const builder = queryBuilder.emptyInstance();
```

Returns a new query builder of the same class and model class, without operations or a context. Unlike [clone](/api/query-builder/other-methods.html#clone), it only keeps what makes a relation query one: the relation's operation factories and the owner it's for.

##### Return value

| Type                                | Description                |
| ----------------------------------- | -------------------------- |
| [QueryBuilder](/api/query-builder/) | A new, empty query builder. |

## reject()

```js
queryBuilder = queryBuilder.reject(reason);
```

Skips the database query and "fakes" an error result.

##### Arguments

| Argument | Type | Description          |
| -------- | ---- | -------------------- |
| reason   |      | The rejection reason |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## resolve()

```js
queryBuilder = queryBuilder.resolve(value);
```

Skips the database query and "fakes" a result.

##### Arguments

| Argument | Type | Description       |
| -------- | ---- | ----------------- |
| value    |      | The resolve value |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## isExecutable()

```js
const isExecutable = queryBuilder.isExecutable();
```

Returns `false` if this query will never be executed.

This may be true in multiple cases:

1. The query is explicitly resolved or rejected using the [resolve](/api/query-builder/other-methods.html#resolve) or [reject](/api/query-builder/other-methods.html#reject) methods.
2. The query starts a different query when it is executed.

##### Return value

| Type    | Description                                |
| ------- | ------------------------------------------ |
| boolean | `false` if the query will never be executed. |

## isFind()

```js
const isFind = queryBuilder.isFind();
```

Returns `true` if the query is read-only.

##### Return value

| Type    | Description                     |
| ------- | ------------------------------- |
| boolean | `true` if the query is read-only. |

## isInsert()

```js
const isInsert = queryBuilder.isInsert();
```

Returns `true` if the query performs an insert operation.

##### Return value

| Type    | Description                                     |
| ------- | ----------------------------------------------- |
| boolean | `true` if the query performs an insert operation. |

## isUpdate()

```js
const isUpdate = queryBuilder.isUpdate();
```

Returns `true` if the query performs an update or patch operation.

##### Return value

| Type    | Description                                              |
| ------- | -------------------------------------------------------- |
| boolean | `true` if the query performs an update or patch operation. |

## isDelete()

```js
const isDelete = queryBuilder.isDelete();
```

Returns `true` if the query performs a delete operation.

##### Return value

| Type    | Description                                    |
| ------- | ---------------------------------------------- |
| boolean | `true` if the query performs a delete operation. |

## isRelate()

```js
const isRelate = queryBuilder.isRelate();
```

Returns `true` if the query performs a relate operation.

##### Return value

| Type    | Description                                    |
| ------- | ---------------------------------------------- |
| boolean | `true` if the query performs a relate operation. |

## isUnrelate()

```js
const isUnrelate = queryBuilder.isUnrelate();
```

Returns `true` if the query performs an unrelate operation.

##### Return value

| Type    | Description                                       |
| ------- | ------------------------------------------------- |
| boolean | `true` if the query performs an unrelate operation. |

## isInternal()

```js
const isInternal = queryBuilder.isInternal();
```

Returns `true` for internal "helper" queries that are not directly
part of the operation being executed. For example the `select` queries
performed by `upsertGraph` to get the current state of the graph are
internal queries.

##### Return value

| Type    | Description                                              |
| ------- | -------------------------------------------------------- |
| boolean | `true` if the query performs an internal helper operation. |

## hasWheres()

```js
const hasWheres = queryBuilder.hasWheres();
```

Returns `true` if the query contains where statements.

##### Return value

| Type    | Description                                  |
| ------- | -------------------------------------------- |
| boolean | `true` if the query contains where statements. |

## hasSelects()

```js
const hasSelects = queryBuilder.hasSelects();
```

Returns `true` if the query contains any specific select statements, such as:
`'select'`, `'columns'`, `'column'`, `'distinct'`, `'count'`, `'countDistinct'`, `'min'`, `'max'`, `'sum'`, `'sumDistinct'`, `'avg'`, `'avgDistinct'`

##### Return value

| Type    | Description                                              |
| ------- | -------------------------------------------------------- |
| boolean | `true` if the query contains any specific select statements. |

## hasWithGraph()

```js
const hasWithGraph = queryBuilder.hasWithGraph();
```

Returns `true` if `withGraphFetched` or `withGraphJoined` has been called for the query.

##### Return value

| Type    | Description                                                                    |
| ------- | ------------------------------------------------------------------------------ |
| boolean | `true` if `withGraphFetched` or `withGraphJoined` has been called for the query. |

## has()

```js
const has = queryBuilder.has(selector);
```

```js
console.log(
  Person.query()
    .range(0, 4)
    .has('range')
);
```

Returns `true` if the query defines an operation that matches the given selector.

##### Arguments

| Argument | Type                           | Description                                                           |
| -------- | ------------------------------ | --------------------------------------------------------------------- |
| selector | string&nbsp;&#124;&nbsp;RegExp | A name or regular expression to match all defined operations against. |

##### Return value

| Type    | Description                                                             |
| ------- | ----------------------------------------------------------------------- |
| boolean | `true` if the query defines an operation that matches the given selector. |

## clear()

```js
queryBuilder = queryBuilder.clear(selector);
```

Removes all operations in the query that match the given selector.

A string selects the operations of that name, like `clear('orderBy')`, or takes knex's names of the parts of a query, as [knex's clear()](https://knexjs.org/guide/query-builder.html#clear) does:

| Name                    | Removes                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| `'select'`, `'columns'` | What [clearSelect()](#clearselect) removes                                                  |
| `'where'`               | What [clearWhere()](#clearwhere) removes                                                    |
| `'order'`               | `orderBy()` and `orderByRaw()`                                                              |
| `'group'`               | `groupBy()` and `groupByRaw()`                                                              |
| `'having'`              | `having()`, `orHaving()`, `andHaving()` and their forms like `havingIn()`                   |
| `'join'`                | every join: `join()`, `leftJoin()`, `joinRaw()`, `joinRelated()` and the others             |
| `'with'`                | `with()`, `withRecursive()`, `withMaterialized()`, `withNotMaterialized()`, `withWrapped()` |
| `'union'`               | `union()`, `unionAll()`, `intersect()` and `except()`                                       |
| `'hintComments'`        | `hintComment()`                                                                             |
| `'limit'`, `'offset'`   | `limit()`, `offset()`                                                                       |

Before 5.5.3, `clear('select')` and `clear('where')` removed only the `select()` and `where()` calls, and the other names did nothing. A regular expression like `clear(/^where$/)` still removes only the operations of that name.

##### Arguments

| Argument | Type                           | Description                                                                          |
| -------- | ------------------------------ | ------------------------------------------------------------------------------------ |
| selector | string&nbsp;&#124;&nbsp;regexp | A name of knex or of an operation, or a regular expression to match all operations that are to be removed against. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
console.log(
  Person.query()
    .orderBy('name')
    .clear('orderBy')
    .has('orderBy')
);

// Removes the joins and the orders, as in knex.
const joined = Movie.query().leftJoin('reviews', 'reviews.movieId', 'movies.id').orderBy('title');
await joined.clear('join').clear('order');
```

## clearSelect()

```js
queryBuilder = queryBuilder.clearSelect();
```

Removes the select calls of the query: `select`, `columns`, `column`, `distinct`, `count`, `countDistinct`, `min`, `max`, `sum`, `sumDistinct`, `avg` and `avgDistinct`.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## clearWhere()

```js
queryBuilder = queryBuilder.clearWhere();
```

Removes the where calls of the query: the `where*`, `orWhere*` and `andWhere*` methods, `findById`, `findByIds` and the where of `findOne`. The where clauses objection adds, like the owner condition of a relation query, are kept.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## clearOrder()

```js
queryBuilder = queryBuilder.clearOrder();
```

Removes the `orderBy` and `orderByRaw` calls of the query.

Also see [clearGroup](/api/query-builder/find-methods.html#cleargroup) and [clearHaving](/api/query-builder/find-methods.html#clearhaving).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## runBefore()

```js
queryBuilder = queryBuilder.runBefore(runBefore);
```

Registers a function to be called before just the database query when the builder is executed. Multiple functions can be chained like `then` methods of a promise.

##### Arguments

| Argument  | Type                                                       | Description                                                                                                                                         |
| --------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| runBefore | function(result,&nbsp;[QueryBuilder](/api/query-builder/)) | The function to be executed. This function can be async. Note that it needs to return the result used for further processing in the chain of calls. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const query = Person.query();

query
  .runBefore(async result => {
    console.log('hello 1');

    await new Promise((resolve) => setTimeout(resolve, 10));

    console.log('hello 2');
    return result;
  })
  .runBefore(result => {
    console.log('hello 3');
    return result;
  });

await query;
// --> hello 1
// --> hello 2
// --> hello 3
```

## onBuild()

```js
queryBuilder = queryBuilder.onBuild(onBuild);
```

Functions registered with this method are called each time the query is built into an SQL string. This method is ran after [runBefore](/api/query-builder/other-methods.html#runbefore) methods but before [runAfter](/api/query-builder/other-methods.html#runafter) methods.

If you need to modify the SQL query at query build time, this is the place to do it. You shouldn't modify the query in any of the `run` methods.

Unlike the `run` methods (`runAfter`, `runBefore` etc.) these must be synchronous. Also you should not register any `run` methods from these. You should _only_ call the query building methods of the builder provided as a parameter.

The where clauses that a hook adds are grouped apart from the other where clauses of the query, also for the hooks of [context()](/api/query-builder/other-methods.html#context). So `query.where('score', 9).orWhere('score', 7)` with a hook that adds `whereNull('deletedAt')` runs `where ("score" = 9 or "score" = 7) and "deletedAt" is null`: an `orWhere()` of the query can't get around the hook's filter, and an `orWhere()` of the hook can't get around the query's conditions.

##### Arguments

| Argument | Type                                          | Description                                  |
| -------- | --------------------------------------------- | -------------------------------------------- |
| onBuild  | function([QueryBuilder](/api/query-builder/)) | The **synchronous** function to be executed. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const query = Person.query();

query
  .onBuild(builder => {
    builder.where('id', 1);
  })
  .onBuild(builder => {
    builder.orWhere('id', 2);
  });
```

## onBuildKnex()

```js
queryBuilder = queryBuilder.onBuildKnex(onBuildKnex);
```

Functions registered with this method are called each time the query is built into an SQL string. This method is ran after [onBuild](/api/query-builder/other-methods.html#onbuild) methods but before [runAfter](/api/query-builder/other-methods.html#runafter) methods.

If you need to modify the SQL query at query build time, this is the place to do it in addition to `onBuild`. The only difference between `onBuildKnex` and `onBuild` is that in `onBuild` you can modify the objection's query builder. In `onBuildKnex` the objection builder has been compiled into a knex query builder and any modifications to the objection builder will be ignored.

Unlike the `run` methods (`runAfter`, `runBefore` etc.) these must be synchronous. Also you should not register any `run` methods from these. You should _only_ call the query building methods of the **knexBuilder** provided as a parameter.

::: warning
You should never call any query building (or any other mutating) method on the `objectionBuilder` in this function. If you do, those calls will get ignored. At this point the query builder has been compiled into a knex query builder and you should only modify that. You can call non mutating methods like `hasSelects`, `hasWheres` etc. on the objection builder.
:::

##### Arguments

| Argument    | Type                                                                   | Description                  |
| ----------- | ---------------------------------------------------------------------- | ---------------------------- |
| onBuildKnex | function(`KnexQueryBuilder`,&nbsp;[QueryBuilder](/api/query-builder/)) | The function to be executed. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const query = Person.query();

query.onBuildKnex((knexBuilder, objectionBuilder) => {
  knexBuilder.where('id', 1);
});
```

## runAfter()

```js
queryBuilder = queryBuilder.runAfter(runAfter);
```

Registers a function to be called when the builder is executed.

These functions are executed as the last thing before any promise handlers registered using the [then](/api/query-builder/other-methods.html#then) method. Multiple functions can be chained like [then](/api/query-builder/other-methods.html#then) methods of a promise.

##### Arguments

| Argument | Type                                                       | Description                                                                                                                                         |
| -------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| runAfter | function(result,&nbsp;[QueryBuilder](/api/query-builder/)) | The function to be executed. This function can be async. Note that it needs to return the result used for further processing in the chain of calls. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const query = Person.query();

query
  .runAfter(async (models, queryBuilder) => {
    return models;
  })
  .runAfter(async (models, queryBuilder) => {
    models.push(Person.fromJson({ name: 'Iris Vale' }));
    return models;
  });

const models = await query;
```

The return value of the callback replaces the result. In TypeScript, it also becomes the result type, so `Person.query().runAfter((people) => people.map((it) => it.name))` is a `string[]`. A callback that returns nothing makes the result `undefined`. See [runAfter() and castTo&lt;T&gt;() set the result type](/fork/typescript.md#runafter-and-castto-t-set-the-result-type).

## onError()

```js
queryBuilder = queryBuilder.onError(onError);
```

Registers an error handler. Just like `catch` but doesn't execute the query.

##### Arguments

| Argument | Type                                                      | Description                           |
| -------- | --------------------------------------------------------- | ------------------------------------- |
| onError  | function(Error,&nbsp;[QueryBuilder](/api/query-builder/)) | The function to be executed on error. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const query = Person.query();

query
  .onError(async (error, queryBuilder) => {
    // Handle `SomeError` but let other errors go through.
    if (error instanceof SomeError) {
      // This will cause the query to be resolved with an object
      // instead of throwing an error.
      return { error: 'some error occurred' };
    } else {
      return Promise.reject(error);
    }
  })
  .where('birthDate', '<', '1990-01-01');
```

## castTo()

```js
queryBuilder = queryBuilder.castTo(ModelClass);
```

```ts
queryBuilder = queryBuilder.castTo<SomeType>();
```

Sets the model class of the result rows or if no arguments are provided, simply casts the
result type to the provided type.

##### Arguments

| Argument   | Type                      | Description                                   |
| ---------- | ------------------------- | --------------------------------------------- |
| modelClass | [ModelClass](/api/model/) | The model class of the result rows. Optional. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

The following example creates a query through `Person`, joins a bunch of relations, selects
only the related `Movie`'s columns and returns the results as `Movie` instances instead
of `Person` instances.

::: code-group

```js [String]
const movies = await Person.query()
  .joinRelated('mentees.mentees.actedIn')
  .select('mentees:mentees:actedIn.*')
  .castTo(Movie);
```

```js [Object]
const movies = await Person.query()
  .joinRelated({ mentees: { mentees: { actedIn: true } } })
  .select('mentees:mentees:actedIn.*')
  .castTo(Movie);
```

:::

`castTo(Object)` returns the rows as they are, without making models. They have the names of the columns. Since 5.24.0, it also works with `withGraphFetched()` and in a modifier of a graph, for a class whose properties have the names of the columns:

```js
const movies = await Movie.query()
  .withGraphFetched('actors(asRows)')
  .modifiers({ asRows: (query) => query.select('name').castTo(Object) });
// The movies are models, and their actors are plain rows.
```

If you don't provide any arguments for the method, but provide a generic type argument, the
result is not changed but its typescript type is cast to the given generic type.

```ts
interface Named {
  name: string;
}

const result = await Movie.query()
  .select('title as name')
  .castTo<Named[]>();

console.log(result[0].name);
```

The rows are still `Movie` instances at runtime. Methods called after `castTo<T>()`, like `first()` and `throwIfNotFound()`, start from the type `T`. After `castTo(ModelClass)`, relation expressions aren't checked and the result has all relations as optional properties. See [runAfter() and castTo&lt;T&gt;() set the result type](/fork/typescript.md#runafter-and-castto-t-set-the-result-type).

## modelClass()

```js
const modelClass = queryBuilder.modelClass();
```

Gets the Model subclass this builder is bound to.

##### Return value

| Type                 | Description                                 |
| -------------------- | ------------------------------------------- |
| [Model](/api/model/) | The Model subclass this builder is bound to |

## transacting()

```js
queryBuilder = queryBuilder.transacting(transaction);
```

Sets the transaction for a query.

##### Arguments

| Argument    | Type   | Description          |
| ----------- | ------ | -------------------- |
| transaction | object | A transaction object |

##### Return value

| Type                                | Description                       |
| ----------------------------------- | --------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining |

## knex()

```js
const knex = queryBuilder.knex();
```

Returns the knex instance or transaction the query runs with: the one given to [transacting](/api/query-builder/other-methods.html#transacting), or else the one the model class is bound to. Throws if there is none.

##### Return value

| Type   | Description                              |
| ------ | ---------------------------------------- |
| object | The knex instance or transaction object. |

## clone()

```js
const clone = queryBuilder.clone();
```

Create a clone of this builder. Calls on the clone don't change this builder, and both can be [executed](#execute), also more than once.

| Type                                | Description                |
| ----------------------------------- | -------------------------- |
| [QueryBuilder](/api/query-builder/) | Clone of the query builder |

## execute()

```js
const promise = queryBuilder.execute();
```

Executes the query and returns a Promise.

A query can be executed again, e.g. by awaiting it twice, and so can its [clones](#clone). Each run does what a new query with the same calls would do:

```js
const archive = Movie.query().patch({ 'metadata:archived': true });

await archive.clone().findById(1);
await archive.clone().findById(2);
```

Since 5.21.0, that's also true for the writes. Each run after the first one makes its models from the input again, so an insert gives its rows new ids, and hooks like a `$beforeInsert()` that hashes a password start from the value that was passed in, also when the first run failed. Before, the runs shared their models. A write that was given a [model](/api/model/) still uses that model in each run: a second `insert(person)` inserts the id that the first one gave `person`, and a second `patchAndFetch(person)` throws, because the first one merged the fetched row into `person`.

##### Return value

| Type      | Description                                                 |
| --------- | ----------------------------------------------------------- |
| `Promise` | Promise that will be resolved with the result of the query. |

## stream()

```js
for await (const model of queryBuilder.stream(options)) {
  // ...
}
```

Runs the query and yields the found models one at a time, as the database sends the rows. Memory stays flat however many rows the query finds, so a query can export or process millions of rows:

```js
for await (const person of Person.query().whereNotNull('birthDate').orderBy('id').stream()) {
  await csv.write([person.id, person.name, person.birthDate]);
}
```

The query runs on the first iteration. The models are created and their `$afterFind()` hooks run as with `execute()`. Breaking out of the loop, or an error, ends the query and releases the connection, see [stopping early](/recipes/streaming.html#stopping-early). A stream that is closed while it waits for a connection of the pool never runs its query.

`stream()` throws for queries that need the whole result: writes, `first()` (and `findById()`, `findOne()`), `page()`, `range()`, `runAfter()` and `throwIfNotFound()`, `withGraphFetched()` and `withGraphJoined()`, a model class with a static `afterFind()` hook, and `$relatedQuery()` of a model class with [relatedFindQueryMutates](/api/model/static-properties.html#static-relatedfindquerymutates). See the [streaming recipe](/recipes/streaming.html) for the drivers and for streaming in a transaction.

##### Arguments

| Argument | Type   | Description |
| -------- | ------ | ----------- |
| options  | Object | Optional. Passed to the stream of the driver, as knex's `stream(options)` does: `highWaterMark`, how many rows the stream holds before it waits for the loop, and on PostgreSQL the options of `pg-query-stream`, like `batchSize`. SQLite reads the whole result first and ignores them. |

##### Return value

| Type                    | Description                                    |
| ----------------------- | ---------------------------------------------- |
| `AsyncIterableIterator` | Yields the found models, one at a time. With `await using people = Person.query().stream()`, the end of the block ends it. |

## then()

```js
const promise = queryBuilder.then(successHandler, errorHandler);
```

Executes the query and returns a Promise.

##### Arguments

| Argument       | Type     | Default  | Description             |
| -------------- | -------- | -------- | ----------------------- |
| successHandler | function | identity | Promise success handler |
| errorHandler   | function | identity | Promise error handler   |

##### Return value

| Type      | Description                                                 |
| --------- | ----------------------------------------------------------- |
| `Promise` | Promise that will be resolved with the result of the query. |

## catch()

```js
const promise = queryBuilder.catch(errorHandler);
```

Executes the query and calls `catch(errorHandler)` for the returned promise.

##### Arguments

| Argument     | Type     | Default  | Description   |
| ------------ | -------- | -------- | ------------- |
| errorHandler | function | identity | Error handler |

##### Return value

| Type      | Description                                                 |
| --------- | ----------------------------------------------------------- |
| `Promise` | Promise that will be resolved with the result of the query. |

## finally()

```js
const promise = queryBuilder.finally(callback);
```

Executes the query and calls `finally(callback)` for the returned promise. The callback is called whether the query succeeded or failed. See [knex methods](/fork/knex.md#new-methods).

##### Arguments

| Argument | Type     | Description                                    |
| -------- | -------- | ---------------------------------------------- |
| callback | function | Called after the query has succeeded or failed |

##### Return value

| Type      | Description                                                 |
| --------- | ----------------------------------------------------------- |
| `Promise` | Promise that will be resolved with the result of the query. |

## resultSize()

```js
const promise = queryBuilder.resultSize();
```

Returns the amount of rows the current query would produce without [limit](/api/query-builder/find-methods.html#limit) and [offset](/api/query-builder/find-methods.html#offset) applied. Note that this executes a copy of the query and returns a Promise.

With [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined) it counts the root models, not the joined rows, and so does the `total` of [page](/api/query-builder/other-methods.html#page). The count leaves out the orders of the query, also those of a relation's `modify`, and the left joins of the relations when nothing else in the query uses them (since 5.22.0). On MySQL, it also leaves out the subqueries that the query selects, like the number of reviews of each movie, unless the query has a `distinct()`, `groupBy()`, `having()` or a union (since 5.22.0): MySQL would run them for every row that it counts. A subquery in `raw()`, or one with an aggregate of an expression like `sum(price * amount)`, stays in the count.

This method is often more convenient than `count` which returns an array of objects instead a single number.

##### Return value

| Type              | Description                                         |
| ----------------- | --------------------------------------------------- |
| `Promise<number>` | Promise that will be resolved with the result size. |

##### Examples

```js
const query = Movie.query().where('releaseYear', '>=', 2000);

const [total, models] = await Promise.all([
  query.resultSize(),
  query.offset(100).limit(50)
]);
```

## page()

```js
queryBuilder = queryBuilder.page(page, pageSize);
```

```js
const result = await Movie.query()
  .where('releaseYear', '>=', 2000)
  .page(5, 100);

console.log(result.results.length); // --> 100
console.log(result.total); // --> 3341
```

Two queries are performed by this method: the actual query and a query to get the `total` count. The second one is left out when the page has the answer: a page with fewer rows than `pageSize` is the last one, so the total is the rows before it plus its own. It still runs for a full page, for an empty page after the first one, with [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined), and in a query builder class with a `resultSize()` of its own.

With [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched), the count of a full page runs at the same time as the queries that load the relations. In a transaction, which has one connection, it runs after them. To run it at the same time as the query of the page too, see [Counting at the same time](/recipes/paging.md#counting-at-the-same-time).

`page` and `pageSize` must be numbers that aren't negative, or strings of them, like the `'2'` of a query string. Anything else, like `page('abc', 20)` or `page(undefined, 20)`, throws, where it used to leave the limit out and read every row.

Rows with the same value in the `orderBy()` columns can be on two pages or on none, as the database can sort them in another way for each page. End the sort with the id, or set [orderPagesById](/api/model/static-properties.md#static-orderpagesbyid). See [Rows with the same value](/recipes/paging.md#rows-with-the-same-value).

`page()` throws in an update or a delete, as it counts the rows that the query finds. Use `limit()` and `offset()` there. See [Updates and deletes with a limit or an offset](/fork/knex.md#updates-and-deletes-with-a-limit-or-an-offset).

Mysql has the `SQL_CALC_FOUND_ROWS` option and `FOUND_ROWS()` function that can be used to calculate the result size, but according to my tests and [the interwebs](https://www.google.com/search?q=SQL_CALC_FOUND_ROWS+performance) the performance is significantly worse than just executing a separate count query.

Postgresql has window functions that can be used to get the total count like this `select count(*) over () as total`. The problem with this is that if the result set is empty, we don't get the total count either. (If someone can figure out a way around this, a PR is very welcome).

##### Arguments

| Argument | Type   | Description                                                        |
| -------- | ------ | ------------------------------------------------------------------ |
| page     | number | The index of the page to return. The index of the first page is 0. |
| pageSize | number | The page size                                                      |

##### Return value

| Type                                | Description                       |
| ----------------------------------- | --------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining |

## cursorPage()

```js
queryBuilder = queryBuilder.cursorPage(limit, after);
```

```js
const first = await Movie.query().where('releaseYear', '>=', 2000).orderBy('title').cursorPage(100);

console.log(first.results.length); // --> 100
console.log(first.next); // --> 'eyJrIjoiMnc0X0M0TE8iLCJ2IjpbIk5vcnRoZXJuIExpZ2h0cyIsMl19' or null on the last page

const second = await Movie.query()
  .where('releaseYear', '>=', 2000)
  .orderBy('title')
  .cursorPage(100, first.next);
```

Fetches the `limit` rows after the cursor `after`, and a cursor for the next page. This is keyset pagination: instead of skipping rows with an offset, the query asks for the rows that sort after the last row of the previous page. It doesn't count the rows, and a page deep in the result is as fast as the first one, where [page()](#page) reads and skips every row before the page. On a table of 100,000 rows with an index on the sort columns, the page at row 50,000 took 0.6 to 1 ms with `cursorPage()` and 31 to 69 ms with `page()` on MySQL 8.4, MariaDB 10.6 and 11.4.

The order is the order of the query's `orderBy()` calls, followed by the id columns that aren't among them, so that every row has its own place in the order and no row is skipped or repeated between pages. The ids go in the direction of the last sort column: `orderBy('createdAt', 'desc')` sorts by `createdAt desc, id desc` (since 5.26.0; before, by `createdAt desc, id asc`, [which no usual index has](/fork/mysql.md#cursor-pagination-uses-the-index)). Write the ids yourself for another direction, like `orderBy('createdAt', 'desc').orderBy('id')`. The rows that a join gives a model, like one for each review of a movie, have the same place: when a page ends between them, the next one skips the rest. Use [groupBy()](/api/query-builder/find-methods.md#groupby) with the ids or `whereExists()` for one row per model. Without `orderBy()`, the pages are in the order of the ids. Index the sort columns, followed by the id, for the speed. On MySQL and MariaDB, every index of an InnoDB table ends with the primary key by itself.

Where the nulls of the first sort column start or end, a page takes a second query for the rest of its rows, so that each query reads one range of the index. When the nulls come last, with `desc` on MySQL, MariaDB and SQLite and with `asc` on PostgreSQL, the last page looks for them too.

The cursor is the values of the sort columns of the last row of the page and a short hash of the names of those columns, encoded as base64url JSON. Pass it back with the same query to get the next page. `next` is `null` on the last page. The values of a cursor are always bound as values, never put in the SQL, and a cursor that `cursorPage()` didn't make for the query's sort columns is rejected with a [ValidationError](/api/types/#class-validationerror) of type `InvalidCursor` and status code 400, before the query runs. So start with the first page again when the order changes. With the same columns in the opposite order, the query reads the rows before the cursor. Cursors of older versions still work, and the pages after one keep the order of that version. A cursor isn't signed: it only tells where a page starts, so the query must still filter the rows the user may see.

Only plain column names can be sort columns, with `'asc'` or `'desc'`, also as an array like `orderBy([{ column: 'releaseYear', order: 'desc' }, 'title'])`. The sort columns must be columns of the query's table, and selected: their values are read from the models, which don't have the columns of joined tables. A sort column can be `null`: those rows come where the database sorts them, or where the [nulls](/api/query-builder/find-methods.html#orderby) of `orderBy('rating', 'desc', 'last')` puts them. A timestamp is compared with the precision of the column, also with microseconds, which a JavaScript `Date` doesn't have: the query selects the sort columns once more as text for the cursor, and those columns aren't part of the models. On MySQL and MariaDB, the cursor has the number that an `ENUM`, `SET` or `FLOAT` column is sorted by, such as the position of the `ENUM` value: the first time that a query sorts a table by some columns, `cursorPage()` reads their types with one more query, `select ... limit 0`, and remembers them. `cursorPage()` sets the limit itself, so it can't be combined with `limit()`, `offset()`, `page()`, `range()` or `first()`. It can't be used with `withGraphJoined()`, whose rows aren't one per model; [withGraphFetched()](/api/query-builder/eager-methods.html#withgraphfetched) works, and loads the relations of the page only.

A query with a `union()`, `unionAll()`, `intersect()` or `except()` can't be paged itself. Put the union in the `from()` of the query, with the name of the table as its alias:

```js
const recentOrLong = Movie.query()
  .where('releaseYear', '>=', 2020)
  .union(Movie.query().where('runtimeMinutes', '>=', 150));

const page = await Movie.query().from(recentOrLong.as('movies')).orderBy('title').cursorPage(100);
```

See also [Paging](/recipes/paging.html#cursor-pagination).

##### Arguments

| Argument | Type                   | Description                                                              |
| -------- | ---------------------- | ------------------------------------------------------------------------ |
| limit    | number                 | The number of rows of a page, a positive integer.                        |
| after    | string \| null         | The `next` cursor of the previous page. Leave it out for the first page. |

##### Return value

| Type                                | Description                                                                            |
| ----------------------------------- | -------------------------------------------------------------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. Resolves to `{ results, next }` instead of an array. |

## range()

```js
queryBuilder = queryBuilder.range(start, end);
```

Only returns the given range of results. `start` must be a number that isn't negative and `end` at least `start - 1`, or it throws.

Two queries are performed by this method: the actual query and a query to get the `total` count, which is left out when the range has the answer, as in [page()](#page).

End the sort with the id, or set [orderPagesById](/api/model/static-properties.md#static-orderpagesbyid), as in [page()](#page).

`range()` throws in an update or a delete, as it counts the rows that the query finds. Use `limit()` and `offset()` there. See [Updates and deletes with a limit or an offset](/fork/knex.md#updates-and-deletes-with-a-limit-or-an-offset).

Mysql has the `SQL_CALC_FOUND_ROWS` option and `FOUND_ROWS()` function that can be used to calculate the result size, but according to my tests and [the interwebs](https://www.google.com/search?q=SQL_CALC_FOUND_ROWS+performance) the performance is significantly worse than just executing a separate count query.

Postgresql has window functions that can be used to get the total count like this `select count(*) over () as total`. The problem with this is that if the result set is empty, we don't get the total count either. (If someone can figure out a way around this, a PR is very welcome).

##### Arguments

| Argument | Type   | Description                               |
| -------- | ------ | ----------------------------------------- |
| start    | number | The index of the first result (inclusive) |
| end      | number | The index of the last result (inclusive)  |

##### Return value

| Type                                | Description                       |
| ----------------------------------- | --------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining |

##### Examples

```js
const result = await Movie.query()
  .where('releaseYear', '>=', 2000)
  .range(0, 100);

console.log(result.results.length); // --> 101
console.log(result.total); // --> 3341
```

`range` can be called without arguments if you want to specify the limit and offset explicitly:

```js
const result = await Movie.query()
  .where('releaseYear', '>=', 2000)
  .limit(10)
  .range();

console.log(result.results.length); // --> 10
console.log(result.total); // --> 3341
```

## first()

```js
queryBuilder = queryBuilder.first(...columns);
```

If the result is an array, selects the first item. The columns are selected as with [select()](/api/query-builder/find-methods.html#select), as in knex: `first('id', 'title')` is `select('id', 'title').first()`. Before 5.5.3 they were ignored.

NOTE: This doesn't add `limit 1` to the query by default. You can override the [Model.useLimitInFirst](/api/model/static-properties.html#static-uselimitinfirst) property to change this behaviour.

Also see [findById](/api/query-builder/find-methods.html#findbyid) and [findOne](/api/query-builder/find-methods.html#findone) shorthand methods.

##### Return value

| Type                                | Description                       |
| ----------------------------------- | --------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining |

##### Examples

```js
const firstPerson = await Person.query().first();

console.log(firstPerson.name);

const firstMovie = await Movie.query().orderBy('releaseYear').first('id', 'title');
```

## throwIfNotFound()

```js
queryBuilder = queryBuilder.throwIfNotFound(data);
```

Causes a [Model.NotFoundError](/api/types/#class-notfounderror) to be thrown if the query result is empty.

You can replace `Model.NotFoundError` with your own error by implementing the static [Model.createNotFoundError(ctx)](/api/model/static-methods.html#static-createnotfounderror) method.

##### Arguments

| Argument | Type   | Description                                                                                                                                                                                                                                                                                                                      |
| -------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| data     | object | optional object with custom data may contain any property such as message, type. The object is returned in the error thrown under the `data` property. A special case is for the optional message property. This is used to set the title of the error. These extra properties can be leveraged in the error handling middleware |

##### Return value

| Type                                | Description                       |
| ----------------------------------- | --------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining |

##### Examples

```js
try {
  await Movie.query()
    .where('title', 'Low Tide')
    .andWhere('releaseYear', 2024)
    .throwIfNotFound({
      message: `Custom message returned`,
      type: `Custom type`
    });
} catch (err) {
  // No results found.
  console.log(err instanceof Movie.NotFoundError); // --> true
}
```

## timeout()

```js
queryBuilder = queryBuilder.timeout(milliseconds, { cancel });
```

Rejects the query with a `KnexTimeoutError` when it takes longer than the time, and with `{ cancel: true }` cancels it in the database too. See [knex documentation](https://knexjs.org/guide/query-builder.html#timeout).

The timeout applies to each query that the query runs, also those it starts: the queries of [insertGraph()](/api/query-builder/mutate-methods.html#insertgraph) and [upsertGraph()](/api/query-builder/mutate-methods.html#upsertgraph), those of the relations of [withGraphFetched()](/api/query-builder/eager-methods.html#withgraphfetched), the fetch of `insertAndFetch()` and the `*AndFetch*()` methods, and the count of [page()](#page). A query that has its own `timeout()`, like one in `modifyGraph()`, keeps it. Each query gets the whole time: the time bounds each query, not all of them together.

It doesn't apply to [stream()](#stream): knex has no timeout for streams. Use `signal(AbortSignal.timeout(milliseconds))` there, see [signal()](#signal).

```js
const people = await Person.query()
  .withGraphFetched('movies.reviews')
  .timeout(2000, { cancel: true });
```

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## signal()

```js
queryBuilder = queryBuilder.signal(abortSignal);
```

Stops the query when the [AbortSignal](https://nodejs.org/api/globals.html#class-abortsignal) is aborted, and rejects it with `signal.reason`, like `fetch()` does: an `AbortError` from `controller.abort()`, or the value given to `controller.abort(reason)`.

- A signal that is already aborted rejects the query before it runs anything, its hooks included.
- A query that waits for a connection when the signal is aborted rejects right away, and never runs.
- A query that runs when the signal is aborted is cancelled in the database on MySQL, MariaDB and PostgreSQL (with the `pg` driver): `KILL QUERY` or `pg_cancel_backend()`, sent on a connection of its own. The query rejects once the database has stopped it. On SQLite and the other databases the query finishes first, and then rejects.
- The signal reaches the queries that the query starts, like [timeout()](#timeout): the queries of [insertGraph()](/api/query-builder/mutate-methods.html#insertgraph) and [upsertGraph()](/api/query-builder/mutate-methods.html#upsertgraph), those of the relations of [withGraphFetched()](/api/query-builder/eager-methods.html#withgraphfetched), the fetch of the `*AndFetch()` methods, and the count of [page()](#page) and [resultSize()](#resultsize). The ones that haven't started don't run.
- [stream()](#stream) ends its query when the signal is aborted, and the loop rejects with the reason.
- In a transaction, where all queries share a connection, a query with a signal waits for the queries before it, and those after it wait for its end (since 5.21.0). The database cancels whatever the connection runs, so an abort stops only this query. If the signal is aborted before its turn, it never runs. In a transaction from `knex.transaction()`, this counts the queries from its first `signal()` on. PostgreSQL fails the queries after a cancelled one, so run it in a nested transaction there to go on.

```js
const controller = new AbortController();
req.on('close', () => controller.abort());

const people = await Person.query()
  .withGraphFetched('movies.reviews')
  .signal(controller.signal);
```

`AbortSignal.timeout(ms)` gives a signal that aborts after a time, and `AbortSignal.any([a, b])` one that aborts with the first of two.

A cancelled query may have done its work already: a write that the database finished before the cancel arrived stays written. Run writes that must happen together in a transaction, and give the signal [to the transaction](/guide/transactions.md#stopping-a-transaction): every query in it gets the signal, and an abort rolls it back.

The connection of a cancelled query is closed, not lent again, since a cancel that arrives late could stop the next query of the connection. knex logs `Connection Error: objection cancelled a query on this connection because its AbortSignal was aborted` when its pool closes it; the `log.warn` option of the knex config takes these messages. See [Cancelling queries](/recipes/cancelling-queries.md).

##### Arguments

| Argument | Type        | Description                         |
| -------- | ----------- | ----------------------------------- |
| signal   | AbortSignal | The signal that stops the query.    |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## sqlTags()

```js
queryBuilder = queryBuilder.sqlTags(tags);
```

Adds the tags to the end of the SQL of the query, and of the queries it starts, as a comment in the [sqlcommenter](https://google.github.io/sqlcommenter/spec/) format, so that the database's process list and monitoring tools show where a query comes from:

```js
await Movie.query().withGraphFetched('reviews').sqlTags({ report: 'monthly' });
// select `movies`.* from `movies` /*report='monthly'*/
// select `reviews`.* from `reviews` where ... /*report='monthly'*/
```

- A value is a string, a number or a boolean. A `null` or `undefined` value leaves its tag out, and anything else throws a `TypeError`.
- The keys are sorted, and the keys and values percent-encoded: everything but letters, digits and `-_.~`. A tag can't end the comment, or make it SQL that MySQL runs (`/*!`) or an optimizer hint (`/*+`).
- Like [signal()](#signal), the tags reach the queries that the query starts: those of the relations of [withGraphFetched()](/api/query-builder/eager-methods.html#withgraphfetched), of [insertGraph()](/api/query-builder/mutate-methods.html#insertgraph) and [upsertGraph()](/api/query-builder/mutate-methods.html#upsertgraph), and the count of [page()](#page) and [resultSize()](#resultsize).
- Several calls merge their tags. They join the tags of [withSqlTags()](/api/objection/#withsqltags), and win for the keys that both have.
- The comment is added when the query runs, so knex's `query` events see it, but [toKnexQuery()](#toknexquery) and `toString()` don't.

See [Tagging queries with the request](/recipes/tagging-queries.md).

##### Arguments

| Argument | Type   | Description                                                   |
| -------- | ------ | ------------------------------------------------------------- |
| tags     | Object | The tags: strings, numbers or booleans, by the name of the tag. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## usePrimary()

```js
queryBuilder = queryBuilder.usePrimary();
```

Runs a query that would run on a read replica of [Model.replicas()](/api/model/static-methods.html#static-replicas) on the primary instead, with the queries it starts, like those of the relations of [withGraphFetched()](/api/query-builder/eager-methods.html#withgraphfetched) and the count of [page()](#page). For a read right after a write, which a replica may not have yet:

```js
await Movie.query().findById(1).patch({ title: 'Alien' });
const movie = await Movie.query().findById(1).withGraphFetched('reviews').usePrimary();
```

[withPrimary()](/api/objection/#withprimary) does the same for every query of a function. A model class without replicas runs every query on the primary anyway.

See [Read replicas](/recipes/read-replicas.md).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## connection()

Runs the query on a connection of the driver, like a client that you took from a `pg` pool. See [knex documentation](https://knexjs.org/guide/query-builder.html#connection). To run a query in a transaction, pass the transaction to `query(trx)` or use [transacting()](#transacting).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## options()

Passes options to the database driver, like `{ nestTables: true }` for mysql2. See [knex documentation](https://knexjs.org/guide/query-builder.html#options)

Like [timeout()](#timeout), the options reach the queries that the query starts, unless a query has its own `options()`.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## off()

Calls knex's `off()` on the knex query when the query is built. It isn't in the TypeScript types.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## modify()

Works like `knex`'s [modify](https://knexjs.org/guide/query-builder.html#modify) function but in addition you can specify a [modifier](/api/model/static-properties.html#static-modifiers) by providing modifier names.

See the [modifier](/recipes/modifiers.html) recipe for examples of the things you can do with modifiers.

The conditions of the modifier are added without parentheses, so put an `orWhere()` in a callback. See [An orWhere() in a modifier](/recipes/modifiers.md#an-orwhere-in-a-modifier).

##### Arguments

| Argument    | Type                                                                                            | Description                                                                                                                                                                                                                                                          |
| ----------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| modifier    | function([QueryBuilder](/api/query-builder/))&nbsp;&#124;&nbsp;string&nbsp;&#124;&nbsp;string[] | The modify callback function, receiving the builder as its first argument, followed by the optional arguments. If a string or an array of strings is provided, the corresponding [modifier](/api/model/static-properties.html#static-modifiers) is executed instead. |
| \*arguments | ...any                                                                                          | The optional arguments passed to the modify function                                                                                                                                                                                                                 |

##### Examples

The first argument can be a name of a [model modifier](/api/model/static-properties.html#static-modifiers). The rest of the arguments are passed as arguments for the modifier.

```js
Person.query().modify('someModifier', 'foo', 1);
```

You can also pass an array of modifier names:

```js
Person.query().modify(['someModifier', 'someOtherModifier'], 'foo', 1);
```

The first argument can be a function:

```js
function modifierFunc(query, arg1, arg2) {
  query.where(arg1, arg2);
}

Person.query().modify(modifierFunc, 'foo', 1);
```

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## filters()

```js
queryBuilder = queryBuilder.filters(filters);
const filters = queryBuilder.filters();
```

Turns on the [named filters](/api/model/static-properties.html#static-filters) of the models, by name, with their arguments. They apply to this query and to every query it starts: the child queries of `withGraphFetched()`, the joins of `withGraphJoined()` and `joinRelated()`, the reads and writes of `insertGraph()` and `upsertGraph()`, the fetch of the `*AndFetch()` methods, and the subqueries of the query, like `relatedQuery()` in a `select()`. Each of these queries applies the filters that its model class declares, and leaves out the others. A filter adds its conditions in its own parentheses, so an `orWhere()` can't get around it.

Finds, `patch()`, `update()` and `delete()` are filtered, and so are the rows that the `merge()` of an insert updates, the rows that `relate()` relates, and the related rows that `unrelate()` of a has-many relation changes. The new rows of an insert aren't, and neither are the keys that a write puts in a row. A second call adds to the filters, and a filter's argument can be replaced. In a modifier of a relation, `filters()` applies to that relation and the relations below it.

Throws when no model class that the query's model class reaches through its relations declares a name, and when an argument is `undefined`. Without arguments, returns the filters of the query.

See the [named filters recipe](/recipes/named-filters.md) for more examples, and what filters don't do.

##### Arguments

| Argument | Type   | Description                                                                                |
| -------- | ------ | ------------------------------------------------------------------------------------------ |
| filters  | Object | The names of the filters and their arguments. A filter without an argument takes `true`. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const people = await Person.query()
  .filters({ tenant: req.user.tenantId })
  .withGraphFetched('pets');
```

## modifiers()

Registers modifiers for the query.

You can call this method without arguments to get the currently registered modifiers.

See the [modifier recipe](/recipes/modifiers.html) for more info and examples.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

::: code-group

```js [String]
const people = await Person.query()
  .modifiers({
    selectFields: query => query.select('id', 'name'),
    // In the following modifier, `bornAfter` is a modifier
    // registered in Person.modifiers object. Query modifiers
    // can be used to bind arguments to model modifiers like this.
    bornAfter1980: query => query.modify('bornAfter', '1980-01-01')
  })
  .modify('selectFields')
  .withGraphFetched('mentees(selectFields, bornAfter1980)');
```

```js [Object]
const people = await Person.query()
  .modifiers({
    selectFields: query => query.select('id', 'name'),
    // In the following modifier, `bornAfter` is a modifier
    // registered in Person.modifiers object. Query modifiers
    // can be used to bind arguments to model modifiers like this.
    bornAfter1980: query => query.modify('bornAfter', '1980-01-01')
  })
  .modify('selectFields')
  .withGraphFetched({ mentees: { $modify: ['selectFields', 'bornAfter1980'] } });
```

:::

You can get the currently registered modifiers by calling the method without arguments.

```js
const modifiers = query.modifiers();
```
