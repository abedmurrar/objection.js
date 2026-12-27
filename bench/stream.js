'use strict';

// Reading every row of a large result on MySQL 8.4: awaiting the query against
// `stream()`, for two checkouts of objection, with the streams of mysql2 and of
// knex, which `stream()` reads from, on the same pool. Prints the medians of the
// rounds, in µs per run, and where the CPU time of each goes.
//
// For the manual `benchmark` workflow (.github/workflows/benchmark.yml):
//
//   node bench/stream.js --base <checkout> --head <checkout> [--rounds 5]

const {
  compareCheckouts,
  printTimes,
  printPackages,
  timeOps,
  mysqlKnex,
  profileOf,
} = require('./checkouts');

const TABLE = 'bench_stream_person';
const ROWS = 10000;

compareCheckouts({
  file: __filename,
  rounds: 5,
  worker,
  report(results, rounds) {
    console.log(`Medians of ${rounds} rounds, µs for ${ROWS} rows, on MySQL 8.4.\n`);
    printTimes(results);
    printPackages(results.head[0].profiles);
  },
});

async function worker(lib, isFirst) {
  const { Model } = require(lib);
  const knex = mysqlKnex(lib);

  await knex.schema.dropTableIfExists(TABLE);
  await knex.schema.createTable(TABLE, (t) => {
    t.increments('id');
    t.string('firstName');
    t.string('lastName');
    t.integer('age');
  });
  const rows = Array.from({ length: ROWS }, (_, i) => ({
    firstName: `f${i}`,
    lastName: `l${i}`,
    age: i % 80,
  }));
  await knex.batchInsert(TABLE, rows, 1000);

  class Person extends Model {
    static tableName = TABLE;
  }

  Person.knex(knex);

  // One connection of the pool, which knex's queries would use too.
  const connection = await knex.client.acquireConnection();

  // Reads `rows` to the end, like the loop of an app.
  async function read(rows) {
    let count = 0;

    for await (const row of rows) {
      count += row.id > 0 ? 1 : 0;
    }

    if (count !== ROWS) {
      throw new Error(`read ${count} rows instead of ${ROWS}`);
    }
  }

  const ops = {
    'mysql2: stream()': () => read(connection.query(`select * from ${TABLE}`).stream()),
    'knex: stream()': () => read(knex(TABLE).select().stream()),
    'objection: stream()': () => read(Person.query().stream()),
    'knex: await': async () => read(await knex(TABLE).select()),
    'objection: await': async () => read(await Person.query()),
  };

  const times = await timeOps(ops, { warmup: 30, count: 60 });
  const profiles = {};

  if (isFirst) {
    for (const [name, op] of Object.entries(ops)) {
      profiles[name] = await profileOf(op, 60);
    }
  }

  knex.client.releaseConnection(connection);
  await knex.schema.dropTableIfExists(TABLE);
  await knex.destroy();
  return { times, profiles };
}
