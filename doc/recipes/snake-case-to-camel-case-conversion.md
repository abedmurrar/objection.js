# Snake case to camel case conversion

You may want to use snake_cased names in database and camelCased names in code. There are two ways to achieve this:

1. _Conversion in knex using [knexSnakeCaseMappers](/api/objection/#knexsnakecasemappers)_. When the conversion is done on knex level **everything** is converted to camel case including properties and identifiers in [relationMappings](/api/model/static-properties.html#static-relationmappings) and queries. When this method is used, objection has no idea the database is defined in snake case. All it ever sees is camel cased properties, identifiers and tables. This is because the conversion is done using knex's `postProcessResponse` and `wrapIdentifier` hooks which are executed by knex before objection receives the data.

2. _Conversion in objection using [snakeCaseMappers](/api/objection/#snakecasemappers)_. When the conversion is done on objection level only database columns of the returned rows (model instances) are converted to camel case. You still need to use snake case in [relationMappings](/api/model/static-properties.html#static-relationmappings) and queries. Note that [insert](/api/query-builder/mutate-methods.html#insert), [patch](/api/query-builder/mutate-methods.html#patch), [update](/api/query-builder/mutate-methods.html#update) and their variants still take objects in camel case. The reasoning is that objects passed to those methods usually come from the client that also uses camel case.

Let's assume this is our schema, a snake case version of the `people` table of [the example schema](/guide/example-schema):

<!-- doc-test: run
const exports = {};
-->

```js
exports.up = knex => {
  return knex.schema.createTable('movie_people', table => {
    table.increments('person_id').primary();
    table.string('full_name');
    table.date('birth_date');
    table.integer('mentor_id').unsigned().references('movie_people.person_id');
    table.jsonb('contact_info');
  });
};

exports.down = knex => {
  return knex.schema.dropTableIfExists('movie_people');
};
```

<!-- doc-test: run
await exports.up(knex);
-->

**knexSnakeCaseMappers:**

See [here](/api/objection/#knexsnakecasemappers) for the full list of options that can be passed to `knexSnakeCaseMappers`.

<!-- doc-test: skip: connects with its own knex instance -->

```js
const Knex = require('knex');
const { Model, knexSnakeCaseMappers } = require('objection');

const knex = Knex({
  client: 'postgres',

  connection: {
    host: '127.0.0.1',
    user: 'objection',
    database: 'objection_test'
  },

  // If your columns are UPPER_SNAKE_CASE you can use
  // knexSnakeCaseMappers({ upperCase: true })
  ...knexSnakeCaseMappers()
});

// ...

// When `knexSnakeCaseMappers` is used, you need to define tables,
// columns and relation mappings using camelCase.
class Person extends Model {
  static get tableName() {
    return 'moviePeople';
  }

  static get idColumn() {
    return 'personId';
  }

  static get relationMappings() {
    return {
      mentor: {
        relation: Model.BelongsToOneRelation,
        modelClass: Person,
        join: {
          from: 'moviePeople.mentorId',
          to: 'moviePeople.personId'
        }
      }
    };
  }
}

// ...

// All column names in queries need to be camel case too.
await Person.query().where('fullName', 'Ada Brook');
```

**snakeCaseMappers:**

See [here](/api/objection/#snakecasemappers) for the full list of options that can be passed to `snakeCaseMappers`.

```js
const { Model, snakeCaseMappers } = require('objection');

// When `snakeCaseMappers` is used, you still define tables,
// columns and relation mappings using snake_case.
class Person extends Model {
  static get columnNameMappers() {
    // If your columns are UPPER_SNAKE_CASE you can
    // use snakeCaseMappers({ upperCase: true })
    return snakeCaseMappers();
  }

  static get tableName() {
    return 'movie_people';
  }

  static get idColumn() {
    return 'person_id';
  }

  static get relationMappings() {
    return {
      mentor: {
        relation: Model.BelongsToOneRelation,
        modelClass: Person,
        join: {
          from: 'movie_people.mentor_id',
          to: 'movie_people.person_id'
        }
      }
    };
  }
}

// ...

// Queries need to use the database casing.
await Person.query().where('full_name', 'Ada Brook');
```

## Underscores before digits

With `underscoreBeforeDigits: true`, a digit gets an underscore before it, so `phoneLine2` becomes `phone_line_2`. A property that already has the underscore got a second one: `phone_line_2` became `phone_line__2`. With `noDoubleUnderscores: true`, no underscore goes right after an existing one:

```js
class Person extends Model {
  static tableName = 'movie_people';
  static idColumn = 'person_id';

  static get columnNameMappers() {
    // phoneLine2 and phone_line_2 are both the column phone_line_2.
    return snakeCaseMappers({ underscoreBeforeDigits: true, noDoubleUnderscores: true });
  }
}
```

The option is off by default, since turning it on renames the columns that had the double underscore. `knexSnakeCaseMappers()` takes it too.

## JSON keys in field expressions

A [field expression](/api/types/#type-fieldexpression) used as a property name, like `patch({ 'contactInfo:phoneNumber': '555-0101' })`, has only its column part converted by `snakeCaseMappers`, and its JSON keys stay as written, so the patch writes the key `phoneNumber` that `ref('contact_info:phoneNumber')` reads:

<!-- doc-test: only postgres mysql -->

```js
class Person extends Model {
  static tableName = 'movie_people';
  static idColumn = 'person_id';

  static get columnNameMappers() {
    return snakeCaseMappers();
  }
}

// Writes the key `phoneNumber` of the `contact_info` column.
await Person.query().patch({ 'contactInfo:phoneNumber': '555-0101' }).where('person_id', 1);
```

This is the default since 5.0. In 4.x it needed `preserveJsonKeys: true`, and without it the JSON keys were converted too, so the patch wrote the key `phone_number`. `snakeCaseMappers({ preserveJsonKeys: false })` keeps that behaviour.

`knexSnakeCaseMappers` never converts JSON keys either. `ref('contactInfo:phoneNumber')`, `patch({ 'contactInfo:phoneNumber': '555-0101' })` and `whereJsonHasAny('contactInfo', 'phoneNumber')` all use the key `phoneNumber` of the `contact_info` column.
