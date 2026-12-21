# Getting started

To use objection.js all you need to do is [initialize knex](https://knexjs.org/guide/#node-js) and give the created knex instance to objection.js using [Model.knex(knex)](/api/model/static-methods.html#static-knex). Doing this installs the knex instance globally for all models (even the ones that have not been created yet). If you need to use multiple databases check out our [multi-tenancy recipe](/recipes/multitenancy-using-multiple-databases.html).

The next step is to create some migrations and models and start using objection.js. The best way to get started is to check out one of our example projects:

- [The minimal example](https://github.com/abedmurrar/objection.js/tree/main/examples/minimal) contains the bare minimum for you to start testing out things with objection.

```bash
git clone git@github.com:abedmurrar/objection.js.git objection
cd objection/examples/minimal
npm install
npm start
```

- [The koa example project](https://github.com/abedmurrar/objection.js/tree/main/examples/koa) is a simple [koa](https://koajs.com) server. The `client.js` file contains a bunch of http requests for you to start playing with the REST API.

```bash
git clone git@github.com:abedmurrar/objection.js.git objection
cd objection/examples/koa
npm install
npm start
```

We also have a [typescript version](https://github.com/abedmurrar/objection.js/tree/main/examples/koa-ts) of the example.

Also check out our [API reference](/api/query-builder/) and [recipe book](/recipes/).

If installing the example project seems like too much work, here is a simple standalone example. Just copy this into a file and run it. It uses two tables of [the example schema](/guide/example-schema) that the rest of these docs use: `people` and `movies`, related by the director of each movie.

::: code-group

```js [String]
// run the following command to install:
// npm install objection@npm:@abedmurrar/objection knex sqlite3

const { Model } = require('objection');
const Knex = require('knex');

// Initialize knex.
const knex = Knex({
  client: 'sqlite3',
  useNullAsDefault: true,
  connection: {
    filename: 'example.db',
  },
});

// Give the knex instance to objection.
Model.knex(knex);

class Person extends Model {
  static tableName = 'people';

  // A function, so that it can name `Movie`, which is declared below.
  static relationMappings = () => ({
    directedMovies: {
      relation: Model.HasManyRelation,
      modelClass: Movie,
      join: {
        from: 'people.id',
        to: 'movies.directorId',
      },
    },
  });
}

class Movie extends Model {
  static tableName = 'movies';

  static relationMappings = () => ({
    director: {
      relation: Model.BelongsToOneRelation,
      modelClass: Person,
      join: {
        from: 'movies.directorId',
        to: 'people.id',
      },
    },
  });
}

async function createSchema() {
  if (await knex.schema.hasTable('people')) {
    return;
  }

  // Create the database schema. You should use knex migration files
  // to do this. We create it here for simplicity.
  await knex.schema.createTable('people', (table) => {
    table.increments('id').primary();
    table.string('name');
  });

  await knex.schema.createTable('movies', (table) => {
    table.increments('id').primary();
    table.string('title');
    table.integer('releaseYear');
    table.integer('directorId').unsigned().references('people.id');
  });
}

async function main() {
  // Create a director and two of their movies.
  const director = await Person.query().insertGraph({
    name: 'Ada Brook',

    directedMovies: [
      { title: 'The Long Night', releaseYear: 2024 },
      { title: 'Northern Lights', releaseYear: 2019 },
    ],
  });

  console.log('created:', director);

  // Fetch the movies released after 2020, newest first, with their
  // director loaded eagerly.
  const movies = await Movie.query()
    .where('releaseYear', '>', 2020)
    .withGraphFetched('director')
    .orderBy('releaseYear', 'desc');

  console.log('movies:', movies);
}

createSchema()
  .then(() => main())
  .then(() => knex.destroy())
  .catch((err) => {
    console.error(err);
    return knex.destroy();
  });
```

```js [Object]
// run the following command to install:
// npm install objection@npm:@abedmurrar/objection knex sqlite3

const { Model } = require('objection');
const Knex = require('knex');

// Initialize knex.
const knex = Knex({
  client: 'sqlite3',
  useNullAsDefault: true,
  connection: {
    filename: 'example.db',
  },
});

// Give the knex instance to objection.
Model.knex(knex);

class Person extends Model {
  static tableName = 'people';

  // A function, so that it can name `Movie`, which is declared below.
  static relationMappings = () => ({
    directedMovies: {
      relation: Model.HasManyRelation,
      modelClass: Movie,
      join: {
        from: 'people.id',
        to: 'movies.directorId',
      },
    },
  });
}

class Movie extends Model {
  static tableName = 'movies';

  static relationMappings = () => ({
    director: {
      relation: Model.BelongsToOneRelation,
      modelClass: Person,
      join: {
        from: 'movies.directorId',
        to: 'people.id',
      },
    },
  });
}

async function createSchema() {
  if (await knex.schema.hasTable('people')) {
    return;
  }

  // Create the database schema. You should use knex migration files
  // to do this. We create it here for simplicity.
  await knex.schema.createTable('people', (table) => {
    table.increments('id').primary();
    table.string('name');
  });

  await knex.schema.createTable('movies', (table) => {
    table.increments('id').primary();
    table.string('title');
    table.integer('releaseYear');
    table.integer('directorId').unsigned().references('people.id');
  });
}

async function main() {
  // Create a director and two of their movies.
  const director = await Person.query().insertGraph({
    name: 'Ada Brook',

    directedMovies: [
      { title: 'The Long Night', releaseYear: 2024 },
      { title: 'Northern Lights', releaseYear: 2019 },
    ],
  });

  console.log('created:', director);

  // Fetch the movies released after 2020, newest first, with their
  // director loaded eagerly.
  const movies = await Movie.query()
    .where('releaseYear', '>', 2020)
    .withGraphFetched({ director: true })
    .orderBy('releaseYear', 'desc');

  console.log('movies:', movies);
}

createSchema()
  .then(() => main())
  .then(() => knex.destroy())
  .catch((err) => {
    console.error(err);
    return knex.destroy();
  });
```

:::
