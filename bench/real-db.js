'use strict';

// Small queries on a real MySQL 8.4: knex alone against objection, on the same
// knex instance and pool, for two checkouts of objection. Each round runs each
// checkout in its own process, one after the other, so that a change in the
// load of the machine affects both alike. Prints a Markdown table of the
// median of the rounds, in µs per query, run one after the other.
//
// For the manual `benchmark` workflow (.github/workflows/benchmark.yml), on
// the MySQL of docker-compose.yml with the database of setup-test-db.js:
//
//   node bench/real-db.js --base <checkout> --head <checkout> [--rounds 5]

const { execFileSync } = require('node:child_process');
const path = require('node:path');

const args = parseArgs(process.argv.slice(2));

if (args.worker) {
  worker(args.lib, Number(args.count || 5000)).catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  main();
}

function main() {
  const rounds = Number(args.rounds || 5);
  const checkouts = { base: path.resolve(args.base), head: path.resolve(args.head) };
  const results = { base: [], head: [] };

  for (let round = 0; round < rounds; round++) {
    for (const [name, lib] of Object.entries(checkouts)) {
      const out = execFileSync(process.execPath, [__filename, '--worker', '--lib', lib], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      results[name].push(JSON.parse(out));
    }
  }

  const ops = Object.keys(results.base[0]).filter((op) => op !== 'statements');
  console.log(`Medians of ${rounds} rounds, µs per query, on MySQL 8.4.\n`);
  console.log('| query | base | head | head - base |');
  console.log('| --- | ---: | ---: | ---: |');

  for (const op of ops) {
    const base = median(results.base.map((it) => it[op]));
    const head = median(results.head.map((it) => it[op]));
    console.log(
      `| ${op} | ${base.toFixed(1)} | ${head.toFixed(1)} | ${(head - base).toFixed(1)} |`,
    );
  }

  console.log('\nThe statements of one query of each kind, head:\n');
  for (const op of ops) {
    const sql = results.head[0].statements[op].map((it) => `\`${it}\``).join(', ');
    console.log(`- ${op}: ${sql}`);
  }

  console.log('\nEach round, base then head:\n');
  for (const op of ops) {
    const cells = results.base.map(
      (it, i) => `${it[op].toFixed(1)} / ${results.head[i][op].toFixed(1)}`,
    );
    console.log(`- ${op}: ${cells.join(', ')}`);
  }
}

async function worker(lib, count) {
  const { Model } = require(lib);
  const knex = require(path.join(lib, 'node_modules/knex'))({
    client: 'mysql2',
    connection: { host: '127.0.0.1', user: 'objection', database: 'objection_test' },
    pool: { min: 1, max: 4 },
  });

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

  for (const op of Object.values(ops)) {
    for (let i = 0; i < 1000; i++) await op();
  }

  // The statements that knex sends for each kind of query, as the client's
  // `query` events see them.
  const statements = {};

  for (const [name, op] of Object.entries(ops)) {
    const seen = [];
    const listener = (query) => seen.push(query.sql);
    knex.on('query', listener);
    await op();
    knex.off('query', listener);
    statements[name] = seen;
  }

  const result = {};

  for (const [name, op] of Object.entries(ops)) {
    const start = process.hrtime.bigint();
    for (let i = 0; i < count; i++) await op();
    result[name] = Number(process.hrtime.bigint() - start) / count / 1000;
  }

  result.statements = statements;

  await knex.schema.dropTableIfExists(table);
  await knex.destroy();
  process.stdout.write(JSON.stringify(result));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, '');
    out[key] = argv[i + 1] === undefined || argv[i + 1].startsWith('--') ? true : argv[++i];
  }
  return out;
}
