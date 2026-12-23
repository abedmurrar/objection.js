'use strict';

// The control database: one row for each tenant.
exports.up = (knex) =>
  knex.schema.createTable('tenants', (table) => {
    table.increments('id');
    table.string('slug', 31).notNullable().unique();
    table.string('name', 200).notNullable();
    table.string('databaseName', 64).notNullable().unique();
    // The SHA-256 of the API key, in hex. The key itself is shown once, when
    // the tenant is created, and never stored.
    table.specificType('apiKeyHash', 'char(64)').notNullable().unique();
    table.timestamp('createdAt').notNullable().defaultTo(knex.fn.now());
  });

exports.down = (knex) => knex.schema.dropTable('tenants');
