'use strict';

const fs = require('node:fs');
const path = require('node:path');

// The installed version of a package of bench/orms, so that a label can't
// name another version than the one that runs.
// Read from the file: some packages don't export their package.json.
function installed(name) {
  const file = path.join(__dirname, '..', 'node_modules', name, 'package.json');
  return JSON.parse(fs.readFileSync(file, 'utf8')).version;
}

// The contenders, in display order. `fork` is the checkout given with `--lib`.
// `clients` are the `BENCH_CLIENT`s a contender runs on, `mysql2` if not given.
const CONTENDERS = {
  fork: {
    file: 'objection.js',
    options: { variant: 'fork' },
    label: '@abedmurrar/objection (this checkout)',
    clients: ['mysql2', 'pg'],
  },
  'fork-native-pool': {
    file: 'objection.js',
    options: { variant: 'fork', nativePool: true },
    label: "@abedmurrar/objection on mysql2's own pool",
    // Only run when named with --contenders.
    optIn: true,
  },
  'fork-sql-cache': {
    file: 'objection.js',
    options: { variant: 'fork', sqlCache: true },
    label: '@abedmurrar/objection with useSqlCache',
    clients: ['mysql2', 'pg'],
    optIn: true,
  },
  'fork-prepared': {
    file: 'objection.js',
    options: { variant: 'fork', sqlCache: true, prepared: true },
    label: '@abedmurrar/objection, cached and prepared',
    optIn: true,
  },
  'objection-4.4.2': {
    file: 'objection.js',
    options: { variant: 'objection-4.4.2' },
    label: 'objection 4.4.2',
  },
  'objection-3.1.5': {
    file: 'objection.js',
    options: { variant: 'objection-3.1.5' },
    label: 'objection 3.1.5',
  },
  knex: { file: 'knex.js', options: {}, label: `knex ${installed('knex')} (no ORM)` },
  kysely: { file: 'kysely.js', options: {}, label: `kysely ${installed('kysely')}` },
  drizzle: { file: 'drizzle.js', options: {}, label: `drizzle-orm ${installed('drizzle-orm')}` },
  sequelize: { file: 'sequelize.js', options: {}, label: `sequelize ${installed('sequelize')}` },
  typeorm: { file: 'typeorm.js', options: {}, label: `typeorm ${installed('typeorm')}` },
  'mikro-orm': {
    file: 'mikro-orm.js',
    options: {},
    label: `mikro-orm ${installed('@mikro-orm/core')}`,
  },
};

module.exports = { CONTENDERS };
