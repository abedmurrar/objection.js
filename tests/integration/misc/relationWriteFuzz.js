const fc = require('fast-check');
const expect = require('expect.js');
const { Model } = require('../../../');
const { KEY_LAYOUTS, tablesOf } = require('../../../testUtils/keyLayouts');
const { randomFilter, applyFilter, keepsRow } = require('../../../testUtils/randomFilters');

// Random rows and random filters for patch(), delete() and unrelate() of the
// rows of a relation, of one owner and of many, also with an order and a limit.
// They must change the rows that a find with the same clauses returns and no
// others. Which ones those are is computed here from the rows. With
// `returning('*')`, where the database has it, they must resolve to these rows.
//
// The same writes run on tables with an `id`, and on tables whose keys have two
// columns with other names than the properties.
//
// QUERY_FUZZ_RUNS sets the number of runs (30 by default), and QUERY_FUZZ_SEED
// the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.QUERY_FUZZ_SEED || 4242);
const RUNS = Number(process.env.QUERY_FUZZ_RUNS || 30);

const TABLES = ['people', 'pets', 'movies', 'casts'];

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
    returned: (row) => ({ ...row, name: 'patched' }),
    apply: (data, { to }, owners, rows) => ({
      ...data,
      [to]: data[to].map((row) =>
        rows.some((it) => it.id === row.id) ? { ...row, name: 'patched' } : row,
      ),
    }),
  },
  delete: {
    run: (query) => query.delete(),
    returned: (row) => row,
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

function defineModels(knex, layout, tables) {
  const refs = (table, key) => layout.refs(key, tables[table]);

  class Base extends Model {
    static idColumn = layout.refs('id');
    static columnNameMappers = layout.columnNameMappers;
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
  for (const [layoutName, layout] of Object.entries(KEY_LAYOUTS)) {
    defineTests(session, layoutName, layout);
  }
};

function defineTests(session, layoutName, layout) {
  describe(`random writes through relations with ${layoutName}`, function () {
    const knex = session.knex;
    const tables = tablesOf('rw', layout);
    const models = defineModels(knex, layout, tables);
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
        for (const key of ['personId', 'movieId']) {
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
          await knex(table).insert(data[name].map((row) => layout.toColumns(row)));
        }
      }
    }

    // Whether the database returns the rows of a write, and not their number.
    async function hasReturning(write) {
      const { people } = models;
      const row = layout.toColumns({ id: 1, n: 1, name: 'a' });

      await knex(tables.people).delete();
      await knex(tables.people).insert(row);
      return Array.isArray(await write.run(people.query()).returning('*'));
    }

    async function readTables() {
      const data = {};

      for (const [name, table] of Object.entries(tables)) {
        const rows = await knex(table);
        data[name] = rows.map((row) => layout.fromColumns(row));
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
        ids: rows.map((it) => layout.valueOf(it.id)),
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
          const canReturn = write.returned !== undefined && (await hasReturning(write));

          await fc.assert(
            fc.asyncProperty(
              dataArb,
              fc.record({
                form: fc.constantFrom('model', 'models', 'ids', 'query'),
                below: fc.integer({ min: 0, max: 4 }),
              }),
              randomFilter({ n, name, ...relation.filter }),
              rangeArb,
              fc.boolean(),
              async (data, ownerCase, filter, range, isReturning) => {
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
                expect(found.map((it) => layout.fromProps(it).id).sort()).to.eql(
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
                const returns = canReturn && isReturning;
                const result = await clauses(
                  returns ? write.run(query()).returning('*') : write.run(query()),
                  alias,
                );
                const written = await readTables();

                expect(written).to.eql(sortTables(wanted));

                if (returns) {
                  const ids = rows.map((it) => it.id);
                  const changed = data[relation.to].filter((it) => ids.includes(it.id));

                  expect(
                    sortBy(
                      [result ?? []].flat().map((it) => layout.fromProps(it)),
                      'id',
                    ),
                  ).to.eql(sortBy(changed.map(write.returned), 'id'));
                } else {
                  expect(result).to.equal(countChanges(data, wanted));
                }

                if (writeName === 'unrelate' && relationName === 'owner') {
                  // The models of the owners have their new keys.
                  for (const model of ownerModels) {
                    const { id, ownerId } = layout.fromProps(model);
                    const row = written.pets.find((it) => it.id === id);
                    expect(ownerId ?? null).to.equal(row.ownerId);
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
