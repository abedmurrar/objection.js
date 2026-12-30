const expect = require('expect.js');
const { Model, NotNullViolationError } = require('../../../');

// Both keys of a join table can have the same column, like a `tenantId`. A row of
// tenant 7 related to one of tenant 8 would need both values in it. The value of the
// related row won, and the join row had the owner with the same number in tenant 8.
module.exports = (session) => {
  const { knex } = session;

  class Person extends Model {
    static tableName = 'sharedKeysPeople';
    static idColumn = ['tenantId', 'id'];
  }

  class CastRow extends Model {
    static tableName = 'sharedKeysCast';
    static idColumn = ['tenantId', 'movieId', 'personId'];
  }

  class Movie extends Model {
    static tableName = 'sharedKeysMovies';
    static idColumn = ['tenantId', 'id'];

    static relationMappings = () => ({
      castRows: {
        relation: Model.HasManyRelation,
        modelClass: CastRow,
        join: {
          from: ['sharedKeysMovies.tenantId', 'sharedKeysMovies.id'],
          to: ['sharedKeysCast.tenantId', 'sharedKeysCast.movieId'],
        },
      },
      actors: {
        relation: Model.ManyToManyRelation,
        modelClass: Person,
        join: {
          from: ['sharedKeysMovies.tenantId', 'sharedKeysMovies.id'],
          through: {
            from: ['sharedKeysCast.tenantId', 'sharedKeysCast.movieId'],
            to: ['sharedKeysCast.tenantId', 'sharedKeysCast.personId'],
          },
          to: ['sharedKeysPeople.tenantId', 'sharedKeysPeople.id'],
        },
      },
      star: {
        relation: Model.HasOneThroughRelation,
        modelClass: Person,
        join: {
          from: ['sharedKeysMovies.tenantId', 'sharedKeysMovies.id'],
          through: {
            from: ['sharedKeysCast.tenantId', 'sharedKeysCast.movieId'],
            to: ['sharedKeysCast.tenantId', 'sharedKeysCast.personId'],
          },
          to: ['sharedKeysPeople.tenantId', 'sharedKeysPeople.id'],
        },
      },
    });
  }

  const TABLES = ['sharedKeysCast', 'sharedKeysMovies', 'sharedKeysPeople'];

  async function dropTables() {
    for (const table of TABLES) {
      await knex.schema.dropTableIfExists(table);
    }
  }

  describe('a join table whose two keys share a column', () => {
    before(async () => {
      await dropTables();
      for (const name of ['sharedKeysMovies', 'sharedKeysPeople']) {
        await knex.schema.createTable(name, (table) => {
          table.integer('tenantId').notNullable();
          table.integer('id').notNullable();
          table.string('name');
          table.primary(['tenantId', 'id']);
        });
      }
      await knex.schema.createTable('sharedKeysCast', (table) => {
        table.integer('tenantId').notNullable();
        table.integer('movieId').notNullable();
        table.integer('personId').notNullable();
        table.primary(['tenantId', 'movieId', 'personId']);
      });
    });

    after(dropTables);

    beforeEach(async () => {
      for (const table of TABLES) {
        await knex(table).delete();
      }
      await knex('sharedKeysMovies').insert([
        { tenantId: 7, id: 1 },
        { tenantId: 8, id: 1 },
      ]);
      await knex('sharedKeysPeople').insert([
        { tenantId: 7, id: 5 },
        { tenantId: 7, id: 6 },
        { tenantId: 8, id: 5 },
      ]);
    });

    const errorOf = (query) =>
      query.then(
        () => null,
        (err) => err,
      );
    const castRows = async () =>
      (await knex('sharedKeysCast').orderBy(['tenantId', 'movieId', 'personId'])).map(
        (row) => `${row.tenantId}/${row.movieId}/${row.personId}`,
      );
    const countOf = async (table) => (await knex(table)).length;
    const movie = () => Movie.query(knex).findById([7, 1]);
    const actors = (...people) => ({ tenantId: 7, id: 1, actors: people });

    const CASES = {
      'relate()': () =>
        Movie.relatedQuery('actors', knex)
          .for([[7, 1]])
          .relate([8, 5]),
      'relate() of a model': async () =>
        (await movie()).$relatedQuery('actors', knex).relate([8, 5]),
      'relate() of a has-one-through relation': async () =>
        (await movie()).$relatedQuery('star', knex).relate([8, 5]),
      'insert()': () =>
        Movie.relatedQuery('actors', knex)
          .for([[7, 1]])
          .insert({ tenantId: 8, id: 9 }),
      'insert() of a model': async () =>
        (await movie()).$relatedQuery('actors', knex).insert({ tenantId: 8, id: 9 }),
      'upsertGraph() that relates': () =>
        Movie.query(knex).upsertGraph(actors({ tenantId: 8, id: 5 }), { relate: true }),
      'upsertGraph() with #dbRef': () =>
        Movie.query(knex).upsertGraph(actors({ '#dbRef': [8, 5] })),
      'upsertGraph() that inserts': () =>
        Movie.query(knex).upsertGraph(actors({ tenantId: 8, id: 9 }), { insertMissing: true }),
      'insertGraph()': () =>
        Movie.query(knex).insertGraph(
          { tenantId: 7, id: 2, actors: [{ tenantId: 8, id: 5 }] },
          { relate: true },
        ),
      'insertGraph() with #ref': () =>
        Movie.query(knex).insertGraph(
          [
            { tenantId: 8, id: 2, actors: [{ '#id': 'p', tenantId: 8, id: 9 }] },
            { tenantId: 7, id: 2, actors: [{ '#ref': 'p' }] },
          ],
          { allowRefs: true },
        ),
    };

    for (const [label, run] of Object.entries(CASES)) {
      it(`should reject rows of two tenants, before any write: ${label}`, async () => {
        let error = null;

        try {
          await run();
        } catch (err) {
          error = err;
        }

        expect(error).to.be.an(Error);
        expect(error.message).to.contain(
          'both keys of the join table have the column "sharedKeysCast.tenantId", which would need the values 7 and 8',
        );
        expect(await castRows()).to.eql([]);
        expect(await countOf('sharedKeysPeople')).to.equal(3);
        expect(await countOf('sharedKeysMovies')).to.equal(2);
      });
    }

    it('should relate and insert rows of one tenant', async () => {
      await Movie.relatedQuery('actors', knex)
        .for([[7, 1]])
        .relate([7, 5]);
      await (await movie()).$relatedQuery('actors', knex).insert({ tenantId: 7, id: 9 });
      expect(await castRows()).to.eql(['7/1/5', '7/1/9']);

      await Movie.query(knex).upsertGraph(
        actors({ tenantId: '7', id: 5 }, { tenantId: 7, id: 6 }, { tenantId: 7, id: 10 }),
        { relate: true, unrelate: true, insertMissing: true },
      );
      expect(await castRows()).to.eql(['7/1/5', '7/1/6', '7/1/10']);
      expect(await castRows()).to.not.contain('8/1/5');
    });

    const OWNER_QUERIES = {
      'findById()': () => Movie.query(knex).findById([7, 1]),
      'an alias': () => Movie.query(knex).alias('m').findById([7, 1]),
      'a limit': () => Movie.query(knex).orderBy('tenantId').limit(1),
    };

    for (const [label, ownerQuery] of Object.entries(OWNER_QUERIES)) {
      it(`should relate and insert for the owner that a query finds: ${label}`, async () => {
        await Movie.relatedQuery('actors', knex).for(ownerQuery()).relate([7, 5]);
        await Movie.relatedQuery('star', knex).for(ownerQuery()).relate([7, 6]);
        await Movie.relatedQuery('actors', knex).for(ownerQuery()).insert({ tenantId: 7, id: 9 });
        await Movie.relatedQuery('castRows', knex).for(ownerQuery()).insert({ personId: 10 });
        expect(await castRows()).to.eql(['7/1/5', '7/1/6', '7/1/9', '7/1/10']);
      });

      // The database compares the tenants, and finds no movie of tenant 8.
      it(`should not relate a row of another tenant to the owner that a query finds: ${label}`, async () => {
        const relate = Movie.relatedQuery('actors', knex).for(ownerQuery()).relate([8, 5]);
        expect(await errorOf(relate)).to.be.a(NotNullViolationError);

        const insert = Movie.relatedQuery('actors', knex)
          .for(ownerQuery())
          .insert({ tenantId: 8, id: 9 });
        expect(await errorOf(insert)).to.be.a(NotNullViolationError);

        expect(await castRows()).to.eql([]);
      });
    }
  });
};
