// A part of the example schema of the docs, with the same table and column
// names: https://abedmurrar.github.io/objection.js/guide/example-schema
exports.up = (knex) => {
  return knex.schema
    .createTable('people', (table) => {
      // The actors and the directors: one person can act in one movie and
      // direct another.
      table.increments('id').primary();
      table.string('name').notNullable();
      table.date('birthDate');

      table
        .integer('mentorId')
        .unsigned()
        .references('id')
        .inTable('people')
        .onDelete('SET NULL')
        .index();

      table.json('contact');
    })
    .createTable('movies', (table) => {
      table.increments('id').primary();
      table.string('title').notNullable();
      table.integer('releaseYear');

      table
        .integer('directorId')
        .unsigned()
        .references('id')
        .inTable('people')
        .onDelete('SET NULL')
        .index();
    })
    .createTable('movie_actors', (table) => {
      table
        .integer('movieId')
        .unsigned()
        .notNullable()
        .references('id')
        .inTable('movies')
        .onDelete('CASCADE')
        .index();

      table
        .integer('personId')
        .unsigned()
        .notNullable()
        .references('id')
        .inTable('people')
        .onDelete('CASCADE')
        .index();

      // The role the person plays in the movie.
      table.string('characterName');
      table.primary(['movieId', 'personId']);
    })
    .createTable('reviews', (table) => {
      table.increments('id').primary();

      table
        .integer('movieId')
        .unsigned()
        .notNullable()
        .references('id')
        .inTable('movies')
        .onDelete('CASCADE')
        .index();

      table.integer('score').notNullable();
      table.text('body');
    });
};

exports.down = (knex) => {
  return knex.schema
    .dropTableIfExists('reviews')
    .dropTableIfExists('movie_actors')
    .dropTableIfExists('movies')
    .dropTableIfExists('people');
};
