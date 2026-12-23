'use strict';

// The schema of each tenant's database: a part of the schema of the objection
// docs, https://abedmurrar.github.io/objection.js/guide/example-schema
exports.up = (knex) =>
  knex.schema
    .createTable('people', (table) => {
      table.increments('id');
      table.string('name', 200).notNullable();
      table.integer('birthYear');
    })
    .createTable('movies', (table) => {
      table.increments('id');
      table.string('title', 300).notNullable();
      table.integer('releaseYear');
    })
    .createTable('movie_actors', (table) => {
      table.integer('movieId').unsigned().notNullable().references('movies.id').onDelete('CASCADE');
      table
        .integer('personId')
        .unsigned()
        .notNullable()
        .references('people.id')
        .onDelete('CASCADE');
      table.string('characterName', 200);
      table.primary(['movieId', 'personId']);
    })
    .createTable('reviews', (table) => {
      table.increments('id');
      table.integer('movieId').unsigned().notNullable().references('movies.id').onDelete('CASCADE');
      table.tinyint('score').notNullable();
      table.text('body');
      table.timestamp('createdAt').notNullable().defaultTo(knex.fn.now());
    });

exports.down = (knex) =>
  knex.schema
    .dropTable('reviews')
    .dropTable('movie_actors')
    .dropTable('movies')
    .dropTable('people');
