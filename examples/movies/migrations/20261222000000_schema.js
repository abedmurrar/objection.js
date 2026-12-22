'use strict';

// The schema of the objection docs (see /guide/example-schema): movies, the
// people who act in, direct and produce them, their studios, reviews and
// posters, and the agencies that represent the people.

exports.up = async function up(knex) {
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
};

exports.down = async function down(knex) {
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
};
