'use strict';

// Runs a benchmark for two checkouts of objection, `--base` and `--head`, in
// `--rounds` rounds. Each round runs each checkout in its own process, one
// after the other, so that a change in the load of the machine affects both
// alike. The benchmarks of the manual `benchmark` workflow use it: `real-db.js`,
// `cold.js` and `graph.js`.

const { execFileSync } = require('node:child_process');
const path = require('node:path');

// `worker(lib)` measures the checkout in the folder `lib` and resolves to its
// results, `report({ base, head }, rounds)` prints those of every round.
function compareCheckouts({ file, rounds, worker, report }) {
  const args = parseArgs(process.argv.slice(2));

  if (args.worker) {
    worker(args.lib).then(
      (result) => process.stdout.write(JSON.stringify(result)),
      (err) => {
        console.error(err);
        process.exit(1);
      },
    );
    return;
  }

  const count = Number(args.rounds || rounds);
  const results = { base: [], head: [] };

  for (let round = 0; round < count; round++) {
    for (const name of ['base', 'head']) {
      const lib = path.resolve(args[name]);
      const out = execFileSync(process.execPath, [file, '--worker', '--lib', lib], {
        encoding: 'utf8',
        maxBuffer: 64 << 20,
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      results[name].push(JSON.parse(out));
    }
  }

  report(results, count);
}

// The medians of the `times` of each round, as a Markdown table, and then the
// times of each round.
function printTimes(results) {
  const ops = Object.keys(results.base[0].times);

  console.log('| query | base | head | head - base |');
  console.log('| --- | ---: | ---: | ---: |');

  for (const op of ops) {
    const base = median(results.base.map((it) => it.times[op]));
    const head = median(results.head.map((it) => it.times[op]));
    console.log(
      `| ${op} | ${base.toFixed(1)} | ${head.toFixed(1)} | ${(head - base).toFixed(1)} |`,
    );
  }

  console.log('\nEach round, base / head:\n');

  for (const op of ops) {
    const cells = results.base.map(
      (it, i) => `${it.times[op].toFixed(1)} / ${results.head[i].times[op].toFixed(1)}`,
    );
    console.log(`- ${op}: ${cells.join(', ')}`);
  }
}

function printStatements(statements) {
  console.log('\nThe statements of one run of each, head:\n');

  for (const [op, sql] of Object.entries(statements)) {
    console.log(`- ${op}: ${sql.map((it) => `\`\` ${it} \`\``).join(', ')}`);
  }
}

// The mean time of each of `ops`, in µs, run `count` times one after the other
// after `warmup` runs.
async function timeOps(ops, { warmup, count }) {
  const times = {};

  for (const op of Object.values(ops)) {
    for (let i = 0; i < warmup; i++) await op();
  }

  for (const [name, op] of Object.entries(ops)) {
    const start = process.hrtime.bigint();
    for (let i = 0; i < count; i++) await op();
    times[name] = Number(process.hrtime.bigint() - start) / count / 1000;
  }

  return times;
}

// The SQL that knex sends for one run of each of `ops`.
async function statementsOf(knex, ops) {
  const statements = {};

  for (const [name, op] of Object.entries(ops)) {
    const seen = [];
    const listener = (query) => seen.push(query.sql);
    knex.on('query', listener);
    await op();
    knex.off('query', listener);
    statements[name] = seen;
  }

  return statements;
}

// knex of the checkout, on the MySQL 8.4 of docker-compose.yml, with the
// database of setup-test-db.js.
function mysqlKnex(lib) {
  return require(path.join(lib, 'node_modules/knex'))({
    client: 'mysql2',
    connection: { host: '127.0.0.1', user: 'objection', database: 'objection_test' },
    pool: { min: 1, max: 4 },
  });
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

function parseArgs(argv) {
  const out = {};

  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, '');
    const next = argv[i + 1];
    out[key] = next === undefined || next.startsWith('--') ? true : argv[++i];
  }

  return out;
}

module.exports = {
  compareCheckouts,
  printTimes,
  printStatements,
  timeOps,
  statementsOf,
  mysqlKnex,
  median,
};
