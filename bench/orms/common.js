'use strict';

// The schema, data and connection that every contender uses. The tables use
// the property names as column names, so no ORM pays for name mapping.

const knexFactory = require('knex');

const DATABASE = process.env.BENCH_DB || 'bench_orms';

// The knex client: `mysql2`, or `pg` for postgres, which only the contenders
// that list it in `clients` run on.
const CLIENT = process.env.BENCH_CLIENT || 'mysql2';
const POSTGRES = CLIENT === 'pg';

if (CLIENT !== 'mysql2' && !POSTGRES) {
  throw new Error(`BENCH_CLIENT must be mysql2 or pg, not ${CLIENT}`);
}

const connection = {
  host: process.env.BENCH_HOST || '127.0.0.1',
  port: Number(process.env.BENCH_PORT || (POSTGRES ? 5432 : 3306)),
  user: process.env.BENCH_USER || (POSTGRES ? 'postgres' : 'root'),
  password: process.env.BENCH_PASSWORD || '',
  database: DATABASE,
};

const PERSONS = 1000;
const PETS_PER_PERSON = 2;
const TOYS_PER_PET = 2;

// The rows of a person with its pets and toys, for the nested insert scenario.
function nestedPerson(i) {
  return {
    firstName: `Nested ${i}`,
    lastName: 'Person',
    age: 30,
    pets: [0, 1].map((p) => ({
      name: `Pet ${p}`,
      species: 'dog',
      toys: [0, 1].map((t) => ({ name: `Toy ${t}`, price: 10 + t })),
    })),
  };
}

// An existing person with its pets and toys, all renamed, for the upsert graph
// scenarios: the ids are those of the seed data.
function changedPerson(id, n) {
  return {
    id,
    firstName: `Changed ${n}`,
    pets: [0, 1].map((p) => {
      const petId = (id - 1) * PETS_PER_PERSON + p + 1;
      return {
        id: petId,
        name: `Pet ${n}`,
        toys: [0, 1].map((t) => ({ id: (petId - 1) * TOYS_PER_PET + t + 1, name: `Toy ${n}` })),
      };
    }),
  };
}

function personRow(i) {
  return { firstName: `First ${i}`, lastName: `Last ${i % 50}`, age: 18 + (i % 60) };
}

// The age that `update by id` writes in its `n`th run. The persons are updated
// in turn, and 47 doesn't divide their number, so a person always gets another
// age than the one it has: MySQL writes nothing for an update to the same value.
function changedAge(n) {
  return 20 + (n % 47);
}

async function createDatabase() {
  const knex = knexFactory({
    client: CLIENT,
    connection: { ...connection, database: POSTGRES ? 'postgres' : undefined },
  });
  try {
    if (!POSTGRES) {
      await knex.raw('CREATE DATABASE IF NOT EXISTS ??', [DATABASE]);
    } else if (!(await knex('pg_database').where('datname', DATABASE).first())) {
      await knex.raw('CREATE DATABASE ??', [DATABASE]);
    }
  } finally {
    await knex.destroy();
  }
}

const TABLES = ['person', 'pet', 'toy'];

// Builds the template tables `seed_person`, `seed_pet` and `seed_toy` once.
async function createTemplates(knex) {
  const [{ count }] = await knex('information_schema.tables')
    .where({ table_schema: POSTGRES ? 'public' : DATABASE, table_name: 'seed_toy' })
    .count('* as count');

  if (Number(count) > 0) {
    return;
  }

  for (const table of [...TABLES].reverse()) {
    await knex.schema.dropTableIfExists(`seed_${table}`);
  }

  for (const table of TABLES) {
    await createTable(knex, table, `seed_${table}`);
  }

  const persons = [];
  const pets = [];
  const toys = [];

  for (let i = 1; i <= PERSONS; ++i) {
    persons.push({ id: i, ...personRow(i) });

    for (let p = 0; p < PETS_PER_PERSON; ++p) {
      const petId = (i - 1) * PETS_PER_PERSON + p + 1;
      pets.push({ id: petId, ownerId: i, name: `Pet ${petId}`, species: p ? 'cat' : 'dog' });

      for (let t = 0; t < TOYS_PER_PET; ++t) {
        const toyId = (petId - 1) * TOYS_PER_PET + t + 1;
        toys.push({ id: toyId, petId, name: `Toy ${toyId}`, price: (toyId % 20) + 1 });
      }
    }
  }

  await knex.batchInsert('seed_person', persons, 500);
  await knex.batchInsert('seed_pet', pets, 500);
  await knex.batchInsert('seed_toy', toys, 500);
}

// The columns of `table`, in a table named `name`.
const COLUMNS = {
  person: (t) => {
    t.increments('id').primary();
    t.string('firstName', 100);
    t.string('lastName', 100);
    t.integer('age');
    t.index('age');
  },
  pet: (t) => {
    t.increments('id').primary();
    t.integer('ownerId').unsigned().index();
    t.string('name', 100);
    t.string('species', 50);
  },
  toy: (t) => {
    t.increments('id').primary();
    t.integer('petId').unsigned().index();
    t.string('name', 100);
    t.integer('price');
  },
};

function createTable(knex, table, name) {
  return knex.schema.createTable(name, COLUMNS[table]);
}

// Recreates the tables from the templates, so every run starts from the same
// state, including the auto increment counters.
async function seed() {
  await createDatabase();
  const knex = knexFactory({ client: CLIENT, connection });

  try {
    await createTemplates(knex);

    for (const table of TABLES) {
      await knex.raw('DROP TABLE IF EXISTS ??', [table]);

      if (POSTGRES) {
        // `LIKE` would share the template's id sequence, so the table is
        // created with its own, which starts after the copied ids.
        await createTable(knex, table, table);
        await knex.raw('INSERT INTO ?? SELECT * FROM ??', [table, `seed_${table}`]);
        await knex.raw("SELECT setval(pg_get_serial_sequence(?, 'id'), (SELECT max(id) FROM ??))", [
          table,
          table,
        ]);
      } else {
        await knex.raw('CREATE TABLE ?? LIKE ??', [table, `seed_${table}`]);
        await knex.raw('INSERT INTO ?? SELECT * FROM ??', [table, `seed_${table}`]);
      }
    }
  } finally {
    await knex.destroy();
  }
}

// The scenarios, in display order. Every contender implements the ones it
// supports, under these names.
const SCENARIOS = [
  'find by id',
  'find 100 rows (where, order, limit)',
  'find 1000 rows',
  'insert 1 row',
  'batch insert 100 rows',
  'update by id',
  'delete by id (missing row)',
  'eager: 100 persons > pets > toys (separate queries)',
  'eager: 100 persons > pets > toys (one query)',
  'transaction: insert + update',
  'nested insert: person + 2 pets + 4 toys',
  'upsert graph: person + 2 pets + 4 toys',
  'upsert graph in a transaction: person + 2 pets + 4 toys',
];

// Ids that `find by id` and `update by id` cycle through.
function idCycler(max = PERSONS) {
  let i = 0;
  return () => (i++ % max) + 1;
}

function hundredRows(i) {
  const rows = new Array(100);
  for (let r = 0; r < 100; ++r) {
    rows[r] = personRow(i * 100 + r);
  }
  return rows;
}

module.exports = {
  CLIENT,
  connection,
  DATABASE,
  PERSONS,
  SCENARIOS,
  seed,
  personRow,
  changedAge,
  nestedPerson,
  changedPerson,
  hundredRows,
  idCycler,
};
