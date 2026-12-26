'use strict';

// Small queries on a real MySQL 8.4: knex alone against objection, on the same
// knex instance and pool, for two checkouts of objection. Prints the medians
// of the rounds, in µs per query, run one after the other, and the statements
// that each query sends.
//
// For the manual `benchmark` workflow (.github/workflows/benchmark.yml):
//
//   node bench/real-db.js --base <checkout> --head <checkout> [--rounds 5]

const {
  compareCheckouts,
  printTimes,
  printStatements,
  timeOps,
  statementsOf,
  mysqlKnex,
} = require('./checkouts');

compareCheckouts({
  file: __filename,
  rounds: 5,
  worker,
  report(results, rounds) {
    console.log(`Medians of ${rounds} rounds, µs per query, on MySQL 8.4.\n`);
    printTimes(results);
    printStatements(results.head[0].statements);
  },
});

async function worker(lib) {
  const { Model } = require(lib);
  const knex = mysqlKnex(lib);
  const table = 'bench_real_db_person';

  await knex.schema.dropTableIfExists(table);
  await knex.schema.createTable(table, (t) => {
    t.increments('id');
    t.string('firstName');
    t.string('lastName');
    t.integer('age');
  });
  const rows = [];
  for (let i = 0; i < 1000; i++) {
    rows.push({ firstName: `f${i}`, lastName: `l${i}`, age: i % 80 });
  }
  await knex(table).insert(rows);

  class Person extends Model {
    static tableName = table;
  }

  class CachedPerson extends Person {
    static useSqlCache = true;
  }

  Person.knex(knex);
  CachedPerson.knex(knex);

  let id = 0;
  const nextId = () => (id = (id % 1000) + 1);
  const ops = {
    'knex: find by id': () => knex(table).where('id', nextId()).first(),
    'objection: findById()': () => Person.query().findById(nextId()),
    'objection: findById(), useSqlCache': () => CachedPerson.query().findById(nextId()),
    'knex: delete by id (no row)': () => knex(table).where('id', 0).delete(),
    'objection: deleteById() (no row)': () => Person.query().deleteById(0),
    'objection: deleteById() (no row), useSqlCache': () => CachedPerson.query().deleteById(0),
  };

  const times = await timeOps(ops, { warmup: 1000, count: 5000 });
  const statements = await statementsOf(knex, ops);

  await knex.schema.dropTableIfExists(table);
  await knex.destroy();
  return { times, statements };
}
