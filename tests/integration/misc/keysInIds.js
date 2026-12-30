const expect = require('expect.js');
const {
  Model,
  NotNullViolationError,
  UniqueViolationError,
  ValidationError,
} = require('../../../');

// The key of a relation can share a column with the id of the row that has it, like
// the `tenantId` of a multi-tenant schema. Removing the relation must not touch that
// column, in the row or in the model.
module.exports = (session) => {
  const { knex } = session;

  class Studio extends Model {
    static tableName = 'keysInIdsStudios';
    static idColumn = ['tenantId', 'id'];

    static relationMappings = () => ({
      movies: {
        relation: Model.HasManyRelation,
        modelClass: Movie,
        join: {
          from: ['keysInIdsStudios.tenantId', 'keysInIdsStudios.id'],
          to: ['keysInIdsMovies.tenantId', 'keysInIdsMovies.studioId'],
        },
      },
    });
  }

  class Poster extends Model {
    static tableName = 'keysInIdsPosters';
    static idColumn = ['tenantId', 'id'];
  }

  class Tenant extends Model {
    static tableName = 'keysInIdsTenants';

    static relationMappings = () => ({
      roles: {
        relation: Model.HasManyRelation,
        modelClass: Role,
        join: { from: 'keysInIdsTenants.id', to: 'keysInIdsRoles.tenantId' },
      },
    });
  }

  // All of its keys are part of its id, like the ones of a join table.
  class Role extends Model {
    static tableName = 'keysInIdsRoles';
    static idColumn = ['tenantId', 'id'];

    static relationMappings = () => ({
      tenant: {
        relation: Model.BelongsToOneRelation,
        modelClass: Tenant,
        join: { from: 'keysInIdsRoles.tenantId', to: 'keysInIdsTenants.id' },
      },
    });
  }

  class Movie extends Model {
    static tableName = 'keysInIdsMovies';
    static idColumn = ['tenantId', 'id'];

    static relationMappings = () => ({
      studio: {
        relation: Model.BelongsToOneRelation,
        modelClass: Studio,
        join: {
          from: ['keysInIdsMovies.tenantId', 'keysInIdsMovies.studioId'],
          to: ['keysInIdsStudios.tenantId', 'keysInIdsStudios.id'],
        },
      },
      tenant: {
        relation: Model.BelongsToOneRelation,
        modelClass: Tenant,
        join: { from: 'keysInIdsMovies.tenantId', to: 'keysInIdsTenants.id' },
      },
      poster: {
        relation: Model.HasOneRelation,
        modelClass: Poster,
        join: {
          from: ['keysInIdsMovies.tenantId', 'keysInIdsMovies.id'],
          to: ['keysInIdsPosters.tenantId', 'keysInIdsPosters.movieId'],
        },
      },
    });
  }

  const TABLES = [
    'keysInIdsRoles',
    'keysInIdsPosters',
    'keysInIdsMovies',
    'keysInIdsStudios',
    'keysInIdsTenants',
  ];

  async function dropTables() {
    for (const table of TABLES) {
      await knex.schema.dropTableIfExists(table);
    }
  }

  function createTable(name, addColumns) {
    return knex.schema.createTable(name, (table) => {
      table.integer('tenantId').notNullable();
      table.integer('id').notNullable();
      table.primary(['tenantId', 'id']);
      addColumns(table);
    });
  }

  describe('relations by a key that shares a column with the id', () => {
    before(async () => {
      await dropTables();
      await knex.schema.createTable('keysInIdsTenants', (table) => {
        table.integer('id').primary();
      });
      await createTable('keysInIdsStudios', (table) => table.string('name'));
      await createTable('keysInIdsRoles', (table) => table.string('name'));
      await createTable('keysInIdsMovies', (table) => {
        table.integer('studioId');
        table.string('title');
      });
      await createTable('keysInIdsPosters', (table) => {
        table.integer('movieId');
        table.unique(['tenantId', 'movieId']);
      });
    });

    after(dropTables);

    beforeEach(async () => {
      for (const table of TABLES) {
        await knex(table).delete();
      }

      await knex('keysInIdsTenants').insert({ id: 7 });
      await knex('keysInIdsStudios').insert([
        { tenantId: 7, id: 1 },
        { tenantId: 8, id: 1 },
      ]);
      await knex('keysInIdsMovies').insert([
        { tenantId: 7, id: 1, studioId: 1, title: 'first' },
        { tenantId: 7, id: 2, studioId: 1, title: 'second' },
        { tenantId: 8, id: 1, studioId: 1, title: 'other' },
      ]);
      await knex('keysInIdsPosters').insert([
        { tenantId: 7, id: 1, movieId: 1 },
        { tenantId: 7, id: 2, movieId: 2 },
      ]);
    });

    const rowsOf = async (table, columns) =>
      (await knex(table).orderBy(['tenantId', 'id'])).map((row) =>
        columns.map((column) => row[column]).join('/'),
      );
    const movies = () => rowsOf('keysInIdsMovies', ['tenantId', 'id', 'studioId', 'title']);
    const posters = () => rowsOf('keysInIdsPosters', ['tenantId', 'id', 'movieId']);
    const root = { tenantId: 7, id: 1 };

    it('should keep the id of a model whose related row is deleted', async () => {
      const movie = await Movie.query(knex).findById([7, 1]);
      await movie.$relatedQuery('studio', knex).delete();

      expect(movie).to.eql({ tenantId: 7, id: 1, studioId: null, title: 'first' });
      expect(await rowsOf('keysInIdsStudios', ['tenantId', 'id'])).to.eql(['8/1']);

      // The delete doesn't write the key of the movie: a foreign key does.
      await movie.$query(knex).patch({ title: 'new', studioId: null });
      expect(await movies()).to.eql(['7/1//new', '7/2/1/second', '8/1/1/other']);
    });

    for (const [label, studio, options] of [
      ['null and unrelate', null, { unrelate: true }],
      ['null', null, {}],
      ['#unrelate', { tenantId: 7, id: 1, '#unrelate': true }, {}],
      ['#delete', { tenantId: 7, id: 1, '#delete': true }, {}],
    ]) {
      it(`should keep the id in the result of upsertGraph(): ${label}`, async () => {
        const graph = { ...root, title: 'new', studio };
        const movie = await Movie.query(knex).upsertGraph(graph, options);

        expect(movie.$id()).to.eql([7, 1]);
        expect(movie.studioId).to.equal(null);
        expect(await movies()).to.eql(['7/1//new', '7/2/1/second', '8/1/1/other']);

        await movie.$query(knex).patch({ title: 'newer' });
        expect((await movies())[0]).to.equal('7/1//newer');
      });
    }

    // `unrelate()` throws the same error. The graph wrote the title, and returned the
    // movie without its tenant.
    for (const [label, run] of [
      [
        'a belongs-to-one relation',
        () =>
          Movie.query(knex).upsertGraph(
            { ...root, title: 'new', tenant: null },
            { unrelate: true, noDelete: true },
          ),
      ],
      [
        'a has-many relation',
        () => Tenant.query(knex).upsertGraph({ id: 7, roles: [] }, { unrelate: true }),
      ],
    ]) {
      it(`should reject unrelating by a key that is all part of the id: ${label}`, async () => {
        await knex('keysInIdsRoles').insert({ tenantId: 7, id: 1, name: 'first' });
        let error = null;

        try {
          await run();
        } catch (err) {
          error = err;
        }

        expect(error).to.be.an(Error);
        expect(error.message).to.match(/can't unrelate: the key (Movie|Role)\.tenantId is part of/);
        expect((await movies())[0]).to.equal('7/1/1/first');
        expect(await rowsOf('keysInIdsRoles', ['tenantId', 'id'])).to.eql(['7/1']);
      });
    }

    // The models got the new key first, and their rows were looked for by the id
    // with it: the row of another tenant with the same number was written.
    describe('relating the row of a model to one that changes its id', () => {
      const roles = () => rowsOf('keysInIdsRoles', ['tenantId', 'id', 'name']);

      beforeEach(async () => {
        await knex('keysInIdsTenants').insert({ id: 8 });
        await knex('keysInIdsRoles').insert([
          { tenantId: 7, id: 1, name: 'first' },
          { tenantId: 7, id: 2, name: 'second' },
          { tenantId: 9, id: 2, name: 'other' },
        ]);
      });

      it('should write the row of the model with relate()', async () => {
        const movie = await Movie.query(knex).findById([7, 2]);
        const numRelated = await movie.$relatedQuery('studio', knex).relate([8, 1]);

        expect(numRelated).to.equal(1);
        expect(movie.$id()).to.eql([8, 2]);
        expect(await movies()).to.eql(['7/1/1/first', '8/1/1/other', '8/2/1/second']);
      });

      it('should not write the row that has the new id', async () => {
        await knex('keysInIdsMovies').where({ tenantId: 8 }).update({ studioId: null });
        const movie = await Movie.query(knex).findById([7, 1]);
        let error = null;

        try {
          await movie.$relatedQuery('studio', knex).relate([8, 1]);
        } catch (err) {
          error = err;
        }

        expect(error).to.be.a(UniqueViolationError);
        expect(await movies()).to.eql(['7/1/1/first', '7/2/1/second', '8/1//other']);
      });

      it('should write the row of the model with insert()', async () => {
        const movie = await Movie.query(knex).findById([7, 2]);
        await movie.$relatedQuery('studio', knex).insert({ tenantId: 8, id: 9 });

        expect(await movies()).to.eql(['7/1/1/first', '8/1/1/other', '8/2/9/second']);
      });

      it('should relate a row by a key that is all part of its id', async () => {
        const role = await Role.query(knex).findById([7, 2]);
        expect(await role.$relatedQuery('tenant', knex).relate(8)).to.equal(1);
        expect(await roles()).to.eql(['7/1/first', '8/2/second', '9/2/other']);

        // The model has the new id.
        await role.$query(knex).patch({ name: 'new' });
        expect(await roles()).to.eql(['7/1/first', '8/2/new', '9/2/other']);
      });

      // The graph wrote `studioId` alone, so the movie got studio 1 of its own
      // tenant, or looked for the row that has the new id.
      const GRAPHS = {
        'a belongs-to-one relation': () =>
          Movie.query(knex).upsertGraph(
            { tenantId: 7, id: 2, title: 'new', studio: { tenantId: 8, id: 1 } },
            { relate: true, unrelate: true },
          ),
        'a has-one relation': () =>
          Movie.query(knex).upsertGraph(
            { tenantId: 8, id: 1, title: 'new', poster: { tenantId: 7, id: 2 } },
            { relate: true, unrelate: true },
          ),
        'a key that is all part of the id': () =>
          Tenant.query(knex).upsertGraph(
            { id: 8, roles: [{ tenantId: 7, id: 2, name: 'new' }] },
            { relate: true },
          ),
        'a new related row': () =>
          Movie.query(knex).upsertGraph(
            { tenantId: 7, id: 2, title: 'new', studio: { tenantId: 8, id: 9 } },
            { insertMissing: true, unrelate: true },
          ),
        'a #ref': () =>
          Movie.query(knex).upsertGraph(
            [
              { tenantId: 8, id: 1, title: 'new', studio: { '#id': 's', tenantId: 8, id: 1 } },
              { tenantId: 7, id: 2, title: 'new', studio: { '#ref': 's' } },
            ],
            { relate: true, unrelate: true, allowRefs: true },
          ),
        // The new row was inserted for the tenant of the studio.
        'a new row in insertGraph()': () =>
          Movie.query(knex).insertGraph(
            { tenantId: 7, id: 3, studio: { tenantId: 8, id: 1 } },
            { relate: true },
          ),
        'a new row with a #dbRef': () =>
          Movie.query(knex).insertGraph({ tenantId: 7, id: 3, studio: { '#dbRef': [8, 1] } }),
        'a new row with a #ref': () =>
          Movie.query(knex).insertGraph(
            [
              { tenantId: 8, id: 3, studio: { '#id': 's', tenantId: 8, id: 9 } },
              { tenantId: 7, id: 3, studio: { '#ref': 's' } },
            ],
            { allowRefs: true },
          ),
        'a new row and a new related row': () =>
          Movie.query(knex).insertGraph({ tenantId: 7, id: 3, studio: { tenantId: 8, id: 9 } }),
        'a new row in upsertGraph()': () =>
          Movie.query(knex).upsertGraph(
            { tenantId: 7, id: 3, studio: { tenantId: 8, id: 1 } },
            { relate: true, insertMissing: true },
          ),
        // The movie gets the tenant of the studio above it, whatever its own says.
        'a new row below a row of another tenant': () =>
          Studio.query(knex).insertGraph({
            tenantId: 7,
            id: 9,
            movies: [{ tenantId: 8, id: 3, studio: { tenantId: 8, id: 9 } }],
          }),
      };

      for (const [label, run] of Object.entries(GRAPHS)) {
        it(`should reject it in a graph, before any write: ${label}`, async () => {
          const before = [await movies(), await posters(), await roles()];
          let error = null;

          try {
            await run();
          } catch (err) {
            error = err;
          }

          expect(error).to.be.a(ValidationError);
          expect(error.type).to.equal('InvalidGraph');
          expect(error.message).to.contain('"tenantId" is part of the id of a ');
          expect([await movies(), await posters(), await roles()]).to.eql(before);
        });
      }

      it('should relate in upsertGraph() by an equal value of another type', async () => {
        await Movie.query(knex).upsertGraph(
          { tenantId: 7, id: 2, studio: { tenantId: '7', id: '1' } },
          { relate: true, unrelate: true },
        );
        expect((await movies())[1]).to.equal('7/2/1/second');
      });

      it('should insert a movie of the tenant of its studio', async () => {
        await Movie.query(knex).upsertGraph(
          { id: 3, title: 'third', studio: { tenantId: 8, id: 1 } },
          { relate: true, insertMissing: true },
        );
        expect(await movies()).to.contain('8/3/1/third');
      });

      it('should do the same as with the id of the owner', async () => {
        await Role.relatedQuery('tenant', knex)
          .for([[7, 2]])
          .relate(8);
        expect(await roles()).to.eql(['7/1/first', '8/2/second', '9/2/other']);
      });

      // Documented in doc/recipes/composite-keys.md.
      it('should move a related row that has the key to the tenant of the owner', async () => {
        await knex('keysInIdsPosters').insert({ tenantId: 8, id: 5, movieId: 9 });
        await knex('keysInIdsMovies').insert({ tenantId: 7, id: 3, title: 'third' });

        const numRelated = await Movie.relatedQuery('poster', knex)
          .for([[7, 3]])
          .relate([8, 5]);

        expect(numRelated).to.equal(1);
        expect(await posters()).to.eql(['7/1/1', '7/2/2', '7/5/3']);
      });
    });

    // The key of the owner was written as a subquery, so the models had no tenant after
    // the insert: insertAndFetch() returned them as they were given, and
    // insertGraphAndFetch() threw after it had inserted the rows.
    describe('a new row whose owner is found by a query', () => {
      const moviesOf = (id) => Studio.relatedQuery('movies', knex).for(Studio.query().findById(id));

      it('should have its id after an insert', async () => {
        const movie = await moviesOf([7, 1]).insert({ id: 3, title: 'third' });
        expect(movie.$id()).to.eql([7, 3]);

        await movie.$query(knex).patch({ title: 'new' });
        expect(await movies()).to.eql(['7/1/1/first', '7/2/1/second', '7/3/1/new', '8/1/1/other']);
      });

      it('should be fetched', async () => {
        expect(await moviesOf([7, 1]).insertAndFetch({ id: 3 })).to.eql({
          tenantId: 7,
          id: 3,
          studioId: 1,
          title: null,
        });
        expect(await moviesOf([8, 1]).insertAndFetch([{ id: 3 }, { id: 4, title: 'b' }])).to.eql([
          { tenantId: 8, id: 3, studioId: 1, title: null },
          { tenantId: 8, id: 4, studioId: 1, title: 'b' },
        ]);
      });

      it('should have related rows in a graph', async () => {
        const graph = { id: 3, title: 'third', poster: { id: 3 } };

        expect(await moviesOf([7, 1]).insertGraphAndFetch(graph)).to.eql({
          tenantId: 7,
          id: 3,
          studioId: 1,
          title: 'third',
          poster: { tenantId: 7, id: 3, movieId: 3 },
        });
        expect(await posters()).to.eql(['7/1/1', '7/2/2', '7/3/3']);
      });

      it('should not get a related row of another tenant in a graph', async () => {
        const before = await movies();

        try {
          await moviesOf([7, 1]).insertGraph({ id: 3, studio: { tenantId: 8, id: 9 } });
          throw new Error('should not get here');
        } catch (err) {
          expect(err).to.be.a(ValidationError);
          expect(err.message).to.contain('would change from 7 to 8');
        }

        expect(await movies()).to.eql(before);
      });

      it('should be inserted again by the same query', async () => {
        const query = moviesOf([7, 1]).insertAndFetch({ id: 3 });
        const first = await query;
        await first.$query(knex).delete();

        expect(await query).to.eql(first);
      });

      it('should not be inserted without an owner', async () => {
        const before = await movies();

        for (const method of ['insert', 'insertAndFetch', 'insertGraph']) {
          let error = null;
          await moviesOf([9, 9])
            [method]({ id: 3 })
            .catch((err) => {
              error = err;
            });
          expect(error).to.be.a(NotNullViolationError);
        }

        expect(await movies()).to.eql(before);
      });
    });

    it('should swap the rows of a has-one relation with a unique key', async () => {
      await Movie.query(knex).upsertGraph(
        [
          { ...root, poster: { tenantId: 7, id: 2 } },
          { tenantId: 7, id: 2, poster: { tenantId: 7, id: 1 } },
        ],
        { relate: true, unrelate: true },
      );

      expect(await posters()).to.eql(['7/1/2', '7/2/1']);
    });
  });
};
