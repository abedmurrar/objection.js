const expect = require('expect.js');
const { Model } = require('../../../');

// The key of a relation can share a column with the id of the row that has it, like
// the `tenantId` of a multi-tenant schema. Removing the relation must not touch that
// column, in the row or in the model.
module.exports = (session) => {
  const { knex } = session;

  class Studio extends Model {
    static tableName = 'keysInIdsStudios';
    static idColumn = ['tenantId', 'id'];
  }

  class Poster extends Model {
    static tableName = 'keysInIdsPosters';
    static idColumn = ['tenantId', 'id'];
  }

  class Tenant extends Model {
    static tableName = 'keysInIdsTenants';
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

  const TABLES = ['keysInIdsPosters', 'keysInIdsMovies', 'keysInIdsStudios', 'keysInIdsTenants'];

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

    it('should keep the id when all of the key is part of it', async () => {
      const movie = await Movie.query(knex).upsertGraph(
        { ...root, title: 'new', tenant: null },
        { unrelate: true, noDelete: true },
      );

      expect(movie.$id()).to.eql([7, 1]);
      expect((await movies())[0]).to.equal('7/1/1/new');
    });

    for (const options of [
      { relate: true, unrelate: true },
      { relate: true, noDelete: true },
    ]) {
      it(`should swap the rows of a has-one relation: ${JSON.stringify(options)}`, async () => {
        await Movie.query(knex).upsertGraph(
          [
            { ...root, poster: { tenantId: 7, id: 2 } },
            { tenantId: 7, id: 2, poster: { tenantId: 7, id: 1 } },
          ],
          options,
        );

        expect(await posters()).to.eql(['7/1/2', '7/2/1']);
      });
    }
  });
};
