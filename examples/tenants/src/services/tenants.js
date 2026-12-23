'use strict';

const crypto = require('node:crypto');
const { config } = require('../config');
const { controlKnex, tenantKnex, forgetTenantKnex } = require('../db');
const { Tenant, bindModels } = require('../models');
const { HttpError } = require('../errors');

function hashKey(apiKey) {
  return crypto.createHash('sha256').update(apiKey).digest('hex');
}

// The tenant whose API key this is, or undefined. The key has 192 random bits,
// so looking up its hash needs no constant-time comparison.
async function findTenantByKey(apiKey) {
  return Tenant.query().findOne({ apiKeyHash: hashKey(apiKey) });
}

// Creates the tenant's row, then its database, then its tables. The row comes
// first: its unique slug is what stops two requests from creating the same
// tenant, as MySQL can't create a database in a transaction. If a later step
// fails, the row goes, and the database too if this call created it.
async function createTenant({ slug, name }) {
  const apiKey = crypto.randomBytes(24).toString('base64url');

  // Validates the slug against the model's schema before it's used in a name.
  const tenant = await Tenant.query().insert({
    slug,
    name,
    databaseName: `${config.tenantDbPrefix}${slug}`,
    apiKeyHash: hashKey(apiKey),
  });

  let created = false;

  try {
    // `??` quotes the name as an identifier.
    await controlKnex.raw('CREATE DATABASE ?? CHARACTER SET utf8mb4', [tenant.databaseName]);
    created = true;
    await migrateTenant(tenant);
  } catch (err) {
    // A database that was already there isn't this call's to drop.
    if (created) {
      await forgetTenantKnex(tenant.databaseName);
      await controlKnex.raw('DROP DATABASE IF EXISTS ??', [tenant.databaseName]);
    }

    await Tenant.query().deleteById(tenant.id);

    // ER_DB_CREATE_EXISTS: left over from a tenant that was removed by hand.
    if (err.errno === 1007) {
      throw new HttpError(409, `The database ${tenant.databaseName} already exists`);
    }

    throw err;
  }

  return { tenant, apiKey };
}

// Brings a tenant's database to the latest migration.
async function migrateTenant(tenant) {
  return tenantKnex(tenant.databaseName).migrate.latest();
}

// The tenants with the number of movies of each, from each one's database:
// the bound models also work outside of a request.
async function listTenants() {
  const tenants = await Tenant.query().orderBy('slug');

  for (const tenant of tenants) {
    const { Movie } = bindModels(tenantKnex(tenant.databaseName));
    tenant.movieCount = await Movie.query().resultSize();
  }

  return tenants;
}

module.exports = { createTenant, findTenantByKey, listTenants, migrateTenant };
