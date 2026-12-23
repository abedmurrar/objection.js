'use strict';

// A part of the schema of the objection docs, with the `deletedAt` columns of
// the soft delete plugin.
exports.up = (knex) =>
  knex.schema
    .createTable('people', (table) => {
      table.increments('id');
      table.string('name', 200).notNullable();
    })
    .createTable('movies', (table) => {
      table.increments('id');
      table.string('title', 300).notNullable();
      table.string('genre', 50).notNullable();
      table.integer('releaseYear').notNullable();
      table.integer('directorId').unsigned().references('people.id').onDelete('SET NULL');
      // Not in the table's `columns` option: an admin page can't read it.
      table.text('internalNote');
      // Set by a soft delete, null while the movie is listed.
      table.timestamp('deletedAt').nullable();
      table.index(['deletedAt', 'title']);
    })
    .createTable('reviews', (table) => {
      table.increments('id');
      table.integer('movieId').unsigned().notNullable().references('movies.id').onDelete('CASCADE');
      table.string('author', 200).notNullable();
      table.tinyint('score').notNullable();
      table.text('body');
      table.timestamp('deletedAt').nullable();
    });

exports.down = (knex) => knex.schema.dropTable('reviews').dropTable('movies').dropTable('people');
