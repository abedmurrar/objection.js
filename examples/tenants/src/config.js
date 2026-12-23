'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Reads `.env` next to package.json, if there is one, with Node's own loader.
// Variables already set in the environment win.
const envFile = path.join(__dirname, '..', '.env');

if (fs.existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

function int(name, fallback) {
  const value = process.env[name];

  if (value === undefined || value === '') {
    return fallback;
  }

  const number = Number(value);

  if (!Number.isInteger(number)) {
    throw new Error(`${name} must be an integer, got ${JSON.stringify(value)}`);
  }

  return number;
}

const tenantDbPrefix = process.env.TENANT_DB_PREFIX || 'tenant_';

// The prefix goes into database names, so it gets the same check as a slug.
if (!/^[a-z][a-z0-9_]{0,20}$/.test(tenantDbPrefix)) {
  throw new Error(
    `TENANT_DB_PREFIX must be lowercase letters, digits and _, got ${tenantDbPrefix}`,
  );
}

const config = {
  port: int('PORT', 3000),
  // No default: without a token, the /tenants routes refuse every request.
  adminToken: process.env.ADMIN_TOKEN || '',
  tenantDbPrefix,
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: int('DB_PORT', 3317),
    user: process.env.DB_USER || 'tenants',
    // `??`: an empty DB_PASSWORD is an empty password.
    password: process.env.DB_PASSWORD ?? 'tenants',
    database: process.env.DB_NAME || 'tenants',
    poolMax: int('DB_POOL_MAX', 5),
    tenantPoolMax: int('TENANT_POOL_MAX', 2),
    allowPublicKeyRetrieval: process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === 'true',
  },
};

module.exports = { config };
