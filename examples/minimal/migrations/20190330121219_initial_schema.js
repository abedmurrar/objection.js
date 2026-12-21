'use strict';

exports.up = (knex) => {
  // The people table of the example schema of the docs, with fewer columns:
  // https://abedmurrar.github.io/objection.js/guide/example-schema
  return knex.schema.createTable('people', (table) => {
    table.increments('id').primary();
    table.string('name');
    table.date('birthDate');
  });
};

exports.down = (knex) => {
  return knex.schema.dropTableIfExists('people');
};
