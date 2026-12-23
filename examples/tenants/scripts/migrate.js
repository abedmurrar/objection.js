'use strict';

// `npm run migrate`: the control database, then the database of every tenant,
// one at a time. A new tenant's database is migrated when it's created.

const { controlKnex, destroyAll } = require('../src/db');
const { Tenant } = require('../src/models');
const { migrateTenant } = require('../src/services/tenants');

async function main() {
  const [, control] = await controlKnex.migrate.latest();
  console.log(`control database: ${control.length} migration(s) run`);

  for (const tenant of await Tenant.query().orderBy('slug')) {
    const [, run] = await migrateTenant(tenant);
    console.log(`${tenant.slug} (${tenant.databaseName}): ${run.length} migration(s) run`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(destroyAll);
