const fc = require('fast-check');
const expect = require('expect.js');
const { Model, snakeCaseMappers } = require('../../../');
const { randomFilter, applyFilter, keepsRow } = require('../../../testUtils/randomFilters');

// Random rows and random filters for patch(), delete() and unrelate() of the
// rows of a relation, of one owner and of many, also with an order and a limit.
// They must change the rows that a find with the same clauses returns and no
// others. Which ones those are is computed here from the rows.
//
// The same writes run on tables with an `id`, and on tables whose keys have two
// columns with other names than the properties.
//
// QUERY_FUZZ_RUNS sets the number of runs (30 by default), and QUERY_FUZZ_SEED
// the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.QUERY_FUZZ_SEED || 4242);
const RUNS = Number(process.env.QUERY_FUZZ_RUNS || 30);

const TABLES = ['people', 'pets', 'movies', 'casts'];

const tablesOf = (prefix) => ({
  people: `${prefix}People`,
  pets: `${prefix}Pets`,
  movies: `${prefix}Movies`,
  casts: `${prefix}Casts`,
});

const KEY_PAIRS = {
  id: ['key_a', 'key_b'],
  ownerId: ['owner_a', 'owner_b'],
  personId: ['person_a', 'person_b'],
  movieId: ['movie_a', 'movie_b'],
};

// How the rows of a test are stored. `columnsOf` returns the columns of a key,
// and `valuesOf` and `keyOf` convert between a key and their values.
const LAYOUTS = {
  'an id': {
    tables: tablesOf('rw'),
    columnsOf: (key) => [key],
    valuesOf: (key) => [key],
    keyOf: ([value]) => value,
    // The id of a query and the key of a model.
    idOf: (key) => key,
    modelKeys: { id: ['id'], ownerId: ['ownerId'] },
    mappers: null,
  },
  // The pairs have the order of the keys, and `0` in many of them. A pet without
  // an owner can have one half of a key, which is of no row.
  'mapped composite keys': {
    tables: tablesOf('rc'),
    columnsOf: (key) => KEY_PAIRS[key],
    valuesOf: (key, row) =>
      key === null
        ? [null, row.n % 2 === 0 ? null : 0]
        : [Math.floor((key - 1) / 2), (key - 1) % 2],
    keyOf: ([a, b]) => ((a ?? null) === null || (b ?? null) === null ? null : a * 2 + b + 1),
    idOf: (key) => [Math.floor((key - 1) / 2), (key - 1) % 2],
    modelKeys: { id: ['keyA', 'keyB'], ownerId: ['ownerA', 'ownerB'] },
    mappers: snakeCaseMappers(),
  },
};

function toStored(layout, row) {
  return Object.fromEntries(
    Object.entries(row).flatMap(([name, value]) =>
      name in KEY_PAIRS
        ? layout.columnsOf(name).map((column, i) => [column, layout.valuesOf(value, row)[i]])
        : [[name, value]],
    ),
  );
}

// `keys` are the keys that the rows of the table have.
function fromStored(layout, stored, keys) {
  const row = { ...stored };

  for (const key of keys) {
    const columns = layout.columnsOf(key);
    const value = layout.keyOf(columns.map((column) => stored[column]));

    for (const column of columns) {
      delete row[column];
    }

    row[key] = value;
  }

  return row;
}

const TABLE_KEYS = {
  people: ['id'],
  pets: ['id', 'ownerId'],
  movies: ['id'],
  casts: ['personId', 'movieId'],
};

const n = fc.integer({ min: 0, max: 3 });
const name = fc.constantFrom('a', 'b', 'c');
const role = fc.constantFrom('x', 'y');
const id = fc.integer({ min: 1, max: 5 });
// Some keys are of no row.
const key = fc.option(fc.integer({ min: 1, max: 6 }), { freq: 4 });

const rowsOf = (record) =>
  fc.uniqueArray(fc.record({ id, n, name, ...record }), { maxLength: 5, selector: (it) => it.id });

const dataArb = fc.record({
  people: rowsOf({}),
  pets: rowsOf({ ownerId: key }),
  movies: rowsOf({}),
  casts: fc.uniqueArray(fc.record({ personId: id, movieId: id, role }), {
    maxLength: 9,
    selector: (it) => `${it.personId},${it.movieId}`,
  }),
});

// `find` returns what a find returns for the owners, sorted by `order`: the
// related rows, with the columns of the join table for a many-to-many relation.
const RELATIONS = {
  pets: {
    owners: 'people',
    to: 'pets',
    order: [['pets', 'id']],
    find: (data, owners) =>
      sortBy(
        data.pets.filter((pet) => owners.some((it) => it.id === pet.ownerId)),
        'id',
      ),
    unrelate: (data, owners, rows) => ({
      ...data,
      pets: data.pets.map((pet) =>
        rows.some((it) => it.id === pet.id) ? { ...pet, ownerId: null } : pet,
      ),
    }),
  },
  owner: {
    owners: 'pets',
    to: 'people',
    order: [['people', 'id']],
    // The related table has the name of the relation in an unrelate.
    unrelateAlias: 'owner',
    find: (data, owners) =>
      sortBy(
        data.people.filter((person) => owners.some((it) => it.ownerId === person.id)),
        'id',
      ),
    // Without a filter, it clears the keys of all the owners, also a key that is
    // of no row, and counts them all.
    unrelate: (data, owners, rows, isFiltered) => ({
      ...data,
      pets: data.pets.map((pet) =>
        owners.includes(pet) && (!isFiltered || rows.some((it) => it.id === pet.ownerId))
          ? { ...pet, ownerId: null }
          : pet,
      ),
    }),
  },
  movies: {
    owners: 'people',
    to: 'movies',
    order: [
      ['movies', 'id'],
      ['casts', 'personId'],
    ],
    filter: { role },
    find: (data, owners) =>
      sortBy(
        data.casts
          .filter((cast) => owners.some((it) => it.id === cast.personId))
          .flatMap((cast) =>
            data.movies
              .filter((movie) => movie.id === cast.movieId)
              .map((movie) => ({ ...movie, ...cast })),
          ),
        'id',
        'personId',
      ),
    unrelate: (data, owners, rows) => ({
      ...data,
      casts: data.casts.filter(
        (cast) => !rows.some((it) => it.personId === cast.personId && it.movieId === cast.movieId),
      ),
    }),
  },
};

const WRITES = {
  patch: {
    run: (query) => query.patch({ name: 'patched' }),
    apply: (data, { to }, owners, rows) => ({
      ...data,
      [to]: data[to].map((row) =>
        rows.some((it) => it.id === row.id) ? { ...row, name: 'patched' } : row,
      ),
    }),
  },
  delete: {
    run: (query) => query.delete(),
    apply: (data, { to }, owners, rows) => ({
      ...data,
      [to]: data[to].filter((row) => !rows.some((it) => it.id === row.id)),
    }),
  },
  unrelate: {
    run: (query) => query.unrelate(),
    apply: (data, relation, owners, rows, isFiltered) =>
      relation.unrelate(data, owners, rows, isFiltered),
  },
};

const rangeArb = fc.option(
  fc.record({ limit: fc.integer({ min: 0, max: 3 }), offset: fc.integer({ min: 0, max: 2 }) }),
);

function sortBy(rows, ...columns) {
  return [...rows].sort((a, b) => {
    const column = columns.find((it) => a[it] !== b[it]);
    return column === undefined ? 0 : a[column] - b[column];
  });
}

// The number of rows that differ, by their place: only a delete has fewer.
function countChanges(before, after) {
  return TABLES.reduce(
    (sum, table) => sum + before[table].filter((row) => !after[table].includes(row)).length,
    0,
  );
}

function defineModels(knex, { tables, columnsOf, mappers }) {
  const oneOrAll = (columns) => (columns.length === 1 ? columns[0] : columns);
  const refs = (table, key) =>
    oneOrAll(columnsOf(key).map((column) => `${tables[table]}.${column}`));

  class Base extends Model {
    static idColumn = oneOrAll(columnsOf('id'));
    static columnNameMappers = mappers;
  }

  class Person extends Base {
    static tableName = tables.people;
    static relationMappings = () => ({
      pets: {
        relation: Model.HasManyRelation,
        modelClass: Pet,
        join: { from: refs('people', 'id'), to: refs('pets', 'ownerId') },
      },
      movies: {
        relation: Model.ManyToManyRelation,
        modelClass: Movie,
        join: {
          from: refs('people', 'id'),
          through: {
            from: refs('casts', 'personId'),
            to: refs('casts', 'movieId'),
            extra: ['role'],
          },
          to: refs('movies', 'id'),
        },
      },
    });
  }

  class Pet extends Base {
    static tableName = tables.pets;
    static relationMappings = () => ({
      owner: {
        relation: Model.BelongsToOneRelation,
        modelClass: Person,
        join: { from: refs('pets', 'ownerId'), to: refs('people', 'id') },
      },
    });
  }

  class Movie extends Base {
    static tableName = tables.movies;
  }

  return { people: Person.bindKnex(knex), pets: Pet.bindKnex(knex) };
}

module.exports = (session) => {
  for (const [layoutName, layout] of Object.entries(LAYOUTS)) {
    defineTests(session, layoutName, layout);
  }
};

function defineTests(session, layoutName, layout) {
  describe(`random writes through relations with ${layoutName}`, function () {
    const knex = session.knex;
    const { tables } = layout;
    const models = defineModels(knex, layout);
    const keyOfModel = (model, key) =>
      layout.keyOf(layout.modelKeys[key].map((prop) => model[prop] ?? null));
    this.timeout(120000);

    before(async () => {
      for (const table of Object.values(tables)) {
        await knex.schema.dropTableIfExists(table);
      }

      for (const table of ['people', 'pets', 'movies']) {
        await knex.schema.createTable(tables[table], (builder) => {
          for (const column of layout.columnsOf('id')) {
            builder.integer(column).notNullable();
          }

          builder.primary(layout.columnsOf('id'));
          builder.integer('n').notNullable();
          builder.string('name', 10).notNullable();

          if (table === 'pets') {
            for (const column of layout.columnsOf('ownerId')) {
              builder.integer(column);
            }
          }
        });
      }

      await knex.schema.createTable(tables.casts, (builder) => {
        for (const key of TABLE_KEYS.casts) {
          for (const column of layout.columnsOf(key)) {
            builder.integer(column).notNullable();
          }
        }

        builder.string('role', 4).notNullable();
      });
    });

    after(async () => {
      for (const table of Object.values(tables)) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    async function writeTables(data) {
      for (const [name, table] of Object.entries(tables)) {
        await knex(table).delete();

        if (data[name].length > 0) {
          await knex(table).insert(data[name].map((row) => toStored(layout, row)));
        }
      }
    }

    async function readTables() {
      const data = {};

      for (const [name, table] of Object.entries(tables)) {
        const rows = await knex(table);
        data[name] = rows.map((row) => fromStored(layout, row, TABLE_KEYS[name]));
      }

      return sortTables(data);
    }

    const sortTables = ({ people, pets, movies, casts }) => ({
      people: sortBy(people, 'id'),
      pets: sortBy(pets, 'id'),
      movies: sortBy(movies, 'id'),
      casts: sortBy(casts, 'personId', 'movieId'),
    });

    // The relation query of the owners whose `n` is less than `below`, or of
    // the first of them, and the owners it is for.
    async function queryOf(relationName, data, { form, below }) {
      const { owners } = RELATIONS[relationName];
      const Owner = models[owners];
      const rows = sortBy(data[owners], 'id').filter((it) => it.n < below);
      const ownerQuery = () => Owner.query().where(`${Owner.tableName}.n`, '<', below);

      if (form === 'model') {
        const model = await ownerQuery().orderBy(layout.columnsOf('id')).first();
        return {
          owners: rows.slice(0, 1),
          ownerModels: model ? [model] : [],
          query: model ? () => model.$relatedQuery(relationName) : null,
        };
      }

      const ownerModels = form === 'models' ? await ownerQuery() : [];
      const owner = {
        ids: rows.map((it) => layout.idOf(it.id)),
        models: ownerModels,
        query: ownerQuery(),
      };
      return {
        owners: rows,
        ownerModels,
        query: () => Owner.relatedQuery(relationName).for(owner[form]),
      };
    }

    for (const [relationName, relation] of Object.entries(RELATIONS)) {
      for (const [writeName, write] of Object.entries(WRITES)) {
        it(`${writeName}() should change the rows of the relation ${relationName} that a find returns`, async () => {
          await fc.assert(
            fc.asyncProperty(
              dataArb,
              fc.record({
                form: fc.constantFrom('model', 'models', 'ids', 'query'),
                below: fc.integer({ min: 0, max: 4 }),
              }),
              randomFilter({ n, name, ...relation.filter }),
              rangeArb,
              async (data, ownerCase, filter, range) => {
                await writeTables(data);
                const { owners, ownerModels, query } = await queryOf(relationName, data, ownerCase);

                if (query === null) {
                  return;
                }

                const clauses = (builder, alias) => {
                  const table = tables[relation.to];
                  const nameOf = (column) =>
                    column === 'role' ? `${tables.casts}.role` : `${alias ?? table}.${column}`;

                  applyFilter(builder, filter, nameOf);

                  if (range !== null) {
                    for (const [orderTable, key] of relation.order) {
                      for (const column of layout.columnsOf(key)) {
                        builder.orderBy(`${alias ?? tables[orderTable]}.${column}`);
                      }
                    }

                    builder.limit(range.limit).offset(range.offset);
                  }

                  return builder;
                };

                let rows = relation.find(data, owners).filter((row) => keepsRow(filter, row));

                if (range !== null) {
                  rows = rows.slice(range.offset, range.offset + range.limit);
                }

                // One model or none for a belongs-to-one relation of one owner.
                const found = [(await clauses(query())) ?? []].flat();
                expect(found.map((it) => keyOfModel(it, 'id')).sort()).to.eql(
                  rows.map((it) => it.id).sort(),
                );

                const wanted = write.apply(
                  data,
                  relation,
                  owners,
                  rows,
                  filter.length > 0 || range !== null,
                );
                const alias = writeName === 'unrelate' ? relation.unrelateAlias : undefined;
                const count = await clauses(write.run(query()), alias);
                const written = await readTables();

                expect(written).to.eql(sortTables(wanted));
                expect(count).to.equal(countChanges(data, wanted));

                if (writeName === 'unrelate' && relationName === 'owner') {
                  // The models of the owners have their new keys.
                  for (const model of ownerModels) {
                    const row = written.pets.find((it) => it.id === keyOfModel(model, 'id'));
                    expect(keyOfModel(model, 'ownerId')).to.equal(row.ownerId);
                  }
                }
              },
            ),
            { numRuns: RUNS, seed: SEED },
          );
        });
      }
    }
  });
}
