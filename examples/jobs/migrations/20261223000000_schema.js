'use strict';

// A part of the schema of the objection docs, with the two columns that the
// recompute job keeps up to date, and the table where jobs keep their place.
exports.up = (knex) =>
  knex.schema
    .createTable('movies', (table) => {
      table.increments('id');
      table.string('title', 300).notNullable();
      table.integer('releaseYear');
      // Kept by `npm run recompute`, so that a list of movies can sort by them
      // without counting the reviews each time.
      table.integer('reviewCount').notNullable().defaultTo(0);
      table.decimal('averageScore', 4, 2);
      table.index(['releaseYear', 'id']);
    })
    .createTable('reviews', (table) => {
      table.increments('id');
      table.integer('movieId').unsigned().notNullable().references('movies.id').onDelete('CASCADE');
      table.tinyint('score').notNullable();
      table.text('body');
      table.timestamp('createdAt').notNullable().defaultTo(knex.fn.now());
    })
    .createTable('job_cursors', (table) => {
      table.string('job', 100).primary();
      // The `next` of the last page that the job finished, or null when it
      // finished the table.
      table.string('cursor', 1000);
      table.timestamp('updatedAt').notNullable().defaultTo(knex.fn.now());
    });

exports.down = (knex) =>
  knex.schema.dropTable('job_cursors').dropTable('reviews').dropTable('movies');
