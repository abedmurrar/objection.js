# Static Properties

## Mistyped properties

Since 5.26.0, a model class with a property that looks like one of objection's with a typing mistake emits a Node.js process warning, once. Without it, the property did nothing, so this model was never validated:

```js
class Person extends Model {
  static tableName = 'people';
  static jsonSchma = { type: 'object', required: ['firstName'] };
}
```

```
(node:4242) [OBJECTION_MODEL_PROPERTY] ObjectionWarning: The model class Person has a static property "jsonSchma", which objection doesn't use. Did you mean "jsonSchema"?
```

The same goes for the [static hooks](/api/model/static-methods.md#static-beforefind) and the [instance hooks](/api/model/instance-methods.md#beforeinsert), also for an instance hook without its `$`, like `beforeInsert()`. A class that has the right one too gets no warning, as the other one is its own.

If your app has a property of its own with such a name, rename it, or turn the warning off with `node --disable-warning=OBJECTION_MODEL_PROPERTY`.

## `static` tableName

```js
class Person extends Model {
  static get tableName() {
    return 'people';
  }
}
```

Name of the database table for this model.

Each model must set this.

## `static` relationMappings

This property defines the relations (relationships, associations) to other models.

`relationMappings` is an object (or a function/getter that returns an object) whose keys are relation names and values are [RelationMapping](/api/types/#type-relationmapping) instances. The `join` property in addition to the relation type define how the models are related to one another.

The `from` and `to` properties of the `join` object define the database columns through which the models are associated. Note that neither of these columns need to be primary keys. They can be any columns. In fact they can even be fields inside JSON columns (using the [ref](/api/objection/#ref) helper). `Model.ref()` works too, like `join: { from: Person.ref('id'), to: Movie.ref('directorId') }`: a ref without a table uses the table of its model class. In the case of ManyToManyRelation also the join table needs to be defined. This is done using the `through` object.

The `modelClass` passed to the relation mappings is the class of the related model. It can be one of the following:

1. A model class constructor
2. An absolute path to a module that exports a model class
3. A path relative to one of the paths in [modelPaths](/api/model/static-properties.html#static-modelpaths) array.

The file path versions are handy for avoiding require loops.

In TypeScript, the types of the relation properties are inferred from `relationMappings` when it has no type annotation. Wrap the mappings in [defineRelations()](/api/objection/#definerelations) to also keep the names of `extra` columns. See [Relations inferred from `relationMappings`](/fork/typescript.html#relations-inferred-from-relationmappings).

Further reading:

- [the relation guide](/guide/relations.html)
- [RelationMapping](/api/types/#type-relationmapping)

##### Examples

```js
const { Model, ref } = require('objection');

class Person extends Model {
  static get tableName() {
    return 'people';
  }

  static get relationMappings() {
    return {
      directedMovies: {
        relation: Model.HasManyRelation,
        modelClass: Movie,
        join: {
          from: 'people.id',
          to: 'movies.directorId'

          // Any of the `to` and `from` fields can also be
          // references to nested fields (or arrays of references).
          // Here the relation is created between `people.id` and
          // `movies.metadata.crew.directorId` properties. The reference
          // must be cast to the same type as the other key.
          //
          // to: ref('movies.metadata:crew.directorId').castInt()
        }
      },

      mentor: {
        relation: Model.BelongsToOneRelation,
        modelClass: Person,
        join: {
          from: 'people.mentorId',
          to: 'people.id'
        }
      },

      actedIn: {
        relation: Model.ManyToManyRelation,
        modelClass: Movie,
        join: {
          from: 'people.id',
          through: {
            from: 'movie_actors.personId',
            to: 'movie_actors.movieId'

            // If you have a model class for the join table
            // you can specify it like this:
            //
            // modelClass: MovieActor,

            // Columns listed here are automatically joined
            // to the related models on read and written to
            // the join table instead of the related table
            // on insert/update.
            //
            // extra: ['characterName', 'billingOrder']
          },
          to: 'movies.id'
        }
      }
    };
  }
}
```

## `static` idColumn

```js
class Person extends Model {
  static get idColumn() {
    return 'some_column_name';
  }
}
```

Name of the primary key column in the database table.

Composite id can be specified by giving an array of column names.

Defaults to 'id'.

You can return `null` in order to tell objection there is no primary key. This may be useful in models of join tables. Inserts then set no id on the models, and [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined), [findById](/api/query-builder/find-methods.html#findbyid) and updates or deletes with joins on databases that filter them by ids need a primary key.

## `static` jsonSchema

```js
class Person extends Model {
  static get jsonSchema() {
    return {
      type: 'object',
      required: ['name'],
      properties: {
        id: { type: 'integer' },
        name: { type: 'string', minLength: 1, maxLength: 255 },
        birthDate: { type: ['string', 'null'] } // optional
      }
    };
  }
}
```

The optional schema against which the model is validated.

Must follow [JSON Schema](https://json-schema.org) specification. If unset, no validation is done.

A schema only checks the properties that it names, and the other keys go to the database as columns. For JSON from a request, set `additionalProperties: false`, which rejects them. `insertGraph()` and `upsertGraph()` validate a row with the foreign keys that they set and the `extra` columns of its join table, so list those too.

A column can have more names than the one with the rule:

- `ROLE` for `role`: MySQL, MariaDB and SQLite ignore the case of a column's name.
- `user_role` for `userRole`, with [columnNameMappers](/api/model/static-properties.md#static-columnnamemappers) or [snake case mappers](/recipes/snake-case-to-camel-case-conversion.md).
- `contact:role` for a field of the JSON column `contact`.

[pickJsonSchemaProperties](/api/model/static-properties.md#static-pickjsonschemaproperties) leaves out the first two without an error, but not the fields of a JSON column that the schema names.

##### Read more

- [\$validate](/api/model/instance-methods.html#validate)
- [jsonAttributes](/api/model/static-properties.html#static-jsonattributes)
- [custom validation recipe](/recipes/custom-validation.html)

##### Examples

```js
class Person extends Model {
  static get jsonSchema() {
    return {
      type: 'object',
      required: ['name'],

      properties: {
        id: { type: 'integer' },
        mentorId: { type: ['integer', 'null'] },
        name: { type: 'string', minLength: 1, maxLength: 255 },
        birthDate: { type: ['string', 'null'] },

        // Properties defined as objects or arrays are
        // automatically converted to JSON strings when
        // writing to database and back to objects and arrays
        // when reading from database. To override this
        // behaviour, you can override the
        // Person.jsonAttributes property.
        contact: {
          type: 'object',
          properties: {
            email: { type: 'string' },
            phone: { type: 'string' }
          }
        }
      }
    };
  }
}
```

## `static` virtualAttributes

```js
class Movie extends Model {
  static get virtualAttributes() {
    return ['displayTitle', 'isFeatureLength'];
  }

  displayTitle() {
    return `${this.title} (${this.releaseYear})`;
  }

  get isFeatureLength() {
    return this.runtimeMinutes >= 75;
  }
}
```

Getters and methods listed here are serialized with real properties when [toJSON](/api/model/instance-methods.html#tojson) is called. Virtual attribute methods and getters must be synchronous.

The virtual values are not written to database. Only the "external" JSON format will contain them.

##### Examples

```js
class Movie extends Model {
  static get virtualAttributes() {
    return ['displayTitle', 'isFeatureLength'];
  }

  displayTitle() {
    return `${this.title} (${this.releaseYear})`;
  }

  get isFeatureLength() {
    return this.runtimeMinutes >= 75;
  }
}

const movie = Movie.fromJson({
  title: 'The Long Night',
  releaseYear: 2024,
  runtimeMinutes: 128
});

// Note that `toJSON` is always called automatically
// when an object is serialized to a JSON string using
// JSON.stringify. You very rarely need to call `toJSON`
// explicitly. koa, express and all other frameworks I'm
// aware of use JSON.stringify to serialize objects to JSON.
const pojo = movie.toJSON();

console.log(pojo.displayTitle); // --> 'The Long Night (2024)'
console.log(pojo.isFeatureLength); // --> true
```

You can also pass options to [toJSON](/api/model/instance-methods.html#tojson) to only serialize a subset of virtual attributes. In fact, when the `virtuals` option is used, the attributes don't even need to be listed in `virtualAttributes`.

```js
const pojo = movie.toJSON({ virtuals: ['displayTitle'] });
```

## `static` generatedColumns

```js
class Movie extends Model {
  static generatedColumns = ['titleLower'];
}
```

Columns that the database computes, like `titleLower varchar(255) generated always as (lower(title)) stored`. They are read like any other column, and left out of every insert, update, patch, upsert and graph write. MySQL, MariaDB, PostgreSQL and SQLite reject a value for a generated column, even the one they computed, and a fetched model sends it back: `movie.$query().update()` would write `titleLower`.

They're column names, like [idColumn](#static-idcolumn), so with [columnNameMappers](#static-columnnamemappers) like `snakeCaseMappers()`, list `title_lower`. A generated column given to `patch()` or `insert()` is left out too. They're removed from the result of [$toDatabaseJson()](/api/model/instance-methods.html#todatabasejson), which is what objection writes.

##### Examples

```js
const movie = await Movie.query().findById(1);
movie.title = 'Aliens';

// update `movies` set `title` = 'Aliens', ... where `id` = 1, without `titleLower`.
await movie.$query().update();
```

## `static` constraintFields

```js
class User extends Model {
  static constraintFields = {
    users_email_unique: 'email',
    users_org_handle_unique: { fields: ['orgId', 'handle'], message: 'is taken in this organization' },
    users_age_check: 'age',
    users_orgid_foreign: 'orgId',
  };
}
```

Constraints of the database whose violations a query of the model rejects with as a [ValidationError](/api/types/#class-validationerror) on fields, like the errors of the model's own validation, instead of a database error. An API can then answer every invalid input the same way: a duplicate email is `email: must be unique`, with status 400.

The keys are the names of unique, foreign key and check constraints. The values are a property name, an array of them, or `{ fields, message }`. The default messages are `must be unique`, `must reference an existing row` and `is not allowed`, with the keyword `unique`, `foreignKey` or `check` and the constraint in `params`, in the format of the errors of Ajv. The ValidationError comes from [createValidationError()](/api/model/static-methods.html#static-createvalidationerror), with `type` `ModelValidation`, and has the database's error as its `cause`. A constraint that isn't in the map, and a model without one, keep the database error.

- **MySQL and MariaDB** name the constraint of every kind. MySQL 8 names a duplicate key with its table, `users.users_email_unique`, which matches `users_email_unique` too.
- **PostgreSQL** names the constraint of every kind.
- **SQLite** names the columns of a unique violation, not its index, so the entry whose properties are those columns matches: give the properties of the index in its entry. It names a check constraint that has a name, and no foreign key, so a foreign key violation stays a `ForeignKeyViolationError` there.

Name the constraints in the migration to know their names on every database, like `table.unique(['email'], { indexName: 'users_email_unique' })`, `table.check('?? >= 0', ['age'], 'users_age_check')` and `.references('id').inTable('orgs').withKeyName('users_orgid_foreign')`.

It works in every query of the model, graph writes and transactions included. In a graph write, each model's own map is used for its rows.

##### Examples

```js
try {
  await User.query().insert({ email: 'ada@example.com' });
} catch (err) {
  // ValidationError: email: must be unique
  err.data; // { email: [{ message: 'must be unique', keyword: 'unique', params: { constraint: 'users_email_unique' } }] }
  err.cause; // the UniqueViolationError of the database
}
```

## `static` modifiers

Reusable query building functions that can be used in any query using [modify](/api/query-builder/other-methods.html#modify) method and in many other places.

Also see the [modifier recipe](/recipes/modifiers.html) for more info and examples.

```js
class Movie extends Model {
  static get modifiers() {
    return {
      recent(builder) {
        builder.where('releaseYear', '>=', 2020);
      },

      orderByTitle(builder) {
        builder.orderBy('title');
      }
    };
  }
}

class Review extends Model {
  static get modifiers() {
    return {
      positive(builder) {
        builder.where('score', '>=', 7);
      }
    };
  }
}
```

Modifiers can be used for relations in a `withGraphFetched` or `withGraphJoined` query.

::: code-group

```js [String]
Person.query().withGraphFetched(
  '[actedIn(recent, orderByTitle).actors, directedMovies.reviews(positive)]'
);
```

```js [Object]
Person.query().withGraphFetched({
  actedIn: { $modify: ['recent', 'orderByTitle'], actors: true },
  directedMovies: { reviews: { $modify: 'positive' } },
});
```

```js [Functions]
// The same filters as functions, without the model's modifiers.
const recentByTitle = (builder) => builder.where('releaseYear', '>=', 2020).orderBy('title');
const goodReviews = (builder) => builder.where('score', '>=', 7);

Person.query().withGraphFetched({
  actedIn: { $modify: recentByTitle, actors: true },
  directedMovies: { reviews: { $modify: goodReviews } },
});
```

:::

Modifiers can also be used through [modifyGraph](/api/query-builder/eager-methods.html#modifygraph):

::: code-group

```js [String]
Person.query()
  .withGraphFetched('[actedIn.actors, directedMovies.reviews]')
  .modifyGraph('actedIn', ['recent', 'orderByTitle'])
  .modifyGraph('directedMovies.reviews', 'positive');
```

```js [Object]
Person.query()
  .withGraphFetched({ actedIn: { actors: true }, directedMovies: { reviews: true } })
  .modifyGraph({ actedIn: true }, ['recent', 'orderByTitle'])
  .modifyGraph({ directedMovies: { reviews: true } }, 'positive');
```

:::

In TypeScript, modifier names and their arguments are checked when `modifiers` is an object without a type annotation, or a getter. See [Named modifiers are checked](/fork/typescript.html#named-modifiers-are-checked).

## `static` filters

Named conditions that [filters()](/api/query-builder/other-methods.html#filters) turns on for a query and every query it starts: eager loading, joins, the reads and writes of graph operations, and its subqueries. Each filter gets the query and the argument that `filters()` gives its name. Defaults to `null`. Nothing is on unless a query asks for it.

Use `query.tableRef()` for the table: inside joins and relation subqueries it has an alias.

```js
class Movie extends Model {
  static filters = {
    studio: (query, studioId) => query.where(`${query.tableRef()}.studioId`, studioId),
    released: (query) => query.whereNotNull(`${query.tableRef()}.releaseYear`),
  };
}

const movies = await Person.query()
  .withGraphFetched('directedMovies')
  .filters({ studio: 1, released: true });
```

A query applies the filters of its model class that it has names for, and leaves out the others. The new rows of an insert aren't filtered. See the [named filters recipe](/recipes/named-filters.md) for where filters reach and what they don't do.

## `static` modelPaths

```js
class Person extends Model {
  static get modelPaths() {
    return [__dirname];
  }
}
```

A list of paths from which to search for models for relations.

A model class can be defined for a relation in [relationMappings](/api/model/static-properties.html#static-relationmappings) as

1. A model class constructor
2. An absolute path to a module that exports a model class
3. A path relative to one of the paths in `modelPaths` array.

You probably don't want to define `modelPaths` property for each model. Once again we
recommend that you create a `BaseModel` super class for all your models and define
shared configuration such as this there.

##### Examples

Using a shared `BaseModel` superclass:

```js
const { Model } = require('objection');

// models/BaseModel.js
class BaseModel extends Model {
  static get modelPaths() {
    return [__dirname];
  }
}

module.exports = {
  BaseModel
};

// models/Person.js
const { BaseModel } = require('./BaseModel');

class Person extends BaseModel {
  ...
}
```

## `static` concurrency

```js
class Person extends Model {
  static get concurrency() {
    return 10;
  }
}
```

How many queries can be run concurrently per connection.

This doesn't limit the concurrency of the entire server. It only limits the number of concurrent queries that can be run on a single connection. By default knex connection pool size is 10, which means that the maximum number of concurrent queries started by objection is `Model.concurrency * 10`. You can also easily increase the knex pool size.

The default concurrency is 4 except for mssql, for which the default is 1. The mssql default is needed because of the buggy driver that only allows one query at a time per connection. From 4.0.0 to 4.2.1, the default was 1 for the graph writes of MySQL too, see [Graph operations run 4 queries at a time](/fork/mysql.html#graph-operations-run-4-queries-at-a-time).

In a MySQL or MariaDB transaction, a write is only sent once the queries before it have been answered, whatever the concurrency (since 5.21.0), see [Writes of a transaction are sent one at a time](/fork/mysql.html#writes-of-a-transaction-are-sent-one-at-a-time).

In a Postgres transaction (postgres, cockroachdb and redshift), eager loading and graph operations run their queries one at a time, whatever the concurrency. A transaction has one connection, node-postgres runs the queries of a connection one at a time, pg 8 warns when more than one waits for it, and pg 9 will reject them. Since 5.21.0, the queries that your code starts at once, like with `Promise.all()`, are sent one at a time too, on postgres and cockroachdb, in the transactions that objection starts, like with `Person.transaction()`. In one from `knex.transaction()`, they are from the first query of a model on (since 5.22.0). With pg's pipeline mode (pg 8.23 or later), the concurrency applies again, and graph operations in a transaction are faster than without it, see [Graph operations in a Postgres transaction](/fork/performance.html#graph-operations-in-a-postgres-transaction):

```js
const knex = Knex({
  client: 'pg',
  connection: { host: 'localhost', database: 'app', pipeline: true },
});
```

## `static` jsonAttributes

```js
class Person extends Model {
  static get jsonAttributes() {
    return ['awards', 'contact'];
  }
}
```

Properties that should be saved to database as JSON strings.

The properties listed here are serialized to JSON strings upon insertion/update to the database and parsed back to objects when models are read from the database. Combined with the postgresql's json or jsonb data type, this is a powerful way of representing documents as single database rows.

If this property is left unset all properties declared as objects or arrays in the [jsonSchema](/api/model/static-properties.html#static-jsonschema) are implicitly added to this list.

A JSON column can hold a string too, like `'123'`, when the property's schema allows strings, as in `{ anyOf: [{ type: 'object' }, { type: 'string' }] }`. `{ type: ['object', 'string'] }` allows the same, but Ajv's strict mode warns about it unless the validator is created with `allowUnionTypes: true`. See [JSON columns that hold strings](/recipes/json-string-columns.md). The Postgres drivers, mysql2 (on MariaDB from version 3.23, and not with its `jsonStrings` option) and the mariadb driver return JSON columns already parsed, so a string they return is the string the column holds, and it's read as it is. Other drivers, like SQLite's, return the JSON text, which is parsed. A string from a property whose schema doesn't allow strings is always parsed, so a `text` column that holds JSON objects works with every driver.

| Stored value | Schema allows strings | Read on Postgres, MySQL (mysql2), MariaDB (mariadb) | Read on SQLite, MariaDB (mysql2) |
| --- | --- | --- | --- |
| `'123'` | yes | `'123'` | `'123'` |
| `{ a: 1 }` | either | `{ a: 1 }` | `{ a: 1 }` |
| `'{"a":1}'` in a `text` column | no | `{ a: 1 }` | `{ a: 1 }` |

## `static` cloneObjectAttributes

```js
class Person extends Model {
  static get cloneObjectAttributes() {
    return false;
  }
}
```

If `true` (the default) object attributes (for example jsonb columns) are cloned when `$toDatabaseJson`, `$toJson` or `toJSON` is called. If this is set to `false`, they are not cloned. Note that nested `Model` instances inside relations etc. are still effectively cloned, because `$toJson` is called for them recursively, but their jsonb columns, again,
are not :)

`$toDatabaseJson` doesn't clone the plain objects and arrays of the [jsonAttributes](/api/model/static-properties.html#static-jsonattributes) in any case, since it turns them into strings right away. It does in a class with its own [\$formatDatabaseJson](/api/model/instance-methods.html#formatdatabasejson), which can change what it's given.

Usually you don't need to care about this setting, but if you have large object fields (for example large objects in jsonb columns) cloning the data can become slow and play a significant part in your server's performance. There's rarely a need to to clone this data, but since it has historically been copied, we cannot change the default behaviour
easily.

TLDR; Set this setting to `false` if you have large jsonb columns and you see that cloning that data takes a significant amount of time **when you profile the code**.

## `static` columnNameMappers

```js
const { Model, snakeCaseMappers } = require('objection');

class Person extends Model {
  static get columnNameMappers() {
    return snakeCaseMappers();
  }
}
```

The mappers to use to convert column names to property names in code.

Further reading:

- [snakeCaseMappers](/api/objection/#snakecasemappers)
- [snake_case to camelCase conversion recipe](/recipes/snake-case-to-camel-case-conversion.html)

##### Examples

If your columns are UPPER_SNAKE_CASE:

```js
const { Model, snakeCaseMappers } = require('objection');

class Person extends Model {
  static get columnNameMappers() {
    return snakeCaseMappers({ upperCase: true });
  }
}
```

The mapper signature:

```js
class Person extends Model {
  static columnNameMappers = {
    parse(obj) {
      // database --> code
    },

    format(obj) {
      // code --> database
    }
  };
}
```

## `static` uidProp

```js
class Person extends Model {
  static get uidProp() {
    return '#id';
  }
}
```

Name of the property used to store a temporary non-db identifier for the model.

NOTE: You cannot use any of the model's properties as `uidProp`. For example if your model has a property `id`, you cannot set `uidProp = 'id'`.

Defaults to '#id'.

## `static` uidRefProp

```js
class Person extends Model {
  static get uidRefProp() {
    return '#ref';
  }
}
```

Name of the property used to store a reference to a [uidProp](/api/model/static-properties.html#static-uidprop)

NOTE: You cannot use any of the model's properties as `uidRefProp`. For example if your model has a property `ref`, you cannot set `uidRefProp = 'ref'`.

Defaults to `'#ref'`.

## `static` dbRefProp

```js
class Person extends Model {
  static get dbRefProp() {
    return '#dbRef';
  }
}
```

Name of the property used to point to an existing database row from an `insertGraph` graph.

NOTE: You cannot use any of the model's properties as `dbRefProp`. For example if your model has a property `id`, you cannot set `dbRefProp = 'id'`.

Defaults to '#dbRef'.

## `static` propRefRegex

```js
class Person extends Model {
  static get propRefRegex() {
    return /#ref{([^.{}]+)\.([^{}]+)}/g;
  }
}
```

Regular expression for parsing a reference to a property.

Defaults to `/#ref{([^.{}]+)\.([^{}]+)}/g`.

## `static` pickJsonSchemaProperties

```js
class Person extends Model {
  static get pickJsonSchemaProperties() {
    return true;
  }
}
```

If this is `true` only properties in `jsonSchema` are picked when inserting or updating a row in the database. A field expression like `'contact:email'` is picked by its json column, here `contact`.

Defaults to `false`.

## `static` defaultGraphOptions

```js
class Person extends Model {
  static get defaultGraphOptions() {
    return {
      minimize: true,
      separator: '->',
      aliases: {},
      maxBatchSize: 10000
    };
  }
}
```

Sets the default options for [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) and [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined). See the possible
fields [here](/api/types/#type-graphoptions).

Defaults to `{ minimize: false, separator: ':', aliases: {} }`. Without a `maxBatchSize`, a relation is fetched for at most 10,000 owners a query on MySQL, MariaDB and PostgreSQL, and on SQLite 3.32 and newer, which the `sqlite3` driver tells (999 with an older SQLite or another driver), and fewer for a key of more than one column: 4,000 on PostgreSQL and 900 on SQLite, which reject longer lists of tuples. On MySQL and MariaDB, smaller batches can make a load of thousands of parents up to twice as fast outside a transaction, and slow it down in one: see [Batch size](/fork/performance.md#batch-size).

## `static` useLimitInFirst

```js
class Review extends Model {
  static get useLimitInFirst() {
    return true;
  }
}
```

If `true`, `limit(1)` is added to the query when [first()](/api/query-builder/other-methods.html#first) is called. Defaults to `false` for legacy reasons.

## `static` orderPagesById

```js
class BaseModel extends Model {
  static orderPagesById = true;
}
```

If `true`, the sort of [page()](/api/query-builder/other-methods.md#page) and [range()](/api/query-builder/other-methods.md#range) ends with the id columns. Defaults to `false`.

Rows with the same value have no order of their own, and a database can give them in another one for each page. Then a row is on two pages, and another one on none:

```js
await Review.query().orderBy('score', 'desc').page(2, 10);
```

```sql
-- false: the reviews with the same score are in any order
select `reviews`.* from `reviews` order by `score` desc limit 10 offset 20

-- true
select `reviews`.* from `reviews` order by `score` desc, `reviews`.`id` desc limit 10 offset 20
```

The ids go in the direction of the last sort column, and those that the query sorts by itself stay where they are. So write `orderBy('score', 'desc').orderBy('id')` for another direction.

The sort stays as it is:

- without an `orderBy()`, where the pages have no order at all
- with a `union()`, `unionAll()`, `intersect()`, `except()`, `from()` or `groupByRaw()`
- with a `groupBy()` or a `distinct()` that doesn't have all the id columns
- for a class whose `idColumn` is `null`

It costs nothing when an index on the sort columns ends with them, as MySQL and MariaDB end every index with the primary key. With more columns after them in the index, or an order the index doesn't have, the database sorts all the rows that the query finds. To leave it out for one query, use `limit()` and `offset()`, with [resultSize()](/api/query-builder/other-methods.md#resultsize) for the total. See [Rows with the same value](/recipes/paging.md#rows-with-the-same-value) for the numbers.

## `static` useAfterFindInGraphs

```js
class Review extends Model {
  static useAfterFindInGraphs = false;
}
```

If `true`, eager loading respects the static [afterFind()](/api/model/static-methods.html#static-afterfind) hook of this class: `withGraphJoined()` calls it for the related models of this class, and the related models it returns, e.g. filtered ones, are what `withGraphJoined()` and `withGraphFetched()` put in the graph. See [afterFind() with eager loading](/api/model/static-methods.html#with-eager-loading).

Defaults to `true` since 5.0. `false` keeps the behaviour of objection.js and of 4.x, where the hook decides nothing about the graph. Set it on a base model class to change it for all models.

## `static` useSqlCache

```js
class Person extends Model {
  static useSqlCache = true;
}
```

If `true`, the SQL of plain queries of this class is compiled once per shape of query and then run with the new values, which skips building and compiling the query in knex. A shape is what the query does without its values: `Person.query().findById(1)` and `Person.query().findById(2)` have the same shape, and the second one runs the SQL of the first with the id `2`. Defaults to `false`.

Only these are cached, after the `onBuild()` hooks have run:

- `findById()` and `whereComposite()`, also of composite ids
- `findByIds()` and `whereInComposite()` of one column, with up to 512 values of one type, which includes the queries of `withGraphFetched()` and `fetchGraph()`, also those that join the join table of a many-to-many relation. Each length of the list is SQL of its own, so the list is padded by repeating its last value: up to 4 values keep their length, and longer lists are rounded up to 5, 6, 7, 8, 10, 12, 14, 16, 20 and so on up to 512, at most a quarter more values. On PostgreSQL, a list of two or more numbers or strings is one array, `= any(?)`, which is the same SQL for every length, so it isn't padded and has no limit of 512. `IN (1, 2, 2)` finds the same rows as `IN (1, 2)`
- `where()` and `whereNot()` of a column with a string, number, bigint, boolean or `Date`, and an operator of `=`, `<`, `>`, `<=`, `>=`, `<>`, `!=`, `like` or `not like`, and of an object of columns, like `where({ name: 'Rex', species: 'dog' })`. A `null` instead of a value makes another shape, `IS NULL`
- `whereNull()`, `whereNotNull()`, `whereBetween()` and `whereNotBetween()` of a column
- `whereIn()` and `whereNotIn()` of a column with a list of up to 512 values of one type, which is padded like the one of `findByIds()`, also on PostgreSQL
- the `and` and `or` variants of these, like `orWhere()` and `orWhereIn()`
- `select()` of columns, with or without an alias, `orderBy()` of a column, `limit()`, `offset()` and `first()`
- `count()`, `countDistinct()`, `min()`, `max()`, `sum()`, `sumDistinct()`, `avg()` and `avgDistinct()` of one column, with or without an alias like `max('age as oldest')`, and `groupBy()` of columns
- `withGraphJoined()`, `joinRelated()` and its variants, with their aliases and options, of relations without a modifier, a `modify` or a filter, and without the `on` option. Their columns can be in the other clauses, like `where('director.name', 'Ada Brook')`
- `delete()` and `deleteById()`, without an order, a limit or an offset
- `patch()` and `update()`, also through `$query()`, without an order, a limit or an offset, when every value of the row is a string, number, bigint, boolean, `Date` or `null`. The row is read after the `$beforeUpdate()` hooks, so the columns that they set are part of the shape
- `insert()` of one row, also through `$query()` and through a relation, like `$relatedQuery('pets').insert()`, with the same values, without `returning()` or `onConflict()`. The row is read after the `$beforeInsert()` hooks, and rows with the same columns in another order have the same shape

A column can also be a [ref()](/api/objection/#ref) of one, like `Person.ref('name')`, except in the object of a `where({ ... })`, whose keys are names (since 5.22.0; before, only in a `select()` and in `findByIds()`). Not one of a JSON field, like `ref('address:city')`, or with a cast.

The count of `resultSize()`, which `page()` and `range()` run too, is cached when the query it counts is. A query with anything else that builds SQL is built as usual, like a `where()` with a callback, a `whereIn()` or `whereInComposite()` of several columns, of more than 512 values or with a `null` in the list, a `join()` that the query adds itself, a joined relation with a modifier, a many-to-many relation with a `modify` in its `join.through`, `raw()`, a subquery, and writes with a `raw()` or a field expression like `'json:attr'`. So are inserts of several rows. Values never become part of a key, and the first run of each shape checks that knex bound exactly the values the cache read, in the same order, or the shape isn't cached. Hooks, validation and the conversion of the rows into models run as usual, and knex runs the query: the connection or transaction, its `query` events and timeouts work as before.

Each model class and knex config keeps at most 10,000 shapes, whose keys and SQL add up to at most 1,000,000 characters. Once it's full, new shapes are built as usual and the cached ones stay. A `wrapIdentifier` in the knex config must not depend on the query, which objection doesn't pass to it anyway. See [the SQL cache](/fork/performance.md#the-sql-cache) for the numbers.

## `static` usePreparedStatements

```js
class Person extends Model {
  static useSqlCache = true;
  static usePreparedStatements = true;
}
```

If `true`, the queries that the [SQL cache](#static-usesqlcache) runs again are run as prepared statements, with the driver's `execute()`: the server parses and plans each shape once for each connection, and later runs only send the values. Only on MySQL and MariaDB with the `mysql2` or `mariadb` driver. Other databases and drivers ignore it, and so do the queries that the cache doesn't take. Defaults to `false`.

On MySQL 8.4 and MariaDB 10.6, a `findById()` took 6% to 10% less with it. Mind the server's `max_prepared_stmt_count`, which limits the statements of all its connections together: at the limit, queries run without a prepared statement, and take a round trip more. See [Prepared statements](/recipes/sql-cache.md#prepared-statements) for the numbers and the limits.

## `static` warnAboutUnloadedProperties

```js
class BaseModel extends Model {
  static warnAboutUnloadedProperties = process.env.NODE_ENV !== 'production';
}
```

If `true`, code that reads a column or a relation that the query of the model didn't load emits a Node.js process warning. Without it, the property is `undefined` and nothing says so, and TypeScript doesn't know which columns a `select()` has. This check never finds a deleted account:

```js
const person = await Person.query().findById(1).select('id', 'firstName');

if (person.deletedAt) {
  throw new Error('This account was deleted');
}
```

```
(node:4242) [OBJECTION_UNLOADED_PROPERTY] ObjectionWarning: The query didn't load "deletedAt" of this Person, and /app/src/people.js:3:12 reads it. Add it to the select() of the query.
```

There is one warning for each place that reads a property. It's for development and tests, and defaults to `false`. Set it on a base model class to turn it on for all models.

It knows the relations, the id and the properties of the [jsonSchema](/api/model/static-properties.md#static-jsonschema). For a class without a schema, call [fetchTableMetadata()](/api/model/static-methods.md#static-fetchtablemetadata) when the app starts, and it knows the columns of the table too.

- Only the models that a find returns are checked, with the models of their relations, also those of `page()`, `range()`, `cursorPage()` and `stream()`. The model of an `insert()` or a `patchAndFetch()` is not.
- Only your own code gets a warning. `toJSON()`, `{ ...person }` and packages like a logger or a serializer read what's there. A getter of yours that `toJSON()` calls for a [virtual attribute](/api/model/static-properties.md#static-virtualattributes) is your own code. When the attribute is `undefined` without the column, it's left out of the JSON and there is no warning, so a getter can say that it handles a missing column: `return this.birthDate === undefined ? undefined : ageOf(this.birthDate)`.
- The hooks of the query, like `$afterFind()`, run before the check.
- When a property can be missing on purpose, ask with `'deletedAt' in person`, which gets no warning.
- A class field without `declare`, like `deletedAt;`, makes the property the model's own, so it isn't noticed.
- The models have another prototype than `new Person()`, still with `person instanceof Person`. `assert.deepStrictEqual()` of Node.js compares prototypes, so a found model isn't equal to one that you made there.
- In an app that is bundled into one file with objection, there are no warnings.

To fail a test for it, listen to `process.on('warning', (warning) => ...)` and check for the `code` `OBJECTION_UNLOADED_PROPERTY`.

## `static` relatedFindQueryMutates

```js
class Person extends Model {
  static get relatedFindQueryMutates() {
    return true;
  }
}
```

If `true`, the result of a find query started with [\$relatedQuery](/api/model/instance-methods.html#relatedquery) is also set to the relation property of the owner, as objection 1.x did. Defaults to `false`.

Deprecated. Use [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) or [\$fetchGraph](/api/model/instance-methods.html#fetchgraph) to load relations into a model.

## `static` relatedInsertQueryMutates

```js
class Person extends Model {
  static get relatedInsertQueryMutates() {
    return true;
  }
}
```

If `true`, the models inserted with [\$relatedQuery](/api/model/instance-methods.html#relatedquery) are also added to the relation property of the owner, as objection 1.x did. Defaults to `false`.

Deprecated, like [relatedFindQueryMutates](/api/model/static-properties.html#static-relatedfindquerymutates).

## `static` QueryBuilder

```js
class Person extends Model {
  static get QueryBuilder() {
    return MyCustomQueryBuilder;
  }
}
```

[QueryBuilder](/api/query-builder/) subclass to use for all queries created for this model.

This constructor is used whenever a query builder is created using [query](/api/model/static-methods.html#static-query), [\$query](/api/model/instance-methods.html#query), [\$relatedQuery](/api/model/instance-methods.html#relatedquery) or any other method that creates a query. You can override this to use your own [QueryBuilder](/api/query-builder/) subclass.

[Usage example](/recipes/custom-query-builder.html). In TypeScript, the custom query builder also needs a `'~rebind'` declaration. See [Custom query builders need one declaration](/fork/typescript.html#custom-query-builders-need-one-declaration).

## `static` BelongsToOneRelation

```js
class Person extends Model {
  static get relationMappings() {
    return {
      mentor: {
        relation: Model.BelongsToOneRelation,
        ...
      }
    };
  }
}
```

A relation type that can be used in [relationMappings](/api/model/static-properties.html#static-relationmappings) to create a belongs-to-one relationship. See [this section](/guide/relations.md) for more information about different relation types.

## `static` HasOneRelation

```js
class Movie extends Model {
  static get relationMappings() {
    return {
      poster: {
        relation: Model.HasOneRelation,
        ...
      }
    };
  }
}
```

A relation type that can be used in [relationMappings](/api/model/static-properties.html#static-relationmappings) to create a has-one relationship. See [this section](/guide/relations.md) for more information about different relation types.

## `static` HasManyRelation

```js
class Person extends Model {
  static get relationMappings() {
    return {
      directedMovies: {
        relation: Model.HasManyRelation,
        ...
      }
    };
  }
}
```

A relation type that can be used in [relationMappings](/api/model/static-properties.html#static-relationmappings) to create a has-many relationship. See [this section](/guide/relations.md) for more information about different relation types.

## `static` ManyToManyRelation

```js
class Person extends Model {
  static get relationMappings() {
    return {
      actedIn: {
        relation: Model.ManyToManyRelation,
        ...
      }
    };
  }
}
```

A relation type that can be used in [relationMappings](/api/model/static-properties.html#static-relationmappings) to create a many-to-many relationship. See [this section](/guide/relations.md) for more information about different relation types.

## `static` HasOneThroughRelation

```js
class Person extends Model {
  static get relationMappings() {
    return {
      agency: {
        relation: Model.HasOneThroughRelation,
        ...
      }
    };
  }
}
```

A relation type that can be used in [relationMappings](/api/model/static-properties.html#static-relationmappings) to create a has-one-through relationship. See [this section](/guide/relations.md) for more information about different relation types.
