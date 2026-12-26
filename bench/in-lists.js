'use strict';

// How long MySQL 8.4 takes for the query that loads a relation, `where petId in
// (...)` on an indexed column, by the number of values. Up to 199 values, MySQL
// looks each of them up in the index to choose its plan. From 200 on
// (`eq_range_index_dive_limit`), it trusts the statistics of the table, which
// are old after a bulk load. So each list runs with old and with new statistics,
// as knex sends it, with hints that make MySQL look all or none of the values
// up, and with `force index`. Prints the medians of the rounds, in µs per run, and the
// plan of each.
//
// It doesn't time objection: `--base` and `--head` run the same SQL.
//
// For the manual `benchmark` workflow (.github/workflows/benchmark.yml):
//
//   node bench/in-lists.js --base <checkout> --head <checkout> [--rounds 5]

const { compareCheckouts, printTimes, timeOps, mysqlKnex } = require('./checkouts');

const TABLE = 'bench_in_list_toy';
const INDEX = 'bench_in_list_pet';
const PETS = 25000;
const TOYS_PER_PET = 2;
const SIZES = [2, 10, 50, 100, 199, 200, 1000];
const VARIANTS = {
  'as it is': ['', ''],
  'looks all up': ['/*+ SET_VAR(eq_range_index_dive_limit = 0) */ ', ''],
  'looks none up': ['/*+ SET_VAR(eq_range_index_dive_limit = 1) */ ', ''],
  'force index': ['', ` force index (${INDEX})`],
};

compareCheckouts({
  file: __filename,
  rounds: 5,
  worker,
  report(results, rounds) {
    console.log(
      `Medians of ${rounds} rounds, µs per run, on MySQL 8.4, of ${PETS * TOYS_PER_PET} rows.\n`,
    );
    printTimes(results);
    console.log('\nThe plan of each, access type, index and estimated rows:\n');
    for (const [op, plan] of Object.entries(results.head[0].plans)) {
      console.log(`- ${op}: ${plan}`);
    }
  },
});

async function worker(lib) {
  const knex = mysqlKnex(lib);

  try {
    await knex.schema.dropTableIfExists(TABLE);
    // Without the automatic update of the statistics, which runs in the
    // background some seconds after a load.
    await knex.raw(
      `create table ${TABLE} (
        id int unsigned auto_increment primary key,
        petId int unsigned not null,
        name varchar(100) not null,
        price int not null,
        index ${INDEX} (petId)
      ) stats_auto_recalc = 0`,
    );

    // The statistics are of a table with 1% of the rows.
    await insertPets(knex, 1, PETS / 100);
    await knex.raw(`analyze table ${TABLE}`);
    await insertPets(knex, PETS / 100 + 1, PETS);

    const times = {};
    const plans = {};

    for (const statistics of ['old', 'new']) {
      if (statistics === 'new') {
        await knex.raw(`analyze table ${TABLE}`);
      }

      const ops = {};

      for (const size of SIZES) {
        for (const [variant, [hint, index]] of Object.entries(VARIANTS)) {
          const marks = Array(size).fill('?').join(', ');
          const sql = `select ${hint}${TABLE}.* from ${TABLE}${index} where ${TABLE}.petId in (${marks})`;
          const name = `${size} values, ${statistics} statistics, ${variant}`;
          let run = 0;

          ops[name] = () => knex.raw(sql, petIds(size, ++run));
          const [[plan]] = await knex.raw(`explain ${sql}`, petIds(size, 0));
          plans[name] = `${plan.type}, ${plan.key}, ${plan.rows}`;
        }
      }

      Object.assign(times, await timeOps(ops, { warmup: 5, count: 40 }));
    }

    return { times, plans };
  } finally {
    await knex.schema.dropTableIfExists(TABLE);
    await knex.destroy();
  }
}

// Ids spread over the table, others in each run. 7919 is a prime, so that they
// are different ids.
function petIds(size, run) {
  return Array.from({ length: size }, (_, i) => ((run * 101 + i * 7919) % PETS) + 1);
}

async function insertPets(knex, first, last) {
  const rows = [];

  for (let petId = first; petId <= last; petId++) {
    for (let i = 0; i < TOYS_PER_PET; i++) {
      rows.push({ petId, name: `Toy ${petId} ${i}`, price: petId % 100 });
    }
  }

  await knex.batchInsert(TABLE, rows, 5000);
}
