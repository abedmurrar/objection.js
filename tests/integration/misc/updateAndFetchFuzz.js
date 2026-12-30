const fc = require('fast-check');
const expect = require('expect.js');
const { Model, raw } = require('../../../');
const { KEY_LAYOUTS, tablesOf } = require('../../../testUtils/keyLayouts');
const { randomFilter, applyFilter, keepsRow } = require('../../../testUtils/randomFilters');
const { recordOfSome } = require('../../../testUtils/randomRecords');

// Random patches of one row with patchAndFetch(), updateAndFetch() and the `ById`
// methods, of a model class, an instance and a relation. They must resolve to the
// row as it is in the table afterwards, with the extras of a many-to-many
// relation, or to `undefined` if the filters don't match it. A patch can change
// the id of the row, its owner, and the columns that the filters read.
//
// QUERY_FUZZ_RUNS sets the number of runs (60 by default), and QUERY_FUZZ_SEED
// the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.QUERY_FUZZ_SEED || 4242);
const RUNS = Number(process.env.QUERY_FUZZ_RUNS || 60);

const n = fc.integer({ min: 0, max: 3 });
const name = fc.constantFrom('a', 'b', 'c');
const role = fc.constantFrom('x', 'y');
const id = fc.integer({ min: 1, max: 4 });
// PostgreSQL reads the row in the update itself without them.
const rarely = fc.constantFrom(false, false, false, true);

const rowsOf = (record) =>
  fc.uniqueArray(fc.record({ id, n, name, ...record }), {
    minLength: 2,
    maxLength: 4,
    selector: (it) => it.id,
  });

const dataArb = fc.record({
  people: rowsOf({}),
  pets: rowsOf({ ownerId: fc.option(id, { freq: 4 }) }),
  movies: rowsOf({}),
  casts: fc.uniqueArray(fc.record({ personId: id, movieId: id, role }), {
    minLength: 6,
    maxLength: 12,
    selector: (it) => `${it.personId},${it.movieId}`,
  }),
});

// `find` returns the rows of the relation of an owner.
const RELATIONS = {
  pets: {
    owners: 'people',
    to: 'pets',
    find: (data, owner) => data.pets.filter((it) => it.ownerId === owner.id),
  },
  owner: {
    owners: 'pets',
    to: 'people',
    find: (data, owner) => data.people.filter((it) => it.id === owner.ownerId),
  },
  movies: {
    owners: 'people',
    to: 'movies',
    find: (data, owner) =>
      data.casts
        .filter((it) => it.personId === owner.id)
        .flatMap(({ movieId, role }) =>
          data.movies.filter((it) => it.id === movieId).map((it) => ({ ...it, role })),
        ),
  },
};

const FORMS = {
  'a class': ['people', 'pets'],
  'an instance': ['people', 'pets'],
  'a relation': Object.keys(RELATIONS),
};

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
  describe(`random updates that fetch the row with ${layoutName}`, function () {
    const knex = session.knex;
    const tables = tablesOf('uf', layout);
    const models = defineModels(knex, layout, tables);
    this.timeout(120000);

    const dropTables = async () => {
      for (const table of Object.values(tables)) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async () => {
      await dropTables();

      const addKey = (builder, key) =>
        layout.columnsOf(key).map((column) => builder.integer(column));

      for (const table of ['people', 'pets', 'movies']) {
        await knex.schema.createTable(tables[table], (builder) => {
          addKey(builder, 'id').forEach((column) => column.notNullable());
          builder.primary(layout.columnsOf('id'));
          builder.integer('n').notNullable();
          builder.string('name', 10).notNullable();

          if (table === 'pets') {
            addKey(builder, 'ownerId');
          }
        });
      }

      await knex.schema.createTable(tables.casts, (builder) => {
        addKey(builder, 'personId');
        addKey(builder, 'movieId');
        builder.string('role', 4).notNullable();
      });
    });

    after(dropTables);

    async function writeTables(data) {
      for (const [name, table] of Object.entries(tables)) {
        await knex(table).delete();

        if (data[name].length > 0) {
          await knex(table).insert(data[name].map((row) => layout.toColumns(row)));
        }
      }
    }

    const readTable = async (name) => {
      const rows = await knex(tables[name]);
      return rows.map((row) => layout.fromColumns(row));
    };

    const sorted = (rows) => [...rows].sort((a, b) => a.id - b.id);

    const patchArb = (table) => {
      const values = {
        n: fc.oneof(n, fc.constant('n + 1')),
        name,
        // Of no other row.
        id: fc.integer({ min: 6, max: 9 }),
        ...(table === 'pets' ? { ownerId: fc.option(id, { freq: 4 }) } : {}),
        ...(table === 'movies' ? { role } : {}),
      };

      return recordOfSome(values);
    };

    for (const [form, names] of Object.entries(FORMS)) {
      for (const target of names) {
        const table = form === 'a relation' ? RELATIONS[target].to : target;

        it(`should resolve to the updated row: ${target} of ${form}`, async () => {
          let updatedCount = 0;

          await fc.assert(
            fc.asyncProperty(
              dataArb,
              fc.nat(),
              fc.nat(),
              patchArb(table),
              fc.oneof(fc.constant([]), randomFilter({ n, name })),
              fc.constantFrom('patch', 'update'),
              rarely,
              rarely,
              rarely,
              async (
                data,
                ownerIndex,
                rowIndex,
                patch,
                filter,
                method,
                selects,
                hasHook,
                isAnyRow,
              ) => {
                await writeTables(data);

                let row = data[table][rowIndex % data[table].length];
                let query;
                let instance;
                let found = [row];

                if (form === 'a relation') {
                  const relation = RELATIONS[target];
                  const all = data[relation.owners];
                  const having = all.filter((it) => relation.find(data, it).length > 0);
                  // Mostly an owner that has rows, and one of them: another row
                  // isn't updated.
                  const owners = isAnyRow || having.length === 0 ? all : having;
                  const owner = owners[ownerIndex % owners.length];
                  const related = relation.find(data, owner);

                  if (!isAnyRow && related.length > 0) {
                    const { id } = related[rowIndex % related.length];
                    row = data[table].find((it) => it.id === id);
                  }

                  query = models[relation.owners]
                    .relatedQuery(target)
                    .for([layout.valueOf(owner.id)]);
                  found = related.filter((it) => it.id === row.id);
                } else if (form === 'an instance') {
                  instance = await models[table].query().findById(layout.valueOf(row.id));
                  query = instance.$query();
                } else {
                  query = models[table].query();
                }

                found = found.filter((it) => keepsRow(filter, it));
                applyFilter(query, filter, (column) => `${tables[table]}.${column}`);

                if (hasHook) {
                  // PostgreSQL then reads the row with a find query too.
                  query.context({ runBefore: () => {} });
                }

                const props = layout.toProps(patch);
                const isRaw = patch.n === 'n + 1';

                if (isRaw) {
                  props.n = raw('?? + 1', `${tables[table]}.n`);
                }

                // The columns of the join table are gone once the id has changed.
                const isMoved = table === 'movies' && 'id' in patch;
                const onlyN = selects && !isMoved;

                if (onlyN) {
                  query.select(`${tables[table]}.n`);
                }

                const result = await (instance
                  ? query[`${method}AndFetch`](props)
                  : query[`${method}AndFetchById`](layout.valueOf(row.id), props));

                const newValues =
                  isRaw && found.length > 0 ? { ...patch, n: found[0].n + 1 } : patch;
                const { role: _, ...rowValues } = newValues;

                expect(sorted(await readTable(table))).to.eql(
                  sorted(
                    data[table].map((it) =>
                      it === row && found.length > 0 ? { ...row, ...rowValues } : it,
                    ),
                  ),
                );

                if (found.length === 0) {
                  expect(result).to.equal(undefined);
                  return;
                }

                ++updatedCount;
                const wanted = { ...found[0], ...newValues };

                if (isMoved && !('role' in patch)) {
                  delete wanted.role;
                }

                expect(layout.fromProps(result)).to.eql(
                  onlyN ? { ...newValues, n: wanted.n } : wanted,
                );

                if (instance) {
                  expect(layout.fromProps(instance)).to.eql(wanted);
                }
              },
            ),
            { numRuns: RUNS, seed: SEED },
          );

          expect(updatedCount).to.be.greaterThan(0);
        });
      }
    }
  });
}
