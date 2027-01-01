# Static Methods

## `static` query()

```js
const queryBuilder = Person.query(transactionOrKnex);
```

Creates a query builder for the model's table.

All query builders are created using this function, including `$query`, `relatedQuery` and `$relatedQuery`. That means you can modify each query by overriding this method for your model class.

See the [query examples](/guide/query-examples.html) section for more examples.

#### Arguments

| Argument          | Type   | Description                                                                                                                                                        |
| ----------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| transactionOrKnex | object | Optional transaction or knex instance for the query. This can be used to specify a transaction or even a different database for a query. Falsy values are ignored. |

#### Return value

| Type                                | Description               |
| ----------------------------------- | ------------------------- |
| [QueryBuilder](/api/query-builder/) | The created query builder |

#### Examples

Read models from the database:

::: code-group

```js [String]
// Get all rows.
const people = await Person.query();
console.log('there are', people.length, 'people in the database');

// Example of a more complex WHERE clause. This generates:
// SELECT "movies".*
// FROM "movies"
// WHERE ("releaseYear" < 2020 AND "runtimeMinutes" > 100)
// OR ("releaseYear" > 2020 AND "runtimeMinutes" < 100)
const longOldAndShortNewMovies = await Movie.query()
  .where(builder => {
    builder.where('releaseYear', '<', 2020).where('runtimeMinutes', '>', 100);
  })
  .orWhere(builder => {
    builder.where('releaseYear', '>', 2020).where('runtimeMinutes', '<', 100);
  });

console.log(longOldAndShortNewMovies);

// Get a subset of rows and fetch related models
// for each row.
const olderPeople = await Person.query()
  .where('birthDate', '<', '1975-01-01')
  .withGraphFetched('mentees.mentees.actedIn');

console.log(
  "some older person's mentee's mentee has acted in",
  olderPeople[0].mentees[0].mentees[0].actedIn.length,
  'movies'
);
```

```js [Object]
// Get all rows.
const people = await Person.query();
console.log('there are', people.length, 'people in the database');

// Example of a more complex WHERE clause. This generates:
// SELECT "movies".*
// FROM "movies"
// WHERE ("releaseYear" < 2020 AND "runtimeMinutes" > 100)
// OR ("releaseYear" > 2020 AND "runtimeMinutes" < 100)
const longOldAndShortNewMovies = await Movie.query()
  .where(builder => {
    builder.where('releaseYear', '<', 2020).where('runtimeMinutes', '>', 100);
  })
  .orWhere(builder => {
    builder.where('releaseYear', '>', 2020).where('runtimeMinutes', '<', 100);
  });

console.log(longOldAndShortNewMovies);

// Get a subset of rows and fetch related models
// for each row.
const olderPeople = await Person.query()
  .where('birthDate', '<', '1975-01-01')
  .withGraphFetched({ mentees: { mentees: { actedIn: true } } });

console.log(
  "some older person's mentee's mentee has acted in",
  olderPeople[0].mentees[0].mentees[0].actedIn.length,
  'movies'
);
```

:::

Insert models to the database:

```js
const mia = await Person.query().insert({
  name: 'Mia Stone',
  birthDate: '1988-04-14'
});

console.log(mia.name);
// --> 'Mia Stone'.

// Batch insert.
const inserted = await Person.query().insert([
  { name: 'Eli Ward', birthDate: '1975-02-08' },
  { name: 'Mia Stone', birthDate: '1988-04-14' }
]);

console.log(inserted[0].name); // --> 'Eli Ward'
```

`update` and `patch` can be used to update models. Only difference between the mentioned methods is that `update` validates the input objects using the model class's full jsonSchema and `patch` ignores the `required` property of the schema. Use `update` when you want to update _all_ properties of a model and `patch` when only a subset should be updated.

```js
const numUpdatedRows = await Movie.query()
  .update({ title: 'The Long Night', releaseYear: 2024, runtimeMinutes: 130 })
  .where('id', movie.id);

console.log(numUpdatedRows);

// This will throw assuming that `title`
// is a required property for a Movie.
await Movie.query().update({ runtimeMinutes: 120 });

// This will _not_ throw.
await Movie.query().patch({ runtimeMinutes: 120 });

console.log('Every movie is now two hours long');
```

Models can be deleted using the delete method. Naturally the delete query can be chained with any knex\* methods:

```js
await Movie.query()
  .delete()
  .where('releaseYear', '<', 2020);

console.log('the movies released before 2020 are now removed from the database');
```

## `static` relatedQuery()

```js
const queryBuilder = Person.relatedQuery(relationName, transactionOrKnex);
```

Creates a query builder that can be used to query a relation of an item (or items).

This method is best explained through examples. See the examples below and the following sections:

- [relation queries](/guide/query-examples.html#relation-queries)
- [relation subqueries recipe](/recipes/relation-subqueries.html)

##### Arguments

| Argument          | Type   | Description                                                                                                                                                        |
| ----------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| relationName      | string | The name of the relation to query.                                                                                                                                 |
| transactionOrKnex | object | Optional transaction or knex instance for the query. This can be used to specify a transaction or even a different database for a query. Falsy values are ignored. |

##### Return value

| Type                                | Description               |
| ----------------------------------- | ------------------------- |
| [QueryBuilder](/api/query-builder/) | The created query builder |

##### Examples

This example fetches `directedMovies` for a person with id 1. `directedMovies` is the name of the relation defined in [relationMappings](/api/model/static-properties.html#static-relationmappings).

```js
const personId = 1;
const movies = await Person.relatedQuery('directedMovies').for(personId);
```

```sql
select "movies".* from "movies"
where "movies"."directorId" in (1)
```

Just like to any query, you can chain any methods. The following example only fetches movies released since 2020 and sorts them by title:

```js
const recentMovies = await Person.relatedQuery('directedMovies')
  .for(1)
  .where('releaseYear', '>=', 2020)
  .orderBy('title');
```

```sql
select "movies".* from "movies"
where "movies"."directorId" in (1)
and "releaseYear" >= 2020
order by "title" asc
```

If you want to fetch the recent movies of multiple people in one query, you can pass an array of identifiers to the [for](/api/query-builder/other-methods.html#for) method like this:

```js
const recentMovies = await Person.relatedQuery('directedMovies')
  .for([1, 6])
  .where('releaseYear', '>=', 2020)
  .orderBy('title');
```

```sql
select "movies".* from "movies"
where "movies"."directorId" in (1, 6)
and "releaseYear" >= 2020
order by "title" asc
```

You can even give it a subquery! The following example fetches all recent movies directed by all people named Ada Brook.

```js
// Note that there is no `await` here. This query does not get executed.
const adas = Person.query().where('name', 'Ada Brook');

// This is the only executed query in this example.
const recentMoviesOfAllAdas = await Person.relatedQuery('directedMovies')
  .for(adas)
  .where('releaseYear', '>=', 2020)
  .orderBy('title');
```

```sql
select "movies".* from "movies"
where "movies"."directorId" in (
  select "people"."id"
  from "people"
  where "name" = 'Ada Brook'
)
and "releaseYear" >= 2020
order by "title" asc
```

`relatedQuery` also works with `relate` , `unrelate`, `delete` and all other query methods. The following example relates a person with id 1 to a movie with id 3 for the many-to-many relation `actedIn`:

```js
await Person.relatedQuery('actedIn')
  .for(1)
  .relate(3);
```

```sql
insert into "movie_actors" ("movieId", "personId") values (3, 1) returning "movieId"
```

See more examples [here](/guide/query-examples.html#relation-queries).

`relatedQuery` can also be used as a subquery when `for` is omitted. The next example selects the count of a relation and the maximum value of another one:

```js
const people = await Person.query().select([
  'people.*',

  Person.relatedQuery('directedMovies')
    .count()
    .where('releaseYear', '>=', 2020)
    .as('recentMovieCount'),

  Person.relatedQuery('actedIn')
    .max('releaseYear')
    .as('lastRoleYear')
]);

console.log(people[0].id);
console.log(people[0].recentMovieCount);
console.log(people[0].lastRoleYear);
```

Find models that have at least one item in a relation:

```js
const peopleThatHaveDirected = await Person.query().whereExists(
  Person.relatedQuery('directedMovies')
);
```

Generates something like this:

```sql
select "people".*
from "people"
where exists (
  select "directedMovies".*
  from "movies" as "directedMovies"
  where "directedMovies"."directorId" = "people"."id"
)
```

## `static` knex()

Get/Set the knex instance for a model class.

Subclasses inherit the connection. A system-wide knex instance can thus be set by calling `objection.Model.knex(knex)`. This works even after subclasses have been created.

If you want to use multiple databases, you can instead pass the knex instance to each individual query or use the [bindKnex](/api/model/static-methods.html#static-bindknex) method.

##### Examples

Set a knex instance:

```js
const knex = require('knex')({
  client: 'sqlite3',
  connection: {
    filename: 'database.db'
  }
});

Model.knex(knex);
```

Get the knex instance:

```js
const knex = Person.knex();
```

## `static` replicas()

```js
Model.replicas(replicas);
const replicas = Person.replicas();
```

Sets or gets the knex instances of read replicas of the database of [knex()](#static-knex). A query that only reads runs on a replica, and the replicas take turns. Everything else runs on `knex()`, the primary:

- queries that write, and the queries that they start, like the fetch of [insertAndFetch()](/api/query-builder/mutate-methods.html#insertandfetch) and the reads of [upsertGraph()](/api/query-builder/mutate-methods.html#upsertgraph);
- queries that lock rows, with [forUpdate()](/api/query-builder/find-methods.html#forupdate), `forShare()`, `forNoKeyUpdate()` or `forKeyShare()`;
- queries of a transaction, of `query(trx)` or [knex(knex)](/api/query-builder/other-methods.html#knex), and of a subclass with a knex instance of its own, like a class bound with [bindKnex()](#static-bindknex);
- queries of [usePrimary()](/api/query-builder/other-methods.html#useprimary), inside [withPrimary()](/api/objection/#withprimary), and the queries they start.

Subclasses inherit the replicas, like they inherit the knex instance, unless they have a knex instance of their own: the replicas are of the database of the class's `knex()`. So classes bound with `bindKnex()` have none, since a transaction reads where it writes, and another database has other replicas. `null` or an empty array removes them, and the getter returns an empty array then.

See [Read replicas](/recipes/read-replicas.md).

##### Examples

```js
const primary = require('knex')({ client: 'mysql2', connection: process.env.DATABASE_URL });
const replica = require('knex')({ client: 'mysql2', connection: process.env.REPLICA_URL });

Model.knex(primary);
Model.replicas(replica);

await Person.query().where('age', '>', 30); // on the replica
await Person.query().insert({ firstName: 'Jennifer' }); // on the primary
```

Several replicas take turns:

```js
Model.replicas([replica1, replica2]);
```

##### Arguments

| Argument | Type                    | Description                                                               |
| -------- | ----------------------- | ------------------------------------------------------------------------- |
| replicas | knex \| knex[] \| null | A knex instance, an array of them, or `null` or `[]` to remove them. A transaction throws a `TypeError`. |

##### Return value

| Type             | Description                                    |
| ---------------- | ---------------------------------------------- |
| readonly knex[]  | The replicas, without an argument. Frozen.     |

## `static` transaction()

```js
const result = await Person.transaction(callback, config);
const result = await Person.transaction(trxOrKnex, callback, config);
```

Shortcut for `Person.knex().transaction(callback)`. The transaction also has `trx.afterCommit(callback)` and `trx.afterRollback(callback)`, and the returned promise settles after their callbacks have run.

See the [transaction guide](/guide/transactions.html) and [after commit and after rollback](/guide/transactions.html#after-commit-and-after-rollback).

##### Arguments

| Argument  | Type                | Description                                                                                                                   |
| --------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| trxOrKnex | knex or Transaction | Optional existing transaction or knex instance. Defaults to `Person.knex()`.                                                  |
| callback  | function            | Called with the transaction. The transaction is committed when the returned promise resolves and rolled back when it rejects. |
| config    | Object              | Optional. knex's config of the transaction: `isolationLevel` and `readOnly`. See [setting the isolation level](/guide/transactions.html#setting-the-isolation-level). And `attempts`, the number of times to run the callback at most after a deadlock or a serialization failure: see [running again after a deadlock](/guide/transactions.html#running-again-after-a-deadlock). And `signal`, an `AbortSignal` that rolls the transaction back when it's aborted: see [stopping a transaction](/guide/transactions.html#stopping-a-transaction). |

##### Examples

```js
try {
  const quietHarbor = await Person.transaction(async trx => {
    const mia = await Person.query(trx).insert({
      name: 'Mia Stone',
      birthDate: '1988-04-14'
    });

    const quietHarbor = await mia
      .$relatedQuery('directedMovies', trx)
      .insert({ title: 'Quiet Harbor' });

    return quietHarbor;
  });

  console.log('Great success! Both Mia and Quiet Harbor were inserted');
} catch (err) {
  console.log(
    'Something went wrong. Neither Mia nor Quiet Harbor were inserted'
  );
}
```

## `static` startTransaction()

```js
const trx = await Person.startTransaction(config);
const trx = await Person.startTransaction(trxOrKnex, config);
```

Shortcut for `objection.transaction.start(Person.knex())`. The transaction has `trx.afterCommit(callback)` and `trx.afterRollback(callback)`, and `trx.commit()` and `trx.rollback()` settle after their callbacks have run. `trx.commit()` rejects when the database fails the commit. With `await using trx = await Person.startTransaction()`, the end of the block [rolls back](/guide/transactions.html#rolling-back-at-the-end-of-a-block) a transaction that is still open.

See the [transaction guide](/guide/transactions.html) and [after commit and after rollback](/guide/transactions.html#after-commit-and-after-rollback).

##### Arguments

| Argument  | Type                | Description                                     |
| --------- | ------------------- | ----------------------------------------------- |
| trxOrKnex | knex or Transaction | Optional existing transaction or knex instance. |
| config    | Object              | Optional. knex's config of the transaction: `isolationLevel` and `readOnly`. See [setting the isolation level](/guide/transactions.html#setting-the-isolation-level). |

##### Examples

```js
const trx = await Person.startTransaction();

try {
  await Person.query(trx).insert(person1);
  await Person.query(trx).insert(person2);
  await Person.query(trx)
    .patch(person3)
    .where('id', person3.id);
  await trx.commit();
} catch (err) {
  await trx.rollback();
  throw err;
}
```

## `static` beforeFind()

```js
class Person extends Model {
  static beforeFind(args) {}
}
```

A hook that is executed before find queries.

See these sections for more information:

- [static hooks guide](/guide/hooks.html#static-query-hooks)
- [documentation for the arguments](/api/types/#type-statichookarguments)

##### Arguments

| Argument | Type                                                        | Description   |
| -------- | ----------------------------------------------------------- | ------------- |
| args     | [StaticHookArguments](/api/types/#type-statichookarguments) | The arguments |

##### Return value

| Type | Description                   |
| ---- | ----------------------------- |
| any  | The return value is not used. |

## `static` afterFind()

```js
class Person extends Model {
  static afterFind(args) {}
}
```

A hook that is executed after find queries.

See these sections for more information:

- [static hooks guide](/guide/hooks.html#static-query-hooks)
- [documentation for the arguments](/api/types/#type-statichookarguments)

##### Arguments

| Argument | Type                                                        | Description   |
| -------- | ----------------------------------------------------------- | ------------- |
| args     | [StaticHookArguments](/api/types/#type-statichookarguments) | The arguments |

##### Return value

| Type | Description                                                                               |
| ---- | ----------------------------------------------------------------------------------------- |
| any  | If the return value is not `undefined`, it will be used as the return value of the query. |

The `result` argument is an array of the found models, also for a query of one row, like `Movie.query().findById(1)` or `review.$relatedQuery('movie')`. Such a query resolves to the first model of the array that the hook returns, or to `undefined` if the array is empty.

##### With eager loading

`withGraphJoined()` calls the hook of a related model class for the joined relations of the class, and the models that the hook returns, for example filtered ones, are what `withGraphJoined()` and `withGraphFetched()` put in the graph. Use it when `afterFind()` filters out models that the user may not see.

This is the default since 5.0, through [useAfterFindInGraphs](/api/model/static-properties.html#static-useafterfindingraphs). With `useAfterFindInGraphs = false` on the related model class, as in 4.x, `withGraphFetched()` assigns the related models to their owners before the hook runs, so what the hook returns doesn't end up in the graph, and `withGraphJoined()` doesn't call the hook.

```js
class Movie extends Model {
  // Movies of other studios are filtered out, also in
  // `withGraphFetched('directedMovies')` and `withGraphJoined('directedMovies')`.
  static afterFind({ result, context }) {
    return result.filter((movie) => movie.studioId === context.studioId);
  }
}
```

Under `withGraphJoined()`, the hook gets the relation and its owner models as `relation` and `items`, and `asFindQuery()` and `cancelQuery()` throw, as there is no query of the relation. The hook can only return the models it got, filtered or reordered.

## `static` beforeUpdate()

```js
class Person extends Model {
  static beforeUpdate(args) {}
}
```

A hook that is executed before update and patch queries.

See these sections for more information:

- [static hooks guide](/guide/hooks.html#static-query-hooks)
- [documentation for the arguments](/api/types/#type-statichookarguments)

##### Arguments

| Argument | Type                                                        | Description   |
| -------- | ----------------------------------------------------------- | ------------- |
| args     | [StaticHookArguments](/api/types/#type-statichookarguments) | The arguments |

##### Return value

| Type | Description                   |
| ---- | ----------------------------- |
| any  | The return value is not used. |

## `static` afterUpdate()

```js
class Person extends Model {
  static afterUpdate(args) {}
}
```

A hook that is executed after update and patch queries.

See these sections for more information:

- [static hooks guide](/guide/hooks.html#static-query-hooks)
- [documentation for the arguments](/api/types/#type-statichookarguments)

##### Arguments

| Argument | Type                                                        | Description   |
| -------- | ----------------------------------------------------------- | ------------- |
| args     | [StaticHookArguments](/api/types/#type-statichookarguments) | The arguments |

##### Return value

| Type | Description                                                                               |
| ---- | ----------------------------------------------------------------------------------------- |
| any  | If the return value is not `undefined`, it will be used as the return value of the query. |

## `static` beforeInsert()

```js
class Person extends Model {
  static beforeInsert(args) {}
}
```

A hook that is executed before insert queries.

See these sections for more information:

- [static hooks guide](/guide/hooks.html#static-query-hooks)
- [documentation for the arguments](/api/types/#type-statichookarguments)

##### Arguments

| Argument | Type                                                        | Description   |
| -------- | ----------------------------------------------------------- | ------------- |
| args     | [StaticHookArguments](/api/types/#type-statichookarguments) | The arguments |

##### Return value

| Type | Description                   |
| ---- | ----------------------------- |
| any  | The return value is not used. |

## `static` afterInsert()

```js
class Person extends Model {
  static afterInsert(args) {}
}
```

A hook that is executed after insert queries.

See these sections for more information:

- [static hooks guide](/guide/hooks.html#static-query-hooks)
- [documentation for the arguments](/api/types/#type-statichookarguments)

##### Arguments

| Argument | Type                                                        | Description   |
| -------- | ----------------------------------------------------------- | ------------- |
| args     | [StaticHookArguments](/api/types/#type-statichookarguments) | The arguments |

##### Return value

| Type | Description                                                                               |
| ---- | ----------------------------------------------------------------------------------------- |
| any  | If the return value is not `undefined`, it will be used as the return value of the query. |

## `static` beforeDelete()

```js
class Person extends Model {
  static beforeDelete(args) {}
}
```

A hook that is executed before delete queries.

See these sections for more information:

- [static hooks guide](/guide/hooks.html#static-query-hooks)
- [documentation for the arguments](/api/types/#type-statichookarguments)

##### Arguments

| Argument | Type                                                        | Description   |
| -------- | ----------------------------------------------------------- | ------------- |
| args     | [StaticHookArguments](/api/types/#type-statichookarguments) | The arguments |

##### Return value

| Type | Description                   |
| ---- | ----------------------------- |
| any  | The return value is not used. |

## `static` afterDelete()

```js
class Person extends Model {
  static afterDelete(args) {}
}
```

A hook that is executed after delete queries.

See these sections for more information:

- [static hooks guide](/guide/hooks.html#static-query-hooks)
- [documentation for the arguments](/api/types/#type-statichookarguments)

##### Arguments

| Argument | Type                                                        | Description   |
| -------- | ----------------------------------------------------------- | ------------- |
| args     | [StaticHookArguments](/api/types/#type-statichookarguments) | The arguments |

##### Return value

| Type | Description                                                                               |
| ---- | ----------------------------------------------------------------------------------------- |
| any  | If the return value is not `undefined`, it will be used as the return value of the query. |

## `static` bindKnex()

```js
const BoundPerson = Person.bindKnex(transactionOrKnex);
```

Creates an anonymous model subclass class that is bound to the given knex instance or transaction. The subclass is created once for each model class and knex instance: binding the same class to the same knex again returns the same subclass. Two classes with the same name and table, like a `Movie` of a test next to the app's `Movie`, get subclasses of their own.

This method can be used to bind a Model subclass to multiple databases for example in a multi-tenant system. See the [multi tenancy recipe](/recipes/multitenancy-using-multiple-databases.html) for more info.

Also check out the [model binding pattern for transactions](/guide/transactions.html#binding-models-to-a-transaction) which internally uses `bindKnex`.

##### Arguments

| Argument          | Type   | Description                                          |
| ----------------- | ------ | ---------------------------------------------------- |
| transactionOrKnex | object | knex instance or a transaction to bind the model to. |

##### Return value

| Type                         | Description                            |
| ---------------------------- | -------------------------------------- |
| Constructor<? extends Model> | The created model subclass constructor |

##### Examples

```js
const knex1 = require('knex')({
  client: 'sqlite3',
  connection: {
    filename: 'database1.db'
  }
});

const knex2 = require('knex')({
  client: 'sqlite3',
  connection: {
    filename: 'database2.db'
  }
});

SomeModel.knex(null);

const BoundModel1 = SomeModel.bindKnex(knex1);
const BoundModel2 = SomeModel.bindKnex(knex2);

// Throws since the knex instance is null.
await SomeModel.query();

// Works.
const models1 = await BoundModel1.query();

console.log(models1[0] instanceof SomeModel); // --> true
console.log(models1[0] instanceof BoundModel1); // --> true

// Works.
const models2 = await BoundModel2.query();

console.log(models2[0] instanceof SomeModel); // --> true
console.log(models2[0] instanceof BoundModel2); // --> true
```

## `static` bindTransaction()

Alias for [bindKnex](/api/model/static-methods.html#static-bindknex).

##### Examples

```js
const { transaction } = require('objection');
const Person = require('./models/Person');

await transaction(Person.knex(), async trx => {
  const TransactingPerson = Person.bindTransaction(trx);

  const mia = await TransactingPerson.query().insert({ name: 'Mia Stone' });

  return TransactingPerson.query()
    .patch({ birthDate: '1988-04-14' })
    .where('id', mia.id);
});
```

This is 100% equivalent to the example above:

```js
const { transaction } = require('objection');
const Person = require('./models/Person');

await transaction(Person, async TransactingPerson => {
  const mia = await TransactingPerson.query().insert({ name: 'Mia Stone' });

  return TransactingPerson.query()
    .patch({ birthDate: '1988-04-14' })
    .where('id', mia.id);
});
```

## `static` fromJson()

```js
const person = Person.fromJson(json, opt);
```

Creates a model instance from a POJO (Plain Old Javascript Object).

The object is checked against [jsonSchema](/api/model/static-properties.html#static-jsonschema) if a schema is provided and an exception is thrown on failure.

The `json` object is also passed through the [\$parseJson](/api/model/instance-methods.html#parsejson) hook before the model instance is created. See [this section](/api/model/overview.html#model-data-lifecycle) for more info.

##### Arguments

| Argument | Type                                          | Description                                     |
| -------- | --------------------------------------------- | ----------------------------------------------- |
| json     | Object                                        | The JSON object from which to create the model. |
| opt      | [ModelOptions](/api/types/#type-modeloptions) | Update options.                                 |

##### Return value

| Type                 | Description                |
| -------------------- | -------------------------- |
| [Model](/api/model/) | The created model instance |

##### Examples

Create a model instance:

```js
const lia = Person.fromJson({ name: 'Lia Park' });
```

Create a model instance skipping validation:

```js
const lia = Person.fromJson(
  { birthDate: '1992-11-05' },
  { skipValidation: true }
);
```

## `static` fromDatabaseJson()

```js
const person = Person.fromDatabaseJson(row);
```

Creates a model instance from a JSON object send by the database driver.

Unlike [fromJson](/api/model/static-methods.html#static-fromjson), this method doesn't validate the input. The input is expected to be in the database format as explained [here](/api/model/overview.html#model-data-lifecycle).

##### Arguments

| Argument | Type   | Description     |
| -------- | ------ | --------------- |
| row      | Object | A database row. |

##### Return value

| Type                 | Description                |
| -------------------- | -------------------------- |
| [Model](/api/model/) | The created model instance |

## `static` modifierNotFound()

```js
class BaseModel extends Model {
  static modifierNotFound(builder, modifier) {
    const { properties } = this.jsonSchema;
    if (properties && modifier in properties) {
      builder.select(modifier);
    } else {
      super.modifierNotFound(builder, modifier);
    }
  }
}
```

This method is called when an unknown modifier is used somewhere.

By default, the static `modifierNotFound()` hook throws a [ModifierNotFoundError](/api/types/#class-modifiernotfounderror). If a model class overrides the hook, it can decide to handle the modifer through the passed `builder` instance, or call the hook's definition in the super class to still throw the error.

##### Arguments

| Argument | Type                                | Description                                       |
| -------- | ----------------------------------- | ------------------------------------------------- |
| builder  | [QueryBuilder](/api/query-builder/) | The query builder on which to apply the modifier. |
| modifier | string                              | The name of the unknown modifier.                 |

## `static` createValidator()

```js
class BaseModel extends Model {
  static createValidator() {
    return new MyCustomValidator();
  }
}
```

Creates an instance of a [Validator](/api/types/#class-validator) that is used to do all validation related stuff. This method is called only once per model class.

You can override this method to return an instance of your custom validator. The custom validator doesn't need to be based on the `jsonSchema`. It can be anything at all as long as it implements the [Validator](/api/types/#class-validator) interface.

If you want to use the default json schema based [AjvValidator](/api/types/#class-ajvvalidator) but want to modify it, you can use the `objection.AjvValidator` constructor. See the default implementation example.

If you want to share the same validator instance between multiple models, that's completely fine too. Simply implement `createValidator` so that it always returns the same object instead of creating a new one.

##### Examples

Sharing the same validator between model classes is also possible:

```js
const validator = new MyCustomValidator();

class BaseModel extends Model {
  static createValidator() {
    return validator;
  }
}
```

The default implementation:

```js
const AjvValidator = require('objection').AjvValidator;

class Model {
  static createValidator() {
    return new AjvValidator({
      onCreateAjv: ajv => {
        // Here you can modify the `Ajv` instance.
      },
      options: {
        allErrors: true,
        validateSchema: false,
        ownProperties: true,
        v5: true
      }
    });
  }
}
```

## `static` createNotFoundError()

```js
class BaseModel extends Model {
  static createNotFoundError(queryContext, props) {
    return new MyCustomNotFoundError({ ...props, modelClass: this });
  }
}
```

Creates an error thrown by [throwIfNotFound](/api/query-builder/other-methods.html#throwifnotfound) method. You can override this
to throw any error you want.

##### Arguments

| Argument     | Type   | Description                                                                                                               |
| ------------ | ------ | ------------------------------------------------------------------------------------------------------------------------- |
| queryContext | Object | The context object of query that produced the empty result. See [context](/api/query-builder/other-methods.html#context). |
| props        | any    | Data passed to the error class constructor.                                                                               |

##### Return value

| Type    | Description                                                                     |
| ------- | ------------------------------------------------------------------------------- |
| `Error` | The created error. [NotFoundError](/api/types/#class-notfounderror) by default. |

##### Examples

The default implementation:

```js
class Model {
  static createNotFoundError(queryContext, props) {
    return new this.NotFoundError({ ...props, modelClass: this });
  }
}
```

## `static` createValidationError()

```js
class BaseModel extends Model {
  static createValidationError({ type, message, data }) {
    return new MyCustomValidationError({ type, message, data, modelClass: this });
  }
}
```

Creates an error thrown when validation fails for a model. You can override this to throw any error you want. The errors created by this function don't have to implement any interface or have the same properties as `ValidationError`. Objection only throws errors created by this function an never catches them.

##### Return value

| Type    | Description                                                                         |
| ------- | ----------------------------------------------------------------------------------- |
| `Error` | The created error. [ValidationError](/api/types/#class-validationerror) by default. |

## `static` fetchGraph()

```js
const queryBuilder = Person.fetchGraph(models, expression, options);
```

Load related models for a set of models using a [RelationExpression](/api/types/#type-relationexpression).

##### Arguments

| Argument   | Type                                                                  | Description                                                                                                                                     |
| ---------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| models     | Array&lt;[Model](/api/model/)&#124;Object&gt;                         | Model instances for which to fetch the relations. Can be an array of model instances, array of POJOs, a single model instance or a single POJO. |
| expression | string&#124;[RelationExpression](/api/types/#type-relationexpression) | The relation expression                                                                                                                         |
| options    | [FetchGraphOptions](/api/types/#type-fetchgraphoptions)               | Optional options.                                                                                                                               |

##### Return value

| Type                                | Description               |
| ----------------------------------- | ------------------------- |
| [QueryBuilder](/api/query-builder/) | The created query builder |

##### Examples

```js
const people = await Person.fetchGraph([person1, person2], 'mentees.directedMovies');

const ada = people[0];
const sam = people[1];
```

Relations can be filtered by giving modifier functions as arguments for the relations:

```js
const people = await Person.fetchGraph(
  [person1, person2],
  `mentees(orderByBirthDate).[
    directedMovies(onlyRecent, orderByTitle),
    actedIn
  ]`
).modifiers({
  orderByBirthDate(builder) {
    builder.orderBy('birthDate');
  },

  orderByTitle(builder) {
    builder.orderBy('title');
  },

  onlyRecent(builder) {
    builder.where('releaseYear', '>=', 2020);
  }
});

console.log(people[1].mentees[0].actedIn[0]);
```

## `static` traverse()

```js
Person.traverse(filterConstructor, models, traverser);
```

Traverses the relation tree of a model instance (or a list of model instances) synchronously.

Calls the callback for each related model recursively. The callback is called also for the input models themselves. The return value of the callback is ignored. Use [traverseAsync](/api/model/static-methods.html#static-traverseasync) for async callbacks.

##### Arguments

| Argument          | Type                                             | Description                                                                                                                                                                                                                                 |
| ----------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| filterConstructor | function                                         | If this optional constructor is given, the `traverser` is only called for models for which `model instanceof filterConstructor` returns `true`. In TypeScript, the first argument of the `traverser` then has this type.                                                                                               |
| models            | [Model](/api/model/)&#124;[Model](/api/model/)[] | The model(s) whose relation trees to traverse.                                                                                                                                                                                              |
| traverser         | function([Model](/api/model/), string, string)   | The traverser function that is called for each model. The first argument is the model itself. If the model is in a relation of some other model the second argument is the parent model and the third argument is the name of the relation. |

##### Examples

::: code-group

```js [String]
const movies = await Movie.query().withGraphFetched('reviews');

Model.traverse(movies, (model, parentModel, relationName) => {
  delete model.createdAt;
});

// Only called for the reviews.
Model.traverse(Review, movies, (review) => {
  review.body = review.body.trim();
});
```

```js [Object]
const movies = await Movie.query().withGraphFetched({ reviews: true });

Model.traverse(movies, (model, parentModel, relationName) => {
  delete model.createdAt;
});

// Only called for the reviews.
Model.traverse(Review, movies, (review) => {
  review.body = review.body.trim();
});
```

:::

## `static` traverseAsync()

Traverses the relation tree of a model instance (or a list of model instances).

Calls the callback for each related model recursively. The callback is called also for the input models themselves.

In the second example the traverser function is only called for `Person` instances.

The callbacks run at the same time, and the returned promise resolves when all of them have. If one fails, it rejects once the others have finished too (since 5.21.0). It resolves `undefined`; before 5.0 it resolved an array of what the callbacks returned.

##### Arguments

| Argument          | Type                                             | Description                                                                                                                                                                                                                                 |
| ----------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| filterConstructor | function                                         | If this optional constructor is given, the `traverser` is only called for models for which `model instanceof filterConstructor` returns `true`. In TypeScript, the first argument of the `traverser` then has this type.                                                                                               |
| models            | [Model](/api/model/)&#124;[Model](/api/model/)[] | The model(s) whose relation trees to traverse.                                                                                                                                                                                              |
| traverser         | function([Model](/api/model/), string, string)   | The traverser function that is called for each model. The first argument is the model itself. If the model is in a relation of some other model the second argument is the parent model and the third argument is the name of the relation. |

##### Examples

There are two ways to call this method:

::: code-group

```js [String]
const models = await Movie.query().withGraphFetched('reviews');

await Model.traverseAsync(models, async (model, parentModel, relationName) => {
  await doSomething(model);
});
```

```js [Object]
const models = await Movie.query().withGraphFetched({ reviews: true });

await Model.traverseAsync(models, async (model, parentModel, relationName) => {
  await doSomething(model);
});
```

:::

and

```js
const people = await Person.query();

await Model.traverseAsync(
  Person,
  people,
  async (person, parentModel, relationName) => {
    await doSomethingWithPerson(person);
  }
);
```

Also works with a single model instance

```js
const person = await Person.query().findById(1);

await Person.traverseAsync(person, async (model, parentModel, relationName) => {
  await doSomething(model);
});
```

## `static` getRelations()

```js
const relations = Person.getRelations();
```

Returns a [Relation](/api/types/#class-relation) object for each relation defined in [relationMappings](/api/model/static-properties.html#static-relationmappings).

This method is mainly useful for plugin developers and for other generic usages.

##### Return value

| Type                                                              | Description                                                                                           |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Object&lt;string,&nbsp;[Relation](/api/types/#class-relation)&gt; | Object whose keys are relation names and values are [Relation](/api/types/#class-relation) instances. |

## `static` getRelationNames()

```js
const relationNames = Person.getRelationNames();
```

Returns the names of the relations defined in [relationMappings](/api/model/static-properties.html#static-relationmappings). The array is the same one for each call, so copy it before you change it.

##### Return value

| Type     | Description                 |
| -------- | --------------------------- |
| string[] | The names of the relations. |

## `static` getRelation()

```js
const relation = Person.getRelation('directedMovies');
```

Returns the [Relation](/api/types/#class-relation) object of one relation defined in [relationMappings](/api/model/static-properties.html#static-relationmappings).

Throws an error if the model has no relation with the given name.

##### Arguments

| Argument | Type   | Description               |
| -------- | ------ | ------------------------- |
| name     | string | The name of the relation. |

##### Return value

| Type                                    | Description          |
| --------------------------------------- | -------------------- |
| [Relation](/api/types/#class-relation) | The relation object. |

## `static` columnNameToPropertyName()

```js
const propertyName = Person.columnNameToPropertyName(columnName);
```

Runs the property through possible `columnNameMappers` and `$parseDatabaseJson` hooks to apply any possible conversion for the column name.

##### Arguments

| Argument   | Type   | Description   |
| ---------- | ------ | ------------- |
| columnName | string | A column name |

##### Return value

| Type   | Description       |
| ------ | ----------------- |
| string | The property name |

##### Examples

If you have defined `columnNameMappers = snakeCaseMappers()` for your model:

```js
const propName = Person.columnNameToPropertyName('birth_date');
console.log(propName); // --> 'birthDate'
```

## `static` propertyNameToColumnName()

```js
const columnName = Person.propertyNameToColumnName(propertyName);
```

Runs the property through possible `columnNameMappers` and `$formatDatabaseJson` hooks to apply any possible conversion for the property name.

##### Arguments

| Argument     | Type   | Description     |
| ------------ | ------ | --------------- |
| propertyName | string | A property name |

##### Return value

| Type   | Description     |
| ------ | --------------- |
| string | The column name |

##### Examples

If you have defined `columnNameMappers = snakeCaseMappers()` for your model:

```js
const columnName = Person.propertyNameToColumnName('birthDate');
console.log(columnName); // --> 'birth_date'
```

## `static` fetchTableMetadata()

```js
const metadata = await Person.fetchTableMetadata(opt);
```

Fetches and caches the table metadata.

The columns are those that `select *` returns. On MySQL 8.0.23+ and MariaDB 10.3+, the `INVISIBLE` columns are left out since 5.14, so a joined graph doesn't return a column that was made invisible to keep it out of the rows, like a password hash. They take one more query there, once for each table. Before 5.14, `withGraphJoined()` selected them.

Most of the time objection doesn't need this metadata, but some methods like [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined) do. This method is called by objection when the metadata is needed. The result is cached and after the first call the cached promise is returned and no queries are executed.

A migration can drop or rename a column while the app runs. The next `withGraphJoined()` query of the table then fails, because it selects a column that's gone, and since 5.18 the one after it looks the columns up again. Before, they all failed until the process restarted. A column that a migration adds is in the results after a restart, or after `fetchTableMetadata({ force: true })`. A table that doesn't exist yet is looked up again by the next query, since 5.24.

Because objection uses this on demand, the first query that needs this information can have unpredicable performance. If that's a problem, you can call this method for each of your models during your app's startup.

If you've implemented [tableMetadata](/api/model/static-methods.html#static-tablemetadata) method to return a custom metadata object, this method doesn't execute database queries, but returns `Promise.resolve(this.tableMetadata())` instead.

##### Arguments

| Argument | Type                                                                    | Description      |
| -------- | ----------------------------------------------------------------------- | ---------------- |
| opt      | [TableMetadataFetchOptions](/api/types/#type-tablemetadatafetchoptions) | Optional options |

##### Return value

| Type                                                           | Description               |
| -------------------------------------------------------------- | ------------------------- |
| Promise&lt;[TableMetadata](/api/types/#type-tablemetadata)&gt; | The table metadata object |

## `static` tableMetadata()

```js
const metadata = Person.tableMetadata(opt);
```

Synchronously returns the table metadata object from the cache.

You can override this method to return a custom object if you don't want objection to use
[fetchTableMetadata](/api/model/static-methods.html#static-fetchtablemetadata).

See [fetchTableMetadata](/api/model/static-methods.html#static-fetchtablemetadata) for more information.

##### Arguments

| Argument | Type                                                          | Description      |
| -------- | ------------------------------------------------------------- | ---------------- |
| opt      | [TableMetadataOptions](/api/types/#type-tablemetadataoptions) | Optional options |

##### Return value

| Type                                            | Description               |
| ----------------------------------------------- | ------------------------- |
| [TableMetadata](/api/types/#type-tablemetadata) | The table metadata object |

##### Examples

A custom override that uses the property information in `jsonSchema`.

```js
class Person extends Model {
  static tableMetadata() {
    return {
      columns: Object.keys(this.jsonSchema.properties)
    };
  }
}
```

## `static` raw()

The [raw](/api/objection/#raw) helper of objection. `Person.raw(...)` is the same as `raw(...)` imported from `objection`. To get a knex raw builder, use `Person.knex().raw(...)`.

## `static` ref()

Returns a [ReferenceBuilder](/api/types/#class-referencebuilder) instance that is bound to the model class. Any reference created using it will add the correct table name to the reference.

```js
const { ref } = Person;
await Person.query().where(ref('name'), 'Ada Brook');
```

```sql
select "people".* from "people" where "people"."name" = 'Ada Brook'
```

`ref` uses the correct table name even when an alias has been given to the table.

```js
const { ref } = Person;
await Person.query()
  .alias('p')
  .where(ref('name'), 'Ada Brook');
```

```sql
select "p".* from "people" as "p" where "p"."name" = 'Ada Brook'
```

Note that the following two ways to use `Model.ref` are completely equivalent:

```js
const { ref } = Person;
await Person.query().where(ref('name'), 'Ada Brook');
```

```js
await Person.query().where(Person.ref('name'), 'Ada Brook');
```

Fields of JSON columns can be referenced with [field expressions](/api/types/#type-fieldexpression), on postgres and [MySQL](/fork/mysql.html#json-field-expressions):

```js
await Person.query().where(Person.ref('contact:email').castText(), 'ada@example.com');
```

`Model.ref()` also works in join callbacks. See [`Model.ref()` in join callbacks](/fork/joins.html#model-ref-in-join-callbacks).

In TypeScript, `Model.ref()` only accepts the columns of the model, and the result carries the type of the column. See [`Model.ref()` checks columns](/fork/typescript.html#model-ref-checks-columns).

## `static` fn()

The [fn](/api/objection/#fn) helper of objection. `Person.fn` is the same object as `fn` imported from `objection`, so `Person.fn.coalesce(...)` and `Person.fn('coalesce', ...)` work like `fn.coalesce(...)` and `fn('coalesce', ...)`.

## `static` knexQuery()

Shortcut for `Person.knex().table(Person.tableName)`
