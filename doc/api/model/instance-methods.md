# Instance Methods

All instance methods start with the character `$` to prevent them from colliding with the database column names.

## $query()

```js
const queryBuilder = person.$query(transactionOrKnex);
```

Creates a query builder for this model instance.

All queries built using the returned builder only affect this instance.

##### Arguments

| Argument          | Type   | Description                                                                                                                                                        |
| ----------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| transactionOrKnex | object | Optional transaction or knex instance for the query. This can be used to specify a transaction or even a different database for a query. Falsy values are ignored. |

##### Return value

| Type                                | Description   |
| ----------------------------------- | ------------- |
| [QueryBuilder](/api/query-builder/) | query builder |

##### Examples

Re-fetch an item from the database:

```js
// If you need to refresh the same instance you can do this:
const reFetchedPerson = await person.$query();

// Note that `person` did not get modified by the fetch.
person.$set(reFetchedPerson);
```

Insert a new item to database:

```js
const mia = await Person.fromJson({ name: 'Mia Stone' })
  .$query()
  .insert();

console.log(mia.id);
```

Patch an item:

```js
await person.$query().patch({ birthDate: '1970-03-02' });

console.log('person updated');
```

Delete an item.

```js
await person.$query().delete();

console.log('person deleted');
```

## $relatedQuery()

```js
const builder = person.$relatedQuery(relationName, transactionOrKnex);
```

Use this to build a query that only affects items related through a relation.

See the examples below and [here](/guide/query-examples.html#relation-queries).

::: tip
This method is a shortcut for this call to the static [relatedQuery](/api/model/static-methods.html#static-relatedquery) method:

```js
const builder = Person.relatedQuery(relationName, transactionOrKnex).for(
  person
);
```

The one difference is the result of a find query for a to-one relation (`BelongsToOneRelation`, `HasOneRelation`, `HasOneThroughRelation`). `$relatedQuery()` resolves to the related model, or `undefined` if there is none. The static `relatedQuery()` always resolves to an array.
:::

##### Arguments

| Argument          | Type   | Description                                                                                                                                                        |
| ----------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| relationName      | string | The name of the relation to query.                                                                                                                                 |
| transactionOrKnex | object | Optional transaction or knex instance for the query. This can be used to specify a transaction or even a different database for a query. Falsy values are ignored. |

##### Return value

| Type                                | Description     |
| ----------------------------------- | --------------- |
| [QueryBuilder](/api/query-builder/) | A query builder |

##### Examples

Fetch all items related to an item through a relation:

```js
const movies = await person.$relatedQuery('directedMovies');

console.log(person.name, 'has directed', movies.length, 'movies');
```

The related query is just like any other query. All knex and objection query builder methods are available:

```js
const recentAndShortMovies = await person
  .$relatedQuery('directedMovies')
  .select('movies.*', 'people.name as directorName')
  .where('releaseYear', '>=', 2020)
  .orWhere('runtimeMinutes', '<', 100)
  .innerJoin('people', 'people.id', 'movies.directorId')
  .orderBy('movies.title');

// All the recent and short movies have the director's name
// "Ada Brook" joined as the `directorName` property.
console.log(recentAndShortMovies);
```

This inserts a new item to the database and binds it to the owner item as defined by the relation (by default):

```js
const quietHarbor = await person
  .$relatedQuery('directedMovies')
  .insert({ title: 'Quiet Harbor', releaseYear: 2025 });

console.log(quietHarbor.id);
```

To attach an existing item to a relation the `relate` method can be used. In this example the movie `paperMoons` already exists in the database but it isn't related to `person` through the `directedMovies` relation. We can make the connection like this:

```js
await person.$relatedQuery('directedMovies').relate(paperMoons.id);

console.log('paperMoons is now related to person through directedMovies relation');
```

The connection can be removed using the `unrelate` method. Again, this doesn't delete the related model. Only the connection is removed. For example in the case of ManyToMany relation the join table entries are deleted.

```js
await person
  .$relatedQuery('directedMovies')
  .unrelate()
  .where('id', paperMoons.id);

console.log('person is no longer the director of paperMoons');
```

Related items can be deleted using the delete method. Note that in the case of ManyToManyRelation the join table entries are not deleted. You should use `ON DELETE CASCADE` in your database migrations to make the database properly delete the join table rows when either end of the relation is deleted. Naturally the delete query can be chained with any query building methods.

```js
await person
  .$relatedQuery('directedMovies')
  .delete()
  .where('releaseYear', '<', 2020);

console.log('person no longer has any movies from before 2020');
```

`update` and `patch` can be used to update related models. Only difference between the mentioned methods is that `update` validates the input objects using the related model class's full schema and `patch` ignores the `required` property of the schema. Use `update` when you want to update _all_ properties of a model and `patch` when only a subset should be updated.

```js
const numUpdated = await person
  .$relatedQuery('directedMovies')
  .update({ title: 'Paper Moons', releaseYear: 2021, runtimeMinutes: 97 })
  .where('id', paperMoons.id);

console.log(numUpdated, 'movie was updated');

// This query will be rejected assuming that `title`
// is a required property for a Movie.
await person
  .$relatedQuery('directedMovies')
  .update({ runtimeMinutes: 100 })
  .where('releaseYear', '<', 2020);

// This query will succeed.
await person
  .$relatedQuery('directedMovies')
  .patch({ runtimeMinutes: 100 })
  .where('releaseYear', '<', 2020);

console.log('all the movies person directed before 2020 are now 100 minutes long');
```

## $beforeInsert()

```js
class Person extends Model {
  async $beforeInsert(queryContext) {
    await super.$beforeInsert(queryContext);
    await this.doPossiblyAsyncStuff();
  }
}
```

Called before a model is inserted into the database.

You can return a promise from this function if you need to do asynchronous stuff. You can also throw an exception to abort the insert and reject the query. This can be useful if you need to do insert specific validation.

If you start a query from this hook, make sure you specify `queryContext.transaction` as it's connection to make sure the query takes part in the same transaction as the parent query. See the example below.

##### Arguments

| Argument     | Type   | Description                                                                                           |
| ------------ | ------ | ----------------------------------------------------------------------------------------------------- |
| queryContext | Object | The context object of the insert query. See [context](/api/query-builder/other-methods.html#context). |

##### Return value

| Type                                                                                                        | Description                                                  |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| [Promise](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise)<br>void | Promise or void depending whether your hook is async or not. |

##### Examples

The current query's transaction/knex instance can always be accessed through `queryContext.transaction`.

```js
class Person extends Model {
  async $beforeInsert(queryContext) {
    await super.$beforeInsert(queryContext);
    // This can always be done even if there is no running
    // transaction. In that case `queryContext.transaction`
    // returns the normal knex instance. This makes sure that
    // the query is not executed outside the original query's
    // transaction.
    await SomeModel.query(queryContext.transaction).insert(whatever);
  }
}
```

## $afterInsert()

```js
class Person extends Model {
  async $afterInsert(queryContext) {
    await super.$afterInsert(queryContext);
    await this.doPossiblyAsyncStuff();
  }
}
```

Called after a model has been inserted into the database.

You can return a promise from this function if you need to do asynchronous stuff.

##### Arguments

| Argument     | Type   | Description                                                                                           |
| ------------ | ------ | ----------------------------------------------------------------------------------------------------- |
| queryContext | Object | The context object of the insert query. See [context](/api/query-builder/other-methods.html#context). |

##### Return value

| Type                                                                                                        | Description                                                  |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| [Promise](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise)<br>void | Promise or void depending whether your hook is async or not. |

##### Examples

The current query's transaction/knex instance can always be accessed through `queryContext.transaction`.

```js
class Person extends Model {
  async $afterInsert(queryContext) {
    await super.$afterInsert(queryContext);
    // This can always be done even if there is no running transaction. In that
    // case `queryContext.transaction` returns the normal knex instance. This
    // makes sure that the query is not executed outside the original query's
    // transaction.
    await SomeModel.query(queryContext.transaction).insert(whatever);
  }
}
```

## $beforeUpdate()

```js
class Person extends Model {
  async $beforeUpdate(opt, queryContext) {
    await super.$beforeUpdate(opt, queryContext);
    await this.doPossiblyAsyncStuff();
  }
}
```

Called before a model instance is updated.

You can return a promise from this function if you need to do asynchronous stuff. You can also throw an exception to abort the update and reject the query. This can be useful if
you need to do update specific validation.

This method is also called before a model is patched. Therefore all the model's properties may not exist. You can check if the update operation is a patch by checking the `opt.patch` boolean.

Inside the hook, `this` contains the values to be updated. If (and only if) the query is started for an existing model instance using [\$query](/api/model/instance-methods.html#query), `opt.old` object contains the old values. The old values are never fetched from the database implicitly. For non-instance queries the `opt.old` object is `undefined`. See the examples.

##### Arguments

| Argument     | Type                                          | Description                                                                                           |
| ------------ | --------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| opt          | [ModelOptions](/api/types/#type-modeloptions) | Update options.                                                                                       |
| queryContext | Object                                        | The context object of the update query. See [context](/api/query-builder/other-methods.html#context). |

##### Return value

| Type                                                                                                        | Description                                                  |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| [Promise](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise)<br>void | Promise or void depending whether your hook is async or not. |

##### Examples

The current query's transaction/knex instance can always be accessed through `queryContext.transaction`.

```js
class Person extends Model {
  async $beforeUpdate(opt, queryContext) {
    await super.$beforeUpdate(opt, queryContext);
    // This can always be done even if there is no running transaction.
    // In that case `queryContext.transaction` returns the normal knex
    // instance. This makes sure that the query is not executed outside
    // the original query's transaction.
    await SomeModel.query(queryContext.transaction).insert(whatever);
  }
}
```

Note that the `opt.old` object is only populated for instance queries started with `$query`:

```js
somePerson.$query().update(newValues);
```

For the following query `opt.old` is `undefined` because there is no old object in the JavaScript side. objection.js doesn't fetch the old values even if they existed in the database
for performance and simplicity reasons.

```js
Person.query()
  .update(newValues)
  .where('mentorId', 1);
```

## $afterUpdate()

```js
class Person extends Model {
  async $afterUpdate(opt, queryContext) {
    await super.$afterUpdate(opt, queryContext);
    await this.doPossiblyAsyncStuff();
  }
}
```

Called after a model instance is updated.

You can return a promise from this function if you need to do asynchronous stuff.

This method is also called after a model is patched. Therefore all the model's properties may not exist. You can check if the update operation is a patch by checking the `opt.patch` boolean.

Inside the hook, `this` contains the values to be updated. If (and only if) the query is started for an existing model instance using [\$query](/api/model/instance-methods.html#query), `opt.old` object contains the old values. The old values are never fetched from the database implicitly. For non-instance queries the `opt.old` object is `undefined`. See the examples.

##### Arguments

| Argument     | Type                                          | Description                                                                                           |
| ------------ | --------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| opt          | [ModelOptions](/api/types/#type-modeloptions) | Update options.                                                                                       |
| queryContext | Object                                        | The context object of the update query. See [context](/api/query-builder/other-methods.html#context). |

##### Return value

| Type                                                                                                        | Description                                                  |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| [Promise](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise)<br>void | Promise or void depending whether your hook is async or not. |

##### Examples

The current query's transaction/knex instance can always be accessed through `queryContext.transaction`.

```js
class Person extends Model {
  async $afterUpdate(opt, queryContext) {
    await super.$afterUpdate(opt, queryContext);
    // This can always be done even if there is no running transaction.
    // In that case `queryContext.transaction` returns the normal knex
    // instance. This makes sure that the query is not executed
    // outside the original query's transaction.
    await SomeModel.query(queryContext.transaction).insert(whatever);
  }
}
```

Note that the `opt.old` object is only populated for instance queries started with `$query`:

```js
somePerson.$query().update(newValues);
```

For the following query `opt.old` is `undefined` because there is no old object in the JavaScript side. objection.js doesn't fetch the old values even if they existed in the database for performance and simplicity reasons.

```js
Person.query()
  .update(newValues)
  .where('mentorId', 1);
```

## $beforeDelete()

```js
class Person extends Model {
  async $beforeDelete(queryContext) {
    await super.$beforeDelete(queryContext);
    await doPossiblyAsyncStuff();
  }
}
```

Called before a model is deleted.

You can return a promise from this function if you need to do asynchronous stuff.

::: warning
This method is only called for instance deletes started with [\$query()](/api/model/instance-methods.html#query) method. All hooks are instance methods. For deletes there is no instance for which to call the hook, except when [\$query()](/api/model/instance-methods.html#query) is used. Objection doesn't fetch the item just to call the hook for it to ensure predictable performance and prevent a whole class of concurrency bugs.
:::

##### Arguments

| Argument     | Type   | Description                                                                                           |
| ------------ | ------ | ----------------------------------------------------------------------------------------------------- |
| queryContext | Object | The context object of the delete query. See [context](/api/query-builder/other-methods.html#context). |

##### Return value

| Type                                                                                                        | Description                                                  |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| [Promise](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise)<br>void | Promise or void depending whether your hook is async or not. |

##### Examples

The current query's transaction/knex instance can always be accessed through `queryContext.transaction`.

```js
class Person extends Model {
  async $beforeDelete(queryContext) {
    await super.$beforeDelete(queryContext);
    // This can always be done even if there is no running transaction.
    // In that case `queryContext.transaction` returns the normal knex
    // instance. This makes sure that the query is not executed outside
    // the original query's transaction.
    await SomeModel.query(queryContext.transaction).insert(whatever);
  }
}
```

## $afterDelete()

```js
class Person extends Model {
  async $afterDelete(queryContext) {
    await super.$afterDelete(queryContext);
    await this.doPossiblyAsyncStuff();
  }
}
```

Called after a model is deleted.

You can return a promise from this function if you need to do asynchronous stuff.

::: warning
This method is only called for instance deletes started with [\$query()](/api/model/instance-methods.html#query) method. All hooks are instance methods. For deletes there is no instance for which to call the hook, except when [\$query()](/api/model/instance-methods.html#query) is used. Objection doesn't fetch the item just to call the hook for it to ensure predictable performance and prevent a whole class of concurrency bugs.
:::

##### Arguments

| Argument     | Type   | Description                                                                                           |
| ------------ | ------ | ----------------------------------------------------------------------------------------------------- |
| queryContext | Object | The context object of the delete query. See [context](/api/query-builder/other-methods.html#context). |

##### Return value

| Type                                                                                                        | Description                                                  |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| [Promise](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise)<br>void | Promise or void depending whether your hook is async or not. |

##### Examples

The current query's transaction/knex instance can always be accessed through `queryContext.transaction`.

```js
class Person extends Model {
  async $afterDelete(queryContext) {
    await super.$afterDelete(queryContext);
    // This can always be done even if there is no running transaction. In that
    // case `queryContext.transaction` returns the normal knex instance. This
    // makes sure that the query is not executed outside the original query's
    // transaction.
    await SomeModel.query(queryContext.transaction).insert(whatever);
  }
}
```

## $afterFind()

```js
class Person extends Model {
  $afterFind(queryContext) {
    return doPossiblyAsyncStuff();
  }
}
```

Called after a model is fetched.

This method is _not_ called for insert, update or delete operations.

You can return a promise from this function if you need to do asynchronous stuff.

##### Arguments

| Argument     | Type   | Description                                                                                         |
| ------------ | ------ | --------------------------------------------------------------------------------------------------- |
| queryContext | Object | The context object of the find query. See [context](/api/query-builder/other-methods.html#context). |

##### Return value

| Type                                                                                                        | Description                                                  |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| [Promise](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Promise)<br>void | Promise or void depending whether your hook is async or not. |

##### Examples

The current query's transaction/knex instance can always be accessed through `queryContext.transaction`.

```js
class Person extends Model {
  $afterFind(queryContext) {
    // This can always be done even if there is no running transaction.
    // In that case `queryContext.transaction` returns the normal knex
    // instance. This makes sure that the query is not executed outside
    // the original query's transaction.
    return SomeModel.query(queryContext.transaction).insert(whatever);
  }
}
```

## $clone()

```js
const clone = modelInstance.$clone(options);
```

Returns a (deep) copy of a model instance.

If the item to be cloned has instances of [Model](/api/model/) as properties (or arrays of them) they are cloned using their `$clone()` method. A shallow copy without relations can be created by passing the `shallow: true` option.

##### Arguments

| Argument | Type                                          | Description      |
| -------- | --------------------------------------------- | ---------------- |
| opt      | [CloneOptions](/api/types/#type-cloneoptions) | Optional options |

##### Return value

| Type                 | Description          |
| -------------------- | -------------------- |
| [Model](/api/model/) | Deep clone of `this` |

##### Examples

```js
const shallowClone = modelInstance.$clone({ shallow: true });
```

## toJSON()

```js
const jsonObj = modelInstance.toJSON(opt);
```

Exports this model as a JSON object.

See [this section](/api/model/overview.html#model-data-lifecycle) for more information.

##### Arguments

| Argument | Type                                            | Description      |
| -------- | ----------------------------------------------- | ---------------- |
| opt      | [ToJsonOptions](/api/types/#type-tojsonoptions) | Optional options |

##### Return value

| Type   | Description             |
| ------ | ----------------------- |
| Object | Model as a JSON object. |

##### Examples

```js
const shallowObj = modelInstance.toJSON({ shallow: true, virtuals: false });
```

```js
const onlySomeVirtuals = modelInstance.toJSON({ virtuals: ['displayTitle'] });
```

## $toJson()

Alias for [toJSON](/api/model/instance-methods.html#tojson)

## $toDatabaseJson()

```js
const row = modelInstance.$toDatabaseJson();
```

Exports this model as a database JSON object.

This method is called internally to convert a model into a database row.

See [this section](/api/model/overview.html#model-data-lifecycle) for more information.

##### Return value

| Type   | Description   |
| ------ | ------------- |
| Object | Database row. |

## $parseDatabaseJson()

```js
class Person extends Model {
  $parseDatabaseJson(json) {
    // Remember to call the super class's implementation.
    json = super.$parseDatabaseJson(json);
    // Do your conversion here.
    return json;
  }
}
```

This is called when a [Model](/api/model/) instance is created from a database JSON object. This method converts the JSON object from the database format to the internal format.

You can override this method to carry out whatever conversions you want for the data when it's fetched from the database, before it's converted into a model instance. See [this section](/api/model/overview.html#model-data-lifecycle) for more information.

There are a couple of requirements for the implementation:

1. This function must be pure. It shouldn't have any side effects because it is called from "unexpected" places (for example to determine if your model somehow transforms column names between db and code).

2. This function must be able to handle any subset of the model's properties coming in.You cannot assume that some column is present in the `json` object as it depends on the select statement. There can also be additional columns because of joins, aliases etc. This method must also be prepared for null values in _any_ property of the `json` object.

##### Arguments

| Argument | Type   | Description                      |
| -------- | ------ | -------------------------------- |
| json     | Object | The JSON POJO in database format |

##### Return value

| Type   | Description                      |
| ------ | -------------------------------- |
| Object | The JSON POJO in internal format |

## $formatDatabaseJson()

```js
class Person extends Model {
  $formatDatabaseJson(json) {
    // Remember to call the super class's implementation.
    json = super.$formatDatabaseJson(json);
    // Do your conversion here.
    return json;
  }
}
```

This is called when a [Model](/api/model/) is converted to database format.

You can override this method to carry out whatever conversions you want for the data when it's being sent to the database driver. See [this section](/api/model/overview.html#model-data-lifecycle) for more information.

There are a couple of requirements for the implementation:

1. This function must be pure. It shouldn't have any side effects because it is called from "unexpected" places (for example to determine if your model somehow transforms column names between db and code).

2. This function must be able to handle any subset of the model's properties coming in. You cannot assume that some property is present in the `json` object. There can also be additional properties. This method must also be prepared for null values in _any_ property of the `json` object.

##### Arguments

| Argument | Type   | Description                      |
| -------- | ------ | -------------------------------- |
| json     | Object | The JSON POJO in internal format |

##### Return value

| Type   | Description                      |
| ------ | -------------------------------- |
| Object | The JSON POJO in database format |

## $parseJson()

```js
class Person extends Model {
  $parseJson(json, opt) {
    // Remember to call the super class's implementation.
    json = super.$parseJson(json, opt);
    // Do your conversion here.
    return json;
  }
}
```

This is called when a [Model](/api/model/) is created from a JSON object. Converts the JSON object from the external format to the internal format.

You can override this method to carry out whatever conversions you want for the data when a model instance is being created from external data. See [this section](/api/model/overview.html#model-data-lifecycle) for more information.

There are a couple of requirements for the implementation:

1. This function must be pure. It shouldn't have any side effects because it is called from "unexpected" places (for example to determine if your model somehow transforms column names between db and code).

2. This function must be able to handle any subset of the model's properties coming in. You cannot assume that some property is present in the `json` object. There can also be additional properties. This method must also be prepared for null values in _any_ property of the `json` object.

##### Arguments

| Argument | Type                                          | Description                      |
| -------- | --------------------------------------------- | -------------------------------- |
| json     | Object                                        | The JSON POJO in external format |
| opt      | [ModelOptions](/api/types/#type-modeloptions) | Optional options                 |

##### Return value

| Type   | Description                      |
| ------ | -------------------------------- |
| Object | The JSON POJO in internal format |

## $formatJson()

```js
class Person extends Model {
  $formatJson(json) {
    // Remember to call the super class's implementation.
    json = super.$formatJson(json);
    // Do your conversion here.
    return json;
  }
}
```

This is called when a [Model](/api/model/) is converted to JSON. Converts the JSON object from the internal format to the external format.

You can override this method to carry out whatever conversions you want for the data when a model instance is being converted into external representation. See [this section](/api/model/overview.html#model-data-lifecycle) for more information.

There are a couple of requirements for the implementation:

1. This function must be pure. It shouldn't have any side effects because it is called from "unexpected" places (for example to determine if your model somehow transforms column names between db and code).

2. This function must be able to handle any subset of the model's properties coming in. You cannot assume that some column is present in the `json` object as it depends on the select statement. There can also be additional columns because of joins, aliases etc. This method must also be prepared for null values in _any_ property of the `json` object.

##### Arguments

| Argument | Type   | Description                      |
| -------- | ------ | -------------------------------- |
| json     | Object | The JSON POJO in internal format |

##### Return value

| Type   | Description                      |
| ------ | -------------------------------- |
| Object | The JSON POJO in external format |

## $setJson()

```js
modelInstance.$setJson(json, opt);
```

Sets the values from a JSON object.

Validates the JSON before setting values.

##### Arguments

| Argument | Type                                          | Description          |
| -------- | --------------------------------------------- | -------------------- |
| json     | Object                                        | The JSON POJO to set |
| opt      | [ModelOptions](/api/types/#type-modeloptions) | Optional options     |

##### Return value

| Type                 | Description         |
| -------------------- | ------------------- |
| [Model](/api/model/) | `this` for chaining |

## $setDatabaseJson()

```js
modelInstance.$setDatabaseJson(json);
```

Sets the values from a JSON object in database format.

##### Arguments

| Argument | Type   | Description                      |
| -------- | ------ | -------------------------------- |
| json     | Object | The JSON POJO in database format |

##### Return value

| Type                 | Description         |
| -------------------- | ------------------- |
| [Model](/api/model/) | `this` for chaining |

## $set()

```js
modelInstance.$set(json);
```

Sets the values from another model instance or object.

Unlike [\$setJson](/api/model/instance-methods.html#setjson), this doesn't call any [\$parseJson](/api/model/instance-methods.html#parsejson) hooks or validate the input. This simply sets each value in the object to this object.

##### Arguments

| Argument | Type   | Description       |
| -------- | ------ | ----------------- |
| obj      | Object | The values to set |

##### Return value

| Type                 | Description         |
| -------------------- | ------------------- |
| [Model](/api/model/) | `this` for chaining |

## $setRelated()

```js
modelInstance.$setRelated(relation, relatedModels);
```

Sets related models to a corresponding property in the object.

##### Arguments

| Argument      | Type                                               | Description                                  |
| ------------- | -------------------------------------------------- | -------------------------------------------- |
| relation      | string&#124;[Relation](/api/types/#class-relation) | Relation name or a relation instance to set. |
| relatedModels | [Model](/api/model/)&#124;[Model](/api/model/)[]   | Models to set.                               |

##### Return value

| Type                 | Description         |
| -------------------- | ------------------- |
| [Model](/api/model/) | `this` for chaining |

##### Examples

```js
person.$setRelated('mentor', mentor);
console.log(person.mentor);
```

```js
person.$setRelated('mentees', mentees);
console.log(person.mentees[0]);
```

In TypeScript, the relation name must be a relation of the model, and the related models must be of the relation's model, like in [relatedQuery()](/api/model/static-methods.html#static-relatedquery). Rows from queries work too. For a name the types can't check, like one in a variable, give the related model type explicitly: `person.$setRelated<Movie>(relationName, movies)`. A [Relation](/api/types/#class-relation) instance and models whose relations the types don't know take any name. The same goes for `$appendRelated()`.

## $appendRelated()

```js
modelInstance.$appendRelated(relation, relatedModels);
```

Appends related models to a corresponding property in the object.

##### Arguments

| Argument      | Type                                               | Description                                        |
| ------------- | -------------------------------------------------- | -------------------------------------------------- |
| relation      | string&#124;[Relation](/api/types/#class-relation) | Relation name or a relation instance to append to. |
| relatedModels | [Model](/api/model/)&#124;[Model](/api/model/)[]   | Models to append.                                  |

##### Return value

| Type                 | Description         |
| -------------------- | ------------------- |
| [Model](/api/model/) | `this` for chaining |

##### Examples

```js
person.$appendRelated('mentor', mentor);
console.log(person.mentor);
```

```js
person.$appendRelated('mentees', mentee1);
person.$appendRelated('mentees', mentee2);

mentee1 = person.mentees[person.mentees.length - 1];
mentee2 = person.mentees[person.mentees.length - 2];
```

## $fetchGraph()

```js
const builder = person.$fetchGraph(expression, options);
```

Shortcut for [Person.fetchGraph(person, expression, options)](/api/model/static-methods.html#static-fetchgraph).

## $traverse()

```js
person.$traverse(filterConstructor, callback);
```

Shortcut for [Model.traverse(filterConstructor, this, callback)](/api/model/static-methods.html#static-traverse).

## $traverseAsync()

```js
person.$traverseAsync(filterConstructor, callback);
```

Shortcut for [Model.traverseAsync(filterConstructor, this, callback)](/api/model/static-methods.html#static-traverseasync). Resolves the model itself, like `$traverse()` returns it.

## $knex()

```js
const knex = person.$knex();
```

Shortcut for [Person.knex()](/api/model/static-methods.html#static-knex).

## $transaction()

```js
const result = await person.$transaction(callback);
const result = await person.$transaction(trxOrKnex, callback);
```

Shortcut for [Person.transaction()](/api/model/static-methods.html#static-transaction).

## $id()

```js
console.log(model.$id()); // -> 100
// Sets the id.
model.$id(100);
```

Returns or sets the identifier of a model instance.

The identifier property does not have to be accessed or set using this method.

If the identifier property is known it can be accessed or set just like any other property. You don't need to use this method to set the identifier. This method is mainly helpful when building plugins and other tools on top of objection.

##### Examples

Composite key

```js
console.log(model.$id()); // -> [100, 20, 30]
// Sets the id.
model.$id([100, 20, 30]);
```

## $beforeValidate()

```js
class Person extends Model {
  $beforeValidate(jsonSchema, json, opt) {
    return jsonSchema;
  }
}
```

This is called before validation.

You can add any additional validation to this method. If validation fails, simply throw an exception and the query will be rejected. If you modify the `jsonSchema` argument and return it, that one will be used to validate the model.

`opt.old` object contains the old values while `json` contains the new values if validation is being done for an existing object.

In [insertGraph](/api/query-builder/mutate-methods.html#insertgraph) and [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph), `json` doesn't contain the relation properties. See [validation in graph writes](/guide/validation.html#validation-in-graph-writes).

##### Arguments

| Argument   | Type                                          | Description                             |
| ---------- | --------------------------------------------- | --------------------------------------- |
| jsonSchema | Object                                        | A deep clone of this class's jsonSchema |
| json       | Object                                        | The JSON object to be validated         |
| opt        | [ModelOptions](/api/types/#type-modeloptions) | Optional options                        |

##### Return value

| Type   | Description                                      |
| ------ | ------------------------------------------------ |
| Object | The modified jsonSchema or the input jsonSchema. |

## $afterValidate()

```js
class Person extends Model {
  $afterValidate(json, opt) {}
}
```

This is called after successful validation.

You can do further validation here and throw an error if something goes wrong.

`opt.old` object contains the old values while `json` contains the new values if validation is being done for an existing object.

##### Arguments

| Argument | Type                                          | Description                     |
| -------- | --------------------------------------------- | ------------------------------- |
| json     | Object                                        | The JSON object to be validated |
| opt      | [ModelOptions](/api/types/#type-modeloptions) | Optional options                |

## $validate()

```js
modelInstance.$validate();
```

Validates the model instance.

Calls [\$beforeValidate](/api/model/instance-methods.html#beforevalidate) and [\$afterValidate](/api/model/instance-methods.html#aftervalidate) methods. This method is called automatically from [fromJson](/api/model/static-methods.html#static-fromjson) and [\$setJson](/api/model/instance-methods.html#setjson) methods. This method can also be
called explicitly when needed.

Without the `json` argument, the model is validated with the relations it has loaded, as they are. This is how [insertGraph](/api/query-builder/mutate-methods.html#insertgraph) and [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) validate each model. Before 5.0 the relations were left out. See [validation in graph writes](/guide/validation.html#validation-in-graph-writes).

##### Arguments

| Argument | Type                                          | Description                                                          |
| -------- | --------------------------------------------- | -------------------------------------------------------------------- |
| json     | Object                                        | Optional. The JSON object to validate. Defaults to the model itself. |
| opt      | [ModelOptions](/api/types/#type-modeloptions) | Optional options                                                     |

##### Return value

| Type   | Description                                                    |
| ------ | -------------------------------------------------------------- |
| Object | The validated JSON, with the default values of the schema set. |

##### Throws

| Type                                                 | Description          |
| ---------------------------------------------------- | -------------------- |
| [ValidationError](/api/types/#class-validationerror) | If validation fails. |

## $omitFromJson()

```js
modelInstance.$omitFromJson(props);
```

Omits a set of properties when converting the model to JSON.

##### Arguments

| Argument | Type                                                     | Description   |
| -------- | -------------------------------------------------------- | ------------- |
| props    | string<br>string[]<br>Object&lt;string,&nbsp;boolean&gt; | props to omit |

##### Return value

| Type                 | Description         |
| -------------------- | ------------------- |
| [Model](/api/model/) | `this` for chaining |

##### Examples

```js
const json = Person
  .fromJson({ name: 'Lia Park', birthDate: '1992-11-05' })
  .$omitFromJson('birthDate')
  .$toJson();

console.log(Object.hasOwn(json, 'birthDate')); // --> false
```

```js
const json = Person
  .fromJson({ name: 'Lia Park', birthDate: '1992-11-05' })
  .$omitFromJson(['birthDate'])
  .$toJson();

console.log(Object.hasOwn(json, 'birthDate')); // --> false
```

```js
const json = Person
  .fromJson({ name: 'Lia Park', birthDate: '1992-11-05' })
  .$omitFromJson({ birthDate: true })
  .$toJson();

console.log(Object.hasOwn(json, 'birthDate')); // --> false
```

## $omitFromDatabaseJson()

```js
modelInstance.$omitFromDatabaseJson(props);
```

Omits a set of properties when converting the model to database JSON.

##### Arguments

| Argument | Type                                                     | Description   |
| -------- | -------------------------------------------------------- | ------------- |
| props    | string<br>string[]<br>Object&lt;string,&nbsp;boolean&gt; | props to omit |

##### Return value

| Type                 | Description         |
| -------------------- | ------------------- |
| [Model](/api/model/) | `this` for chaining |

##### Examples

```js
const json = Person
  .fromJson({ name: 'Lia Park', birthDate: '1992-11-05' })
  .$omitFromDatabaseJson('birthDate')
  .$toDatabaseJson();

console.log(Object.hasOwn(json, 'birthDate')); // --> false
```

```js
const json = Person
  .fromJson({ name: 'Lia Park', birthDate: '1992-11-05' })
  .$omitFromDatabaseJson(['birthDate'])
  .$toDatabaseJson();

console.log(Object.hasOwn(json, 'birthDate')); // --> false
```

```js
const json = Person
  .fromJson({ name: 'Lia Park', birthDate: '1992-11-05' })
  .$omitFromDatabaseJson({ birthDate: true })
  .$toDatabaseJson();

console.log(Object.hasOwn(json, 'birthDate')); // --> false
```
