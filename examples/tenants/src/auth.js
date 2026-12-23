'use strict';

const crypto = require('node:crypto');
const { config } = require('./config');
const { tenantKnex } = require('./db');
const { bindModels } = require('./models');
const { findTenantByKey } = require('./services/tenants');
const { HttpError } = require('./errors');

function bearerToken(req) {
  const match = /^Bearer (\S+)$/.exec(req.get('authorization') || '');
  return match ? match[1] : undefined;
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest();
}

// For the /tenants routes. The hashes have the same length, as
// `timingSafeEqual()` needs, and hide the token's length.
function requireAdmin(req, res, next) {
  const token = bearerToken(req);

  if (
    !config.adminToken ||
    !token ||
    !crypto.timingSafeEqual(sha256(token), sha256(config.adminToken))
  ) {
    throw new HttpError(401, 'Admin token required');
  }

  next();
}

// Finds the tenant by its API key, and puts its models, bound to its database,
// on the request. The tenant comes from the key, which the server checks, and
// never from a value the client chooses, like a header with a tenant name.
async function requireTenant(req, res, next) {
  const apiKey = bearerToken(req);
  const tenant = apiKey === undefined ? undefined : await findTenantByKey(apiKey);

  if (tenant === undefined) {
    throw new HttpError(401, 'API key required');
  }

  req.tenant = tenant;
  req.models = bindModels(tenantKnex(tenant.databaseName));
  next();
}

module.exports = { requireAdmin, requireTenant };
