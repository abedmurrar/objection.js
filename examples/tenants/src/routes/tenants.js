'use strict';

const express = require('express');
const tenants = require('../services/tenants');
const { requireAdmin } = require('../auth');
const { body } = require('./body');

const tenantsRouter = express.Router();

tenantsRouter.use(requireAdmin);

// POST /tenants {"slug":"north","name":"North Cinema"}: creates the tenant and
// its database. The API key is in this response only.
tenantsRouter.post('/', async (req, res) => {
  const { slug, name } = body(req);
  const { tenant, apiKey } = await tenants.createTenant({ slug, name });
  res.status(201).json({ ...tenant.toJSON(), apiKey });
});

tenantsRouter.get('/', async (req, res) => {
  res.json(await tenants.listTenants());
});

module.exports = { tenantsRouter };
