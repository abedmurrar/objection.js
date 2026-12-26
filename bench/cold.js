'use strict';

// objection's own time for a query, on the mocked knex of the benchmarks, hot
// and after a pause: in a tight loop, after spinning 200 µs, after spinning
// 200 µs over an 8 MB buffer (the CPU caches are cold, the clock isn't), and
// after sleeping 1 ms (the process waits, as for the answer of a database).
// On a real database objection's code runs after such a wait every time, so
// it takes longer than the mocked scenarios of `count.js` show. Each pause
// runs for two checkouts of objection. Prints a Markdown table of the medians,
// in µs per query.
//
// For the manual `benchmark` workflow (.github/workflows/benchmark.yml):
//
//   node bench/cold.js --base <checkout> --head <checkout> [--rounds 3]

const { compareCheckouts, median } = require('./checkouts');

const PAUSES = ['hot', 'spin 200 µs', 'spin 200 µs over 8 MB', 'sleep 1 ms'];

compareCheckouts({ file: __filename, rounds: 3, worker, report });

function report(results, rounds) {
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
    'knex: delete by id': () => knex('persons').where('id', 0).delete(),
    'deleteById()': () => Person.query().deleteById(0),
    'deleteById(), useSqlCache': () => CachedPerson.query().deleteById(0),
    'knex: find by id': () => knex('persons').where('id', 1).first(),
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

  return result;
}
