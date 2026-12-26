'use strict';

// The insert of a small graph on a real MySQL 8.4, a person with 2 pets with 2
// toys each, in a transaction: `insertGraph()` against knex alone, once with
// the same 3 inserts that objection sends and once with an insert per parent,
// 5 in all, and `insertGraph()` with a JSON value of 1.7 kB in each of the
// 7 rows. Then `upsertGraph()` of a stored graph with every row changed, and
// `withGraphFetched()` of one and of 100 of them. Prints the medians of the
// rounds, in µs per run, the statements, and the CPU time of objection's graph
// queries by package, function and step.
//
// MySQL doesn't wait for the disk at a commit here, as that wait is longer
// than the rest and changes from run to run.
//
// For the manual `benchmark` workflow (.github/workflows/benchmark.yml):
//
//   node bench/graph.js --base <checkout> --head <checkout> [--rounds 5]

const {
  compareCheckouts,
  printTimes,
  printStatements,
  timeOps,
  statementsOf,
  mysqlKnex,
  profileOf,
} = require('./checkouts');

const TABLES = ['bench_graph_toy', 'bench_graph_pet', 'bench_graph_person'];
const INSERT_GRAPH = 'objection: insertGraph()';
const UPSERT_GRAPH = 'objection: upsertGraph(), every row changed';
const UPSERT_GRAPHS = 'objection: upsertGraph() of 10 persons, every row changed';
const UPSERT_GRAPHS_BATCHED = 'objection: the same upsertGraph() with updateBatchSize: 500';
const PATCHES = 'objection: patch() of the same 7 rows, one at a time';
const PATCH_MANY = 'objection: patchMany() of the same 7 rows, per table';
const PATCHES_70 = 'objection: patch() of 70 rows, one at a time';
const PATCH_MANY_70 = 'objection: patchMany() of 70 rows, per table';
const FETCH_GRAPH = 'objection: withGraphFetched(), 1 person';
const FETCH_GRAPHS = 'objection: withGraphFetched(), 100 persons';

compareCheckouts({
  file: __filename,
  rounds: 5,
  worker,
  report(results, rounds) {
    console.log(`Medians of ${rounds} rounds, µs per run, on MySQL 8.4.\n`);
    printTimes(results);
    printStatements(results.head[0].statements);
    for (const [op, profile] of Object.entries(results.head[0].profiles)) {
      printProfile(op, profile);
    }
  },
});

async function worker(lib, isFirst) {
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
    t.json('meta');
  });
  await knex.schema.createTable(petTable, (t) => {
    t.increments('id');
    t.integer('ownerId').unsigned().index();
    t.string('name', 100);
    t.string('species', 50);
    t.json('meta');
  });
  await knex.schema.createTable(toyTable, (t) => {
    t.increments('id');
    t.integer('petId').unsigned().index();
    t.string('name', 100);
    t.integer('price');
    t.json('meta');
  });

  class Toy extends Model {
    static tableName = toyTable;
    static jsonAttributes = ['meta'];
  }

  class Pet extends Model {
    static tableName = petTable;
    static jsonAttributes = ['meta'];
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
    static jsonAttributes = ['meta'];
    static relationMappings = {
      pets: {
        relation: Model.HasManyRelation,
        modelClass: Pet,
        join: { from: `${personTable}.id`, to: `${petTable}.ownerId` },
      },
    };
  }

  Model.knex(knex);

  // The rows that `upsertGraph()` writes and `withGraphFetched()` reads.
  const stored = await Person.query().insertGraph(Array.from({ length: 100 }, graph));
  const storedIds = stored.map((person) => person.id);
  // The statistics of the new tables say that they are empty, and MySQL then
  // scans them for the relations of 100 persons, in some rounds and not in others.
  await knex.raw(`analyze table ${TABLES.join(', ')}`);
  let changes = 0;

  // The updates that an `upsertGraph()` of the rows sends, and the same ones in
  // a statement per table.
  const patchEach = (tables) =>
    Person.transaction(async (trx) => {
      for (const [modelClass, rows] of tables) {
        for (const { id, ...row } of rows) {
          await modelClass.query(trx).findById(id).patch(row);
        }
      }
    });
  const patchTables = (tables) =>
    Person.transaction(async (trx) => {
      for (const [modelClass, rows] of tables) {
        await modelClass.query(trx).patchMany(rows);
      }
    });
  const rowsOf = (persons) => {
    const pets = persons.flatMap((person) => person.pets);
    return [
      [Person, persons.map(({ pets, ...row }) => row)],
      [Pet, pets.map(({ toys, ...row }) => row)],
      [Toy, pets.flatMap((pet) => pet.toys)],
    ];
  };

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
    'objection: insertGraph() with JSON values': () =>
      Person.transaction((trx) => Person.query(trx).insertGraph(withMeta(graph()))),
    [UPSERT_GRAPH]: () =>
      Person.transaction((trx) => Person.query(trx).upsertGraph(changed(stored[0], ++changes))),
    [UPSERT_GRAPHS]: () => {
      const n = ++changes;
      return Person.transaction((trx) =>
        Person.query(trx).upsertGraph(stored.slice(0, 10).map((person) => changed(person, n))),
      );
    },
    [UPSERT_GRAPHS_BATCHED]: () => {
      const n = ++changes;
      return Person.transaction((trx) =>
        Person.query(trx).upsertGraph(
          stored.slice(0, 10).map((person) => changed(person, n)),
          // Not strict, so that a checkout from before the option ignores it.
          { updateBatchSize: 500, strict: false },
        ),
      );
    },
    [PATCHES]: () => patchEach(rowsOf([changed(stored[0], ++changes)])),
    [PATCH_MANY]: () => patchTables(rowsOf([changed(stored[0], ++changes)])),
    [PATCHES_70]: () => {
      const n = ++changes;
      return patchEach(rowsOf(stored.slice(0, 10).map((person) => changed(person, n))));
    },
    [PATCH_MANY_70]: () => {
      const n = ++changes;
      return patchTables(rowsOf(stored.slice(0, 10).map((person) => changed(person, n))));
    },
    [FETCH_GRAPH]: () => Person.query().findById(stored[0].id).withGraphFetched('pets.toys'),
    [FETCH_GRAPHS]: () => Person.query().findByIds(storedIds).withGraphFetched('pets.toys'),
  };

  const times = await timeOps(ops, { warmup: 300, count: 800 });
  const statements = await statementsOf(knex, ops);
  const profiles = {};

  if (isFirst) {
    for (const op of [INSERT_GRAPH, UPSERT_GRAPH, FETCH_GRAPH, FETCH_GRAPHS]) {
      profiles[op] = await profileOf(ops[op], 2000);
    }
  }

  await dropTables(knex);
  await knex.destroy();
  return { times, statements, profiles };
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

// The ids of the graph `person`, with another name in each row.
function changed(person, n) {
  return {
    id: person.id,
    firstName: `Changed ${n}`,
    pets: person.pets.map((pet) => ({
      id: pet.id,
      name: `Pet ${n}`,
      toys: pet.toys.map((toy) => ({ id: toy.id, name: `Toy ${n}` })),
    })),
  };
}

// Gives each row of the graph a JSON value of its own.
function withMeta(person) {
  const rows = [person, ...person.pets, ...person.pets.flatMap((pet) => pet.toys)];

  for (const row of rows) {
    row.meta = {
      tags: ['a', 'b', 'c'],
      items: Array.from({ length: 20 }, (_, i) => ({
        id: i,
        name: `Item ${i}`,
        size: { width: i, height: i * 2 },
        labels: ['new', 'sale'],
      })),
    };
  }

  return person;
}

async function dropTables(knex) {
  for (const table of TABLES) {
    await knex.schema.dropTableIfExists(table);
  }
}

function printProfile(op, { packages, functions, steps }) {
  console.log(`\nThe CPU time of ${op}, head, µs per run:\n`);
  console.log('| package | µs |\n| --- | ---: |');
  for (const [name, time] of packages) console.log(`| ${name} | ${time.toFixed(1)} |`);
  console.log('\n| function | µs of its own |\n| --- | ---: |');
  for (const [name, time] of functions) console.log(`| ${name} | ${time.toFixed(1)} |`);
  console.log("\n| objection's function | µs with what it calls |\n| --- | ---: |");
  for (const [name, time] of steps) console.log(`| ${name} | ${time.toFixed(1)} |`);
}
