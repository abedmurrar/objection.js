'use strict';

// objection's own time for a query, on the mocked knex of the benchmarks, hot
// and after a pause: in a tight loop, after spinning 200 µs, after spinning
// 200 µs over an 8 MB buffer (the CPU caches are cold, the clock isn't), and
// after sleeping 1 ms (the process waits, as for the answer of a database).
// On a real database objection's code runs after such a wait every time, so
// it takes longer than the mocked scenarios of `count.js` show. Each pause
// runs for two checkouts of objection, each in its own process, in rounds.
// Prints a Markdown table of the medians, in µs per query.
//
// For the manual `benchmark` workflow (.github/workflows/benchmark.yml):
//
//   node bench/cold.js --base <checkout> --head <checkout> [--rounds 3]

const { execFileSync } = require('node:child_process');
const path = require('node:path');

const PAUSES = ['hot', 'spin 200 µs', 'spin 200 µs over 8 MB', 'sleep 1 ms'];
const args = parseArgs(process.argv.slice(2));

if (args.worker) {
  worker(args.lib).catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  main();
}

function main() {
  const rounds = Number(args.rounds || 3);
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

  console.log(`Medians of ${rounds} rounds of the median query, µs, base / head.\n`);
  console.log(`| query | ${PAUSES.join(' | ')} |`);
  console.log(`| --- |${PAUSES.map(() => ' ---: |').join('')}`);

  for (const op of Object.keys(results.base[0])) {
    const cells = PAUSES.map((pause) => {
      const base = median(results.base.map((it) => it[op][pause]));
      const head = median(results.head.map((it) => it[op][pause]));
      return `${base.toFixed(1)} / ${head.toFixed(1)}`;
    });
    console.log(`| ${op} | ${cells.join(' | ')} |`);
  }
}

async function worker(lib) {
  const objection = require(lib);
  // The fixtures of this checkout, with the objection of `lib`.
  const { createMockKnex, defineModels } = require('./fixtures');
  const knex = createMockKnex(objection);
  const { Person } = defineModels(objection);

  class CachedPerson extends Person {
    static useSqlCache = true;
  }

  Person.knex(knex);
  CachedPerson.knex(knex);

  const ops = {
    'deleteById()': () => Person.query().deleteById(0),
    'findById()': () => Person.query().findById(1),
    'findById(), useSqlCache': () => CachedPerson.query().findById(1),
    "where('age', '>', 30)": () => Person.query().where('age', '>', 30),
  };

  const buffer = new Uint8Array(8 << 20);
  let at = 0;
  const pauses = {
    hot: () => undefined,
    'spin 200 µs': () => {
      const end = process.hrtime.bigint() + 200000n;
      while (process.hrtime.bigint() < end);
    },
    'spin 200 µs over 8 MB': () => {
      const end = process.hrtime.bigint() + 200000n;
      while (process.hrtime.bigint() < end) {
        for (let i = 0; i < 4096; i++) {
          buffer[at] = (buffer[at] + 1) & 255;
          at = (at + 64) % buffer.length;
        }
      }
    },
    'sleep 1 ms': () => new Promise((resolve) => setTimeout(resolve, 1)),
  };

  for (const op of Object.values(ops)) {
    for (let i = 0; i < 20000; i++) await op();
  }

  const result = {};
  const count = 2000;
  const times = new Array(count);

  for (const [name, op] of Object.entries(ops)) {
    result[name] = {};

    for (const pause of PAUSES) {
      for (let i = 0; i < count; i++) {
        await pauses[pause]();
        const start = process.hrtime.bigint();
        await op();
        times[i] = Number(process.hrtime.bigint() - start);
      }

      result[name][pause] = median(times) / 1000;
    }
  }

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
