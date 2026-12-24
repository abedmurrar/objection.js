// The default import: knex has no ESM entry point that Node uses, so Node
// loads its CommonJS file, whose `module.exports` is the knex function.
import createKnex, { type Knex } from 'knex';
import pg from 'pg';
import { Model } from '@abedmurrar/objection';
import { config } from './config.ts';

// PostgreSQL sends `count()` as a bigint and `avg()` as a numeric. pg returns
// both as strings, because they can be larger or more precise than a
// JavaScript number. Here they're numbers, so a page's `total` is a number,
// as its type says. Counts and the averages of scores fit; leave this out if
// you have bigint columns that don't.
pg.types.setTypeParser(pg.types.builtins.INT8, Number);
pg.types.setTypeParser(pg.types.builtins.NUMERIC, Number);

const knexConfig: Knex.Config = {
  client: 'pg',
  connection: {
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
  },
  pool: { min: 0, max: config.db.poolMax },
  // knex imports the .ts files with `import()`, and Node removes the types.
  migrations: {
    directory: new URL('../migrations', import.meta.url).pathname,
    loadExtensions: ['.ts'],
  },
  seeds: { directory: new URL('../seeds', import.meta.url).pathname, loadExtensions: ['.ts'] },
};

// One knex instance, and so one connection pool, for the whole process. Every
// model uses it unless a query is given a transaction.
export const knex = createKnex(knexConfig);
Model.knex(knex);
