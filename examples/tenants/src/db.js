'use strict';

const path = require('node:path');
const knexFactory = require('knex');
const { config } = require('./config');

const TENANT_MIGRATIONS = path.join(__dirname, '..', 'migrations', 'tenant');

function connection(database) {
  return {
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database,
    // MySQL 8.4 logs in with caching_sha2_password, which needs TLS or the
    // server's public key the first time. See DB_ALLOW_PUBLIC_KEY_RETRIEVAL in
    // .env.example: only for a database on your own machine.
    allowPublicKeyRetrieval: config.db.allowPublicKeyRetrieval,
  };
}

// The control database: the tenants, their databases and their API keys. Only
// the `Tenant` model uses it (see models/Tenant.js).
const controlKnex = knexFactory({
  client: 'mysql2',
  connection: connection(config.db.database),
  pool: { min: 0, max: config.db.poolMax },
  migrations: { directory: path.join(__dirname, '..', 'migrations', 'control') },
});

// One knex instance, and so one pool, for each tenant's database, made on its
// first request and kept for the next ones. With `min: 0`, a pool closes its
// connections after 30 s without queries, so a tenant that isn't in use costs
// no connection, only a small object here. Only the databases of tenants in the
// control database get here (see auth.js): a client can't make the app open
// other databases, or a pool for each value it sends.
const tenantKnexes = new Map();

function tenantKnex(database) {
  let knex = tenantKnexes.get(database);

  if (knex === undefined) {
    knex = knexFactory({
      client: 'mysql2',
      connection: connection(database),
      pool: { min: 0, max: config.db.tenantPoolMax, idleTimeoutMillis: 30_000 },
      migrations: { directory: TENANT_MIGRATIONS },
    });
    tenantKnexes.set(database, knex);
  }

  return knex;
}

// Removes a tenant's knex instance, as when its database is dropped.
async function forgetTenantKnex(database) {
  const knex = tenantKnexes.get(database);

  if (knex !== undefined) {
    tenantKnexes.delete(database);
    await knex.destroy();
  }
}

// Closes every pool, on shutdown and at the end of the tests.
async function destroyAll() {
  const knexes = [...tenantKnexes.values(), controlKnex];
  tenantKnexes.clear();
  await Promise.all(knexes.map((knex) => knex.destroy()));
}

module.exports = { controlKnex, tenantKnex, forgetTenantKnex, destroyAll };
