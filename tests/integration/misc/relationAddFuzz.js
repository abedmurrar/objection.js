const fc = require('fast-check');
const expect = require('expect.js');
const { Model } = require('../../../');
const { KEY_LAYOUTS, tablesOf } = require('../../../testUtils/keyLayouts');

// Random rows, and relate() and insert() through each kind of relation, for one
// owner and for many. The tables must hold what the same writes give in
// JavaScript, and the query must resolve to the number of related rows, or to
// the inserted ones.
//
// The same writes run on tables with an `id`, and on tables whose keys have two
// columns with other names than the properties.
//
// QUERY_FUZZ_RUNS sets the number of runs (40 by default), and QUERY_FUZZ_SEED
// the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.QUERY_FUZZ_SEED || 2727);
const RUNS = Number(process.env.QUERY_FUZZ_RUNS || 40);

const n = fc.integer({ min: 0, max: 3 });
const role = fc.constantFrom('x', 'y');
const id = fc.integer({ min: 1, max: 5 });
// Some keys are of no row.
const key = fc.option(fc.integer({ min: 1, max: 6 }), { freq: 4 });

const rowsOf = (record) =>
  fc.uniqueArray(fc.record({ id, n, ...record }), { maxLength: 5, selector: (it) => it.id });

const dataArb = fc.record({
  // The code is a key that isn't the id.
  people: rowsOf({}).map((rows) => rows.map((row) => ({ ...row, code: row.id * 10 }))),
  pets: rowsOf({ ownerId: key, vetCode: key.map((it) => it && it * 10) }),
  movies: rowsOf({}),
  casts: fc.uniqueArray(fc.record({ personId: id, movieId: id, role }), {
    maxLength: 9,
    selector: (it) => `${it.personId},${it.movieId}`,
  }),
});

const hasMany = (foreignKey, ownerKey) => ({
  foreignKey,
  ownerKey,
  owners: 'people',
  to: 'pets',
  hasFilter: true,
  relate: (data, [owner], related, minN) => {
    const isRelated = (pet) => related.some((it) => it.id === pet.id) && pet.n >= minN;
    return {
      count: data.pets.filter(isRelated).length,
      data: {
        ...data,
        pets: data.pets.map((pet) =>
          isRelated(pet) ? { ...pet, [foreignKey]: owner[ownerKey] } : pet,
        ),
      },
    };
  },
  newRow: (row) => ({ ownerId: null, vetCode: null, ...row }),
  insert: (data, [owner], rows) => ({
    ...data,
    pets: [...data.pets, ...rows.map((row) => ({ ...row, [foreignKey]: owner[ownerKey] }))],
  }),
});

const belongsToOne = (foreignKey, relatedKey) => ({
  owners: 'pets',
  to: 'people',
  takesOne: true,
  takesManyOwners: true,
  relatedKey,
  relate: (data, owners, [related]) => ({
    count: owners.length,
    data: {
      ...data,
      pets: data.pets.map((pet) =>
        owners.some((it) => it.id === pet.id) ? { ...pet, [foreignKey]: related[relatedKey] } : pet,
      ),
    },
  }),
  newRow: (row) => ({ ...row, code: row.id * 10 }),
  insert(data, owners, rows) {
    return { ...this.relate(data, owners, rows).data, people: [...data.people, ...rows] };
  },
});

const RELATIONS = {
  pets: hasMany('ownerId', 'id'),
  patients: hasMany('vetCode', 'code'),
  owner: belongsToOne('ownerId', 'id'),
  vet: belongsToOne('vetCode', 'code'),
  movies: {
    owners: 'people',
    to: 'movies',
    hasRole: true,
    relate: (data, owners, related, minN, onConflict) => {
      const casts = [...data.casts];
      let count = 0;

      for (const owner of owners) {
        for (const { id: movieId, role: newRole } of related) {
          const cast = { personId: owner.id, movieId, role: newRole ?? null };
          const i = casts.findIndex((it) => it.personId === owner.id && it.movieId === movieId);

          if (i === -1) {
            casts.push(cast);
          } else if (onConflict === 'merge') {
            // Without a role, like with an id, `merge()` leaves the stored one.
            casts[i] = { ...cast, role: newRole ?? casts[i].role };
          } else if (onConflict === 'none') {
            return null;
          }

          // Also the ones that `ignore()` leaves as they are.
          count += 1;
        }
      }

      return { count, data: { ...data, casts } };
    },
    newRow: (row) => row,
    insert(data, owners, rows) {
      const withCasts = this.relate(data, owners, rows, 0, 'merge').data;
      return {
        ...withCasts,
        movies: [...data.movies, ...rows.map(({ role: _, ...movie }) => movie)],
      };
    },
  },
};

const sortBy = (rows, ...columns) =>
  [...rows].sort((a, b) => {
    const column = columns.find((it) => a[it] !== b[it]);
    return column === undefined ? 0 : a[column] - b[column];
  });

const sortTables = ({ people, pets, movies, casts }) => ({
  people: sortBy(people, 'id'),
  pets: sortBy(pets, 'id'),
  movies: sortBy(movies, 'id'),
  casts: sortBy(casts, 'personId', 'movieId'),
});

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
      patients: {
        relation: Model.HasManyRelation,
        modelClass: Pet,
        join: { from: refs('people', 'code'), to: refs('pets', 'vetCode') },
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
      vet: {
        relation: Model.BelongsToOneRelation,
        modelClass: Person,
        join: { from: refs('pets', 'vetCode'), to: refs('people', 'code') },
      },
    });
  }

  class Movie extends Base {
    static tableName = tables.movies;
  }

  return {
    people: Person.bindKnex(knex),
    pets: Pet.bindKnex(knex),
    movies: Movie.bindKnex(knex),
  };
}

module.exports = (session) => {
  for (const [layoutName, layout] of Object.entries(KEY_LAYOUTS)) {
    defineTests(session, layoutName, layout);
  }
};

function defineTests(session, layoutName, layout) {
  describe(`random relates and inserts through relations with ${layoutName}`, function () {
    const knex = session.knex;
    const tableNames = tablesOf('ra', layout);
    const models = defineModels(knex, layout, tableNames);
    const castKey = [...layout.columnsOf('personId'), ...layout.columnsOf('movieId')];
    this.timeout(120000);

    const drop = async () => {
      for (const table of Object.values(tableNames)) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async () => {
      await drop();

      const otherKeys = { people: ['code'], pets: ['ownerId', 'vetCode'], movies: [] };

      for (const [table, keys] of Object.entries(otherKeys)) {
        await knex.schema.createTable(tableNames[table], (builder) => {
          for (const column of layout.columnsOf('id')) {
            builder.integer(column).notNullable();
          }

          builder.primary(layout.columnsOf('id'));
          builder.integer('n').notNullable();

          for (const column of keys.flatMap((key) => layout.columnsOf(key))) {
            builder.integer(column);
          }
        });
      }

      await knex.schema.createTable(tableNames.casts, (builder) => {
        for (const column of castKey) {
          builder.integer(column).notNullable();
        }

        builder.string('role', 4);
        builder.primary(castKey);
      });
    });

    after(drop);

    async function writeTables(data) {
      for (const [name, table] of Object.entries(tableNames)) {
        await knex(table).delete();

        if (data[name].length > 0) {
          await knex(table).insert(data[name].map((row) => layout.toColumns(row)));
        }
      }
    }

    async function readTables() {
      const data = {};

      for (const [name, table] of Object.entries(tableNames)) {
        data[name] = (await knex(table)).map((row) => layout.fromColumns(row));
      }

      return sortTables(data);
    }

    const takesManyOwners = (relation) =>
      relation.takesManyOwners || (relation === RELATIONS.movies && session.isPostgres());

    // The query of the relation, and the owners it is for: the first ones with
    // an `n` of at least `minN`, one of them if the relation takes only one. A
    // query can only be of one owner for a many-to-many relation, as it's the
    // value of a column of the join rows.
    async function queryOf(relationName, data, { form, minN, count }) {
      const relation = RELATIONS[relationName];
      const Owner = models[relation.owners];
      const takesOne =
        form === 'model' || !takesManyOwners(relation) || (form === 'query' && relation.hasRole);
      const limit = takesOne ? 1 : count;
      const owners = sortBy(data[relation.owners], 'id')
        .filter((it) => it.n >= minN)
        .slice(0, limit);
      const ids = owners.map((it) => layout.valueOf(it.id));

      if (owners.length === 0) {
        return { owners };
      }

      if (form === 'model') {
        const model = await Owner.query().findById(ids[0]);
        return { owners, model, query: model.$relatedQuery(relationName) };
      }

      const forOwners = {
        models: () => Owner.query().findByIds(ids).orderBy(layout.columnsOf('id')),
        ids: () => (ids.length === 1 ? ids[0] : ids),
        query: () =>
          Owner.query().where('n', '>=', minN).orderBy(layout.columnsOf('id')).limit(limit),
      };
      const value = form === 'models' ? await forOwners.models() : forOwners[form]();
      return { owners, query: Owner.relatedQuery(relationName).for(value) };
    }

    const ownerCase = fc.record({
      form: fc.constantFrom('model', 'models', 'ids', 'query'),
      minN: fc.integer({ min: 0, max: 2 }),
      count: fc.integer({ min: 1, max: 3 }),
    });

    for (const [relationName, relation] of Object.entries(RELATIONS)) {
      const relateCase = fc.record({
        related: fc.uniqueArray(fc.record({ id: fc.integer({ min: 1, max: 6 }), role }), {
          minLength: 1,
          maxLength: relation.takesOne ? 1 : 3,
          selector: (it) => it.id,
        }),
        form: fc.constantFrom('id', 'object', 'model'),
        single: fc.boolean(),
        minN: relation.hasFilter ? fc.integer({ min: 0, max: 2 }) : fc.constant(0),
        onConflict: relation.hasRole
          ? fc.constantFrom('none', 'ignore', 'merge')
          : fc.constant('none'),
      });

      const relate = async (data, owner, { related, form, single, minN, onConflict }) => {
        await writeTables(data);
        const { owners, model, query } = await queryOf(relationName, data, owner);

        if (owners.length === 0) {
          return null;
        }

        const relatedKey = relation.relatedKey ?? 'id';
        const rows = related.map((it) => ({
          id: it.id,
          ...(relation.to === 'people' ? { code: it.id * 10 } : null),
          ...(relation.hasRole && form !== 'id' ? { role: it.role } : null),
        }));
        const args = rows.map((row) =>
          form === 'id'
            ? layout.valueOf(row[relatedKey])
            : form === 'model'
              ? models[relation.to].fromJson(layout.toProps(row), { skipValidation: true })
              : layout.toProps(row),
        );
        const wanted = relation.relate(data, owners, rows, minN, onConflict);

        if (minN > 0) {
          query.where('n', '>=', minN);
        }

        query.relate(single && args.length === 1 ? args[0] : args);

        if (onConflict !== 'none') {
          query.onConflict(castKey)[onConflict]();
        }

        const outcome = await query.then(
          (count) => ({ count }),
          (error) => ({ error }),
        );
        return { wanted, outcome, model, tables: await readTables(), before: sortTables(data) };
      };

      it(`relate() of ${relationName}`, async () => {
        await fc.assert(
          fc.asyncProperty(dataArb, ownerCase, relateCase, async (data, owner, it) => {
            const result = await relate(data, owner, it);

            if (result === null) {
              return;
            }

            const { wanted, outcome, model, tables, before } = result;

            if (wanted === null) {
              // A row of the join table exists already.
              expect(outcome.error).to.be.an(Error);
              expect(tables).to.eql(before);
              return;
            }

            expect(outcome).to.eql({ count: wanted.count });
            expect(tables).to.eql(sortTables(wanted.data));

            if (model && relation.takesOne) {
              const pet = layout.fromProps(model);
              expect(pet).to.eql(tables.pets.find((it) => it.id === pet.id));
            }
          }),
          { seed: SEED, numRuns: RUNS },
        );
      });

      const insertCase = fc.record({
        rows: fc.uniqueArray(fc.record({ id: fc.integer({ min: 11, max: 15 }), n, role }), {
          minLength: 1,
          maxLength: relation.takesOne ? 1 : 3,
          selector: (it) => it.id,
        }),
        single: fc.boolean(),
        method: fc.constantFrom('insert', 'insertAndFetch', 'insertGraph'),
      });

      it(`insert() of ${relationName}`, async () => {
        await fc.assert(
          fc.asyncProperty(dataArb, ownerCase, insertCase, async (data, owner, it) => {
            await writeTables(data);
            const { owners, model, query } = await queryOf(relationName, data, owner);

            if (owners.length === 0) {
              return;
            }

            const rows = it.rows.map(({ role: newRole, ...row }) =>
              relation.newRow(relation.hasRole ? { ...row, role: newRole } : row),
            );
            const isSingle = it.single && rows.length === 1;
            const input = rows.map((row) => layout.toProps(row));
            const inserted = await query[it.method](isSingle ? input[0] : input);
            const tables = await readTables();
            const wanted = relation.insert(data, owners, rows);

            expect(tables).to.eql(sortTables(wanted));
            expect(Array.isArray(inserted)).to.equal(!isSingle);
            // Without the owner's key at hand, the foreign key isn't returned.
            const hasKey =
              it.method === 'insertAndFetch' ||
              owner.form.startsWith('model') ||
              (owner.form === 'ids' && relation.ownerKey === 'id');
            const { foreignKey } = hasKey ? {} : relation;
            expect([inserted].flat().map((row) => layout.fromProps(row))).to.eql(
              rows.map((row) => {
                const stored = tables[relation.to].find((it) => it.id === row.id);
                const { [foreignKey]: _, ...returned } = stored;
                return { ...returned, ...(relation.hasRole ? { role: row.role } : null) };
              }),
            );

            if (model && relation.takesOne) {
              const pet = layout.fromProps(model);
              expect(pet).to.eql(tables.pets.find((it) => it.id === pet.id));
            }
          }),
          { seed: SEED, numRuns: RUNS },
        );
      });
    }
  });
}
