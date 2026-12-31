'use strict';

const { Model } = require('@abedmurrar/objection');
const { controlKnex } = require('../db');

// A row of the control database. Unlike the models of a tenant's database, it
// has its knex instance set once, for the whole process.
class Tenant extends Model {
  static tableName = 'tenants';

  static jsonSchema = {
    type: 'object',
    required: ['slug', 'name'],
    additionalProperties: false,
    properties: {
      id: { type: 'integer' },
      // The slug goes into the name of the tenant's database, so it's checked
      // here, and the SQL that creates the database quotes it as well.
      slug: { type: 'string', pattern: '^[a-z][a-z0-9_]{1,30}$' },
      name: { type: 'string', minLength: 1, maxLength: 200 },
      databaseName: { type: 'string' },
      apiKeyHash: { type: 'string' },
    },
  };

  // The hash of the key never leaves the server.
  $formatJson(json) {
    const { apiKeyHash: _, ...rest } = super.$formatJson(json);
    return rest;
  }
}

Tenant.knex(controlKnex);

module.exports = { Tenant };
