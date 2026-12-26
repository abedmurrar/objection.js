'use strict';

// The insert of a small graph on a real MySQL 8.4, a person with 2 pets with 2
// toys each, in a transaction: `insertGraph()` against knex alone, once with
// the same 3 inserts that objection sends and once with an insert per parent,
// 5 in all. Prints the medians of the rounds, in µs per graph, the statements,
// and the functions of `insertGraph()` with the most CPU time of their own.
//
// MySQL doesn't wait for the disk at a commit here, as that wait is longer
// than the rest and changes from run to run.
//
// For the manual `benchmark` workflow (.github/workflows/benchmark.yml):
//
//   node bench/graph.js --base <checkout> --head <checkout> [--rounds 5]

const { Session } = require('node:inspector/promises');
const {
  compareCheckouts,
  printTimes,
  printStatements,
  timeOps,
  statementsOf,
  mysqlKnex,
} = require('./checkouts');

const TABLES = ['bench_graph_toy', 'bench_graph_pet', 'bench_graph_person'];
const INSERT_GRAPH = 'objection: insertGraph()';

compareCheckouts({
  file: __filename,
  rounds: 5,
  worker,
  report(results, rounds) {
    console.log(`Medians of ${rounds} rounds, µs per graph of 7 rows, on MySQL 8.4.\n`);
    printTimes(results);
    printStatements(results.head[0].statements);
    printProfile(results.head[0].profile);
  },
});

async function worker(lib) {
  const { Model } = require(lib);
  const knex = mysqlKnex(lib);
  const [toyTable, petTable, personTable] = TABLES;

  await knex.raw('set global innodb_flush_log_at_trx_commit = 0');
  await knex.raw('set global sync_binlog = 0');
  await dropTables(knex);
  await knex.schema.createTable(personTable, (t) => {
    t.increments('id');
    t.string('firstName', 100);
    t.string('lastName', 100);
    t.integer('age');
  });
  await knex.schema.createTable(petTable, (t) => {
    t.increments('id');
    t.integer('ownerId').unsigned().index();
    t.string('name', 100);
    t.string('species', 50);
  });
  await knex.schema.createTable(toyTable, (t) => {
    t.increments('id');
    t.integer('petId').unsigned().index();
    t.string('name', 100);
    t.integer('price');
  });

  class Toy extends Model {
    static tableName = toyTable;
  }

  class Pet extends Model {
    static tableName = petTable;
    static relationMappings = {
      toys: {
        relation: Model.HasManyRelation,
        modelClass: Toy,
        join: { from: `${petTable}.id`, to: `${toyTable}.petId` },
      },
    };
  }

  class Person extends Model {
    static tableName = personTable;
    static relationMappings = {
      pets: {
        relation: Model.HasManyRelation,
        modelClass: Pet,
        join: { from: `${personTable}.id`, to: `${petTable}.ownerId` },
      },
    };
  }

  Model.knex(knex);

  const ops = {
    'knex: 3 inserts': () =>
      knex.transaction(async (trx) => {
        const { pets, ...person } = graph();
        const [ownerId] = await trx(personTable).insert(person);
        // MySQL gives the rows of one insert consecutive ids.
        const [petId] = await trx(petTable).insert(
          pets.map(({ toys, ...pet }) => ({ ...pet, ownerId })),
        );
        await trx(toyTable).insert(
          pets.flatMap(({ toys }, i) => toys.map((toy) => ({ ...toy, petId: petId + i }))),
        );
      }),
    'knex: an insert per parent': () =>
      knex.transaction(async (trx) => {
        const { pets, ...person } = graph();
        const [ownerId] = await trx(personTable).insert(person);
        for (const { toys, ...pet } of pets) {
          const [petId] = await trx(petTable).insert({ ...pet, ownerId });
          await trx(toyTable).insert(toys.map((toy) => ({ ...toy, petId })));
        }
      }),
    [INSERT_GRAPH]: () => Person.transaction((trx) => Person.query(trx).insertGraph(graph())),
  };

  const times = await timeOps(ops, { warmup: 300, count: 800 });
  const statements = await statementsOf(knex, ops);
  const profile = await profileOf(ops[INSERT_GRAPH], 800);

  await dropTables(knex);
  await knex.destroy();
  return { times, statements, profile };
}

function graph() {
  return {
    firstName: 'Nested',
    lastName: 'Person',
    age: 30,
    pets: [0, 1].map((p) => ({
      name: `Pet ${p}`,
      species: 'dog',
      toys: [0, 1].map((t) => ({ name: `Toy ${t}`, price: 10 + t })),
    })),
  };
}

async function dropTables(knex) {
  for (const table of TABLES) {
    await knex.schema.dropTableIfExists(table);
  }
}

// The functions with the most CPU time of their own in `count` runs of `op`,
// in µs per run, and the total by package.
async function profileOf(op, count) {
  const session = new Session();
  session.connect();
  await session.post('Profiler.enable');
  await session.post('Profiler.setSamplingInterval', { interval: 100 });
  await session.post('Profiler.start');
  for (let i = 0; i < count; i++) await op();
  const { profile } = await session.post('Profiler.stop');
  session.disconnect();

  const nodes = new Map(profile.nodes.map((node) => [node.id, node.callFrame]));
  const functions = {};
  const packages = {};

  profile.samples.forEach((id, i) => {
    const { functionName, url, lineNumber } = nodes.get(id);
    const time = profile.timeDeltas[i] / count;
    const name = `${functionName || '(anonymous)'} ${shortPath(url)}:${lineNumber + 1}`;
    functions[name] = (functions[name] || 0) + time;
    const owner = packageOf(functionName, url);
    packages[owner] = (packages[owner] || 0) + time;
  });

  const top = (times, length) =>
    Object.entries(times)
      .sort((a, b) => b[1] - a[1])
      .slice(0, length);
  return { packages: top(packages, 12), functions: top(functions, 30) };
}

function shortPath(url) {
  return url.replace(/^.*\/node_modules\//, '').replace(/^.*\/lib\//, 'lib/');
}

function packageOf(functionName, url) {
  const inPackage = /\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(url);

  if (inPackage) {
    return inPackage[1];
  }

  if (url === '') {
    return /^\(.*\)$/.test(functionName) ? functionName : 'V8 and Node.js built-ins';
  }

  return url.startsWith('node:') ? 'node' : url.includes('/lib/') ? 'objection' : 'the benchmark';
}

function printProfile({ packages, functions }) {
  console.log(`\nThe CPU time of \`${INSERT_GRAPH}\`, head, µs per graph:\n`);
  console.log('| package | µs |\n| --- | ---: |');
  for (const [name, time] of packages) console.log(`| ${name} | ${time.toFixed(1)} |`);
  console.log('\n| function | µs of its own |\n| --- | ---: |');
  for (const [name, time] of functions) console.log(`| ${name} | ${time.toFixed(1)} |`);
}
