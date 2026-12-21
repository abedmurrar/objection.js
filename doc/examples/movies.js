'use strict';

// The schema of the examples in these docs: movies, the people who act in,
// direct and produce them, their studios, reviews and posters, and the
// agencies that represent the people. Shown on /guide/example-schema, and run
// on every database by tests/integration/misc/exampleSchema.js.

const { Model } = require('@abedmurrar/objection');

// #region migration
async function up(knex) {
  await knex.schema.createTable('agencies', (table) => {
    table.increments('id').primary();
    table.string('name').notNullable();
  });

  // The actors, directors and producers: one person can act in one movie
  // and direct another.
  await knex.schema.createTable('people', (table) => {
    table.increments('id').primary();
    table.string('name').notNullable();
    table.date('birthDate');
    table.integer('mentorId').unsigned().references('people.id').onDelete('SET NULL');
    table.jsonb('awards');
    table.jsonb('contact');
  });

  await knex.schema.createTable('representations', (table) => {
    table.integer('personId').unsigned().notNullable().unique();
    table.integer('agencyId').unsigned().notNullable();
    table.foreign('personId').references('people.id').onDelete('CASCADE');
    table.foreign('agencyId').references('agencies.id').onDelete('CASCADE');
  });

  await knex.schema.createTable('studios', (table) => {
    table.increments('id').primary();
    table.string('name').notNullable();
    table.string('country');
  });

  await knex.schema.createTable('movies', (table) => {
    table.increments('id').primary();
    table.string('title').notNullable();
    table.integer('releaseYear');
    table.integer('runtimeMinutes');
    table.integer('studioId').unsigned().references('studios.id').onDelete('SET NULL');
    table.integer('directorId').unsigned().references('people.id').onDelete('SET NULL');
    table.jsonb('metadata');
  });

  await knex.schema.createTable('movie_actors', (table) => {
    table.integer('movieId').unsigned().notNullable();
    table.integer('personId').unsigned().notNullable();
    table.string('characterName');
    table.integer('billingOrder');
    table.primary(['movieId', 'personId']);
    table.foreign('movieId').references('movies.id').onDelete('CASCADE');
    table.foreign('personId').references('people.id').onDelete('CASCADE');
  });

  await knex.schema.createTable('movie_producers', (table) => {
    table.integer('movieId').unsigned().notNullable();
    table.integer('personId').unsigned().notNullable();
    // 'producer' or 'executive producer'.
    table.string('credit');
    table.primary(['movieId', 'personId']);
    table.foreign('movieId').references('movies.id').onDelete('CASCADE');
    table.foreign('personId').references('people.id').onDelete('CASCADE');
  });

  await knex.schema.createTable('reviews', (table) => {
    table.increments('id').primary();
    table.integer('movieId').unsigned().notNullable();
    table.integer('score').notNullable();
    table.text('body');
    table.timestamp('createdAt').defaultTo(knex.fn.now());
    table.timestamp('updatedAt').nullable();
    table.foreign('movieId').references('movies.id').onDelete('CASCADE');
  });

  await knex.schema.createTable('posters', (table) => {
    table.increments('id').primary();
    table.integer('movieId').unsigned().notNullable().unique();
    table.string('url').notNullable();
    table.foreign('movieId').references('movies.id').onDelete('CASCADE');
  });
}

async function down(knex) {
  const tables = [
    'posters',
    'reviews',
    'movie_producers',
    'movie_actors',
    'movies',
    'studios',
    'representations',
    'people',
    'agencies',
  ];

  for (const table of tables) {
    await knex.schema.dropTableIfExists(table);
  }
}
// #endregion migration

// #region models
class Person extends Model {
  static tableName = 'people';

  static jsonSchema = {
    type: 'object',
    required: ['name'],
    properties: {
      id: { type: 'integer' },
      name: { type: 'string', minLength: 1, maxLength: 255 },
      birthDate: { type: ['string', 'null'] },
      mentorId: { type: ['integer', 'null'] },
      awards: { type: 'array', items: { type: 'string' } },
      contact: {
        type: 'object',
        properties: {
          email: { type: 'string' },
          phone: { type: 'string' },
        },
      },
    },
  };

  // A function, so that it can name the classes declared after this one.
  static relationMappings = () => ({
    directedMovies: {
      relation: Model.HasManyRelation,
      modelClass: Movie,
      join: { from: 'people.id', to: 'movies.directorId' },
    },
    actedIn: {
      relation: Model.ManyToManyRelation,
      modelClass: Movie,
      join: {
        from: 'people.id',
        through: {
          from: 'movie_actors.personId',
          to: 'movie_actors.movieId',
          extra: ['characterName', 'billingOrder'],
        },
        to: 'movies.id',
      },
    },
    producedMovies: {
      relation: Model.ManyToManyRelation,
      modelClass: Movie,
      join: {
        from: 'people.id',
        through: {
          from: 'movie_producers.personId',
          to: 'movie_producers.movieId',
          extra: ['credit'],
        },
        to: 'movies.id',
      },
    },
    agency: {
      relation: Model.HasOneThroughRelation,
      modelClass: Agency,
      join: {
        from: 'people.id',
        through: { from: 'representations.personId', to: 'representations.agencyId' },
        to: 'agencies.id',
      },
    },
    mentor: {
      relation: Model.BelongsToOneRelation,
      modelClass: Person,
      join: { from: 'people.mentorId', to: 'people.id' },
    },
    mentees: {
      relation: Model.HasManyRelation,
      modelClass: Person,
      join: { from: 'people.id', to: 'people.mentorId' },
    },
  });
}

class Movie extends Model {
  static tableName = 'movies';

  static jsonSchema = {
    type: 'object',
    required: ['title'],
    properties: {
      id: { type: 'integer' },
      title: { type: 'string', minLength: 1, maxLength: 255 },
      releaseYear: { type: ['integer', 'null'] },
      runtimeMinutes: { type: ['integer', 'null'] },
      studioId: { type: ['integer', 'null'] },
      directorId: { type: ['integer', 'null'] },
      metadata: {
        type: 'object',
        properties: {
          budget: { type: 'number' },
          boxOffice: { type: 'number' },
          genres: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  };

  static relationMappings = () => ({
    director: {
      relation: Model.BelongsToOneRelation,
      modelClass: Person,
      join: { from: 'movies.directorId', to: 'people.id' },
    },
    actors: {
      relation: Model.ManyToManyRelation,
      modelClass: Person,
      join: {
        from: 'movies.id',
        through: {
          from: 'movie_actors.movieId',
          to: 'movie_actors.personId',
          extra: ['characterName', 'billingOrder'],
        },
        to: 'people.id',
      },
    },
    producers: {
      relation: Model.ManyToManyRelation,
      modelClass: Person,
      join: {
        from: 'movies.id',
        through: {
          from: 'movie_producers.movieId',
          to: 'movie_producers.personId',
          extra: ['credit'],
        },
        to: 'people.id',
      },
    },
    studio: {
      relation: Model.BelongsToOneRelation,
      modelClass: Studio,
      join: { from: 'movies.studioId', to: 'studios.id' },
    },
    reviews: {
      relation: Model.HasManyRelation,
      modelClass: Review,
      join: { from: 'movies.id', to: 'reviews.movieId' },
    },
    poster: {
      relation: Model.HasOneRelation,
      modelClass: Poster,
      join: { from: 'movies.id', to: 'posters.movieId' },
    },
  });
}

class Studio extends Model {
  static tableName = 'studios';

  static relationMappings = () => ({
    movies: {
      relation: Model.HasManyRelation,
      modelClass: Movie,
      join: { from: 'studios.id', to: 'movies.studioId' },
    },
  });
}

class Review extends Model {
  static tableName = 'reviews';

  static jsonSchema = {
    type: 'object',
    required: ['score'],
    properties: {
      id: { type: 'integer' },
      movieId: { type: 'integer' },
      score: { type: 'integer', minimum: 1, maximum: 10 },
      body: { type: ['string', 'null'] },
    },
  };

  static relationMappings = () => ({
    movie: {
      relation: Model.BelongsToOneRelation,
      modelClass: Movie,
      join: { from: 'reviews.movieId', to: 'movies.id' },
    },
  });
}

class Poster extends Model {
  static tableName = 'posters';
}

class Agency extends Model {
  static tableName = 'agencies';
}
// #endregion models

module.exports = { up, down, Person, Movie, Studio, Review, Poster, Agency };
