'use strict';

// Small queries on a real MySQL 8.4: knex alone against objection, on the same
// knex instance and pool, for two checkouts of objection. Prints the medians
// of the rounds, in µs per query, run one after the other, the statements that
// each query sends, and where the CPU time of each goes. mysql2 alone, with the
// statement that objection sends, is the least that any of them can take.
//
// For the manual `benchmark` workflow (.github/workflows/benchmark.yml):
//
//   node bench/real-db.js --base <checkout> --head <checkout> [--rounds 5]

const {
  compareCheckouts,
  printTimes,
  printStatements,
  printPackages,
  timeOps,
  statementsOf,
  mysqlKnex,
  profileOf,
} = require('./checkouts');

compareCheckouts({
  file: __filename,
  rounds: 5,
  worker,
  report(results, rounds) {
    console.log(`Medians of ${rounds} rounds, µs per query, on MySQL 8.4.\n`);
    printTimes(results);
    printStatements(results.head[0].statements);
    printPackages(results.head[0].profiles);
  },
});

async function worker(lib, isFirst) {
  const { Model } = require(lib);
  const knex = mysqlKnex(lib);
  const table = 'bench_real_db_person';

  // The disk's time for a commit would hide the difference between the writes.
  await knex.raw('set global innodb_flush_log_at_trx_commit = 0');
  await knex.raw('set global sync_binlog = 0');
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

  // The inserts have a table of their own, so that the other queries always run
  // on the same rows.
  const insertTable = 'bench_real_db_inserted';
  await knex.schema.dropTableIfExists(insertTable);
  await knex.raw('create table ?? like ??', [insertTable, table]);

  class Person extends Model {
    static tableName = table;
  }

  class CachedPerson extends Person {
    static useSqlCache = true;
  }

  class InsertedPerson extends Model {
    static tableName = insertTable;
  }

  class CachedInsertedPerson extends InsertedPerson {
    static useSqlCache = true;
  }

  for (const modelClass of [Person, CachedPerson, InsertedPerson, CachedInsertedPerson]) {
    modelClass.knex(knex);
  }

  let id = 0;
  const nextId = () => (id = (id % 1000) + 1);
  // Another value for each update: 1000 ids and 83 ages give a row the age it
  // has only after 83 rounds of the ids.
  let changes = 0;
  const nextAge = () => ++changes % 83;
  const nextRow = () => ({ firstName: `f${++changes}`, lastName: 'l', age: changes % 83 });
  // One connection of the pool, which knex's queries would use too.
  const connection = await knex.client.acquireConnection();
  const mysql2 = (sql, values) =>
    new Promise((resolve, reject) => {
      connection.query({ sql }, values, (err, result) => (err ? reject(err) : resolve(result)));
    });
  const columns = `\`${table}\``;
  const findSql = `select ${columns}.* from ${columns} where ${columns}.\`id\` = ?`;
  const deleteSql = `delete from ${columns} where ${columns}.\`id\` = ?`;
  const updateSql = `update ${columns} set \`age\` = ? where ${columns}.\`id\` = ?`;
  const insertSql = `insert into \`${insertTable}\` (\`age\`, \`firstName\`, \`lastName\`) values (?, ?, ?)`;

  const ops = {
    'mysql2: find by id': () => mysql2(findSql, [nextId()]),
    'knex: find by id': () => knex(table).where('id', nextId()).first(),
    'objection: findById()': () => Person.query().findById(nextId()),
    'objection: findById(), useSqlCache': () => CachedPerson.query().findById(nextId()),
    'mysql2: delete by id (no row)': () => mysql2(deleteSql, [0]),
    'knex: delete by id (no row)': () => knex(table).where('id', 0).delete(),
    'objection: deleteById() (no row)': () => Person.query().deleteById(0),
    'objection: deleteById() (no row), useSqlCache': () => CachedPerson.query().deleteById(0),
    'mysql2: update by id': () => mysql2(updateSql, [nextAge(), nextId()]),
    'knex: update by id': () => knex(table).where('id', nextId()).update({ age: nextAge() }),
    'objection: patch() by id': () => Person.query().findById(nextId()).patch({ age: nextAge() }),
    'objection: patch() by id, useSqlCache': () =>
      CachedPerson.query().findById(nextId()).patch({ age: nextAge() }),
    'mysql2: insert a row': () => mysql2(insertSql, [++changes % 83, `f${changes}`, 'l']),
    'knex: insert a row': () => knex(insertTable).insert(nextRow()),
    'objection: insert() of a row': () => InsertedPerson.query().insert(nextRow()),
    'objection: insert() of a row, useSqlCache': () =>
      CachedInsertedPerson.query().insert(nextRow()),
    'knex: empty transaction': () => knex.transaction(async () => {}),
    'objection: empty transaction': () => Person.transaction(async () => {}),
  };

  const times = await timeOps(ops, { warmup: 1000, count: 5000 });
  const statements = await statementsOf(knex, ops);
  const profiles = {};

  if (isFirst) {
    for (const [name, op] of Object.entries(ops)) {
      profiles[name] = await profileOf(op, 10000);
    }
  }

  knex.client.releaseConnection(connection);
  await knex.schema.dropTableIfExists(table);
  await knex.schema.dropTableIfExists(insertTable);
  await knex.destroy();
  return { times, statements, profiles };
}
