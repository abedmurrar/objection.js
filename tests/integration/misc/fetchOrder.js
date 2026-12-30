const expect = require('expect.js');
const { Model } = require('../../../');

// `insertGraphAndFetch()` and `upsertGraphAndFetch()` of an array returned the models in
// the order in which the database found them, `insertAndFetch()` in the given one.
module.exports = (session) => {
  const { knex } = session;

  class Studio extends Model {
    static tableName = 'fetchOrderStudios';
    static relationMappings = () => ({
      movies: {
        relation: Model.HasManyRelation,
        modelClass: Movie,
        join: { from: 'fetchOrderStudios.id', to: 'fetchOrderMovies.studioId' },
      },
    });
  }

  class Movie extends Model {
    static tableName = 'fetchOrderMovies';
  }

  async function dropTables() {
    await knex.schema.dropTableIfExists('fetchOrderMovies');
    await knex.schema.dropTableIfExists('fetchOrderStudios');
  }

  describe('the order of fetched models', () => {
    before(async () => {
      await dropTables();
      await knex.schema.createTable('fetchOrderStudios', (table) => {
        table.string('id', 36).primary();
        table.string('name');
      });
      await knex.schema.createTable('fetchOrderMovies', (table) => {
        table.uuid('id').primary();
        table.string('name');
        table.string('studioId', 36);
      });
    });

    after(dropTables);

    beforeEach(async () => {
      await knex('fetchOrderMovies').delete();
      await knex('fetchOrderStudios').delete();
    });

    const names = (models) => models.map((it) => it.name);
    const studio = (id) => ({ id, name: `studio ${id}`, movies: [] });
    const uuid = (digit) => `${digit}A1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d`;
    const movie = (digit) => ({ id: uuid(digit), name: `movie ${digit}` });

    for (const method of ['insertGraphAndFetch', 'upsertGraphAndFetch']) {
      const options = method === 'upsertGraphAndFetch' ? { insertMissing: true } : undefined;

      it(`${method}() should keep the given order`, async () => {
        const studios = await Studio.query(knex)[method](['c', 'a', 'd', 'b'].map(studio), options);

        expect(names(studios)).to.eql(['studio c', 'studio a', 'studio d', 'studio b']);
        expect(studios[0].movies).to.eql([]);
      });

      it(`${method}() should keep it for UUIDs in upper case`, async () => {
        const movies = await Movie.query(knex)[method]([3, 1, 2].map(movie), options);
        expect(names(movies)).to.eql(['movie 3', 'movie 1', 'movie 2']);
      });
    }

    it('insertGraphAndFetch() through a relation should keep the given order', async () => {
      const owner = await Studio.query(knex).insert({ id: 'a' });
      const movies = await owner
        .$relatedQuery('movies', knex)
        .insertGraphAndFetch([3, 1, 2].map(movie));

      expect(names(movies)).to.eql(['movie 3', 'movie 1', 'movie 2']);
    });

    it('insertGraphAndFetch() should return the models of a class that hides the ids', async () => {
      class HiddenStudio extends Studio {
        $afterFind() {
          delete this.id;
        }
      }

      const studios = await HiddenStudio.query(knex).insertGraphAndFetch(['c', 'a'].map(studio));

      expect(names(studios).sort()).to.eql(['studio a', 'studio c']);
    });

    it('upsertGraphAndFetch() should keep the order of the graph for existing rows', async () => {
      await Studio.query(knex).insert(['a', 'b', 'c'].map((id) => ({ id, name: id })));

      const studios = await Studio.query(knex).upsertGraphAndFetch(['b', 'c', 'a'].map(studio));

      expect(names(studios)).to.eql(['studio b', 'studio c', 'studio a']);
    });

    it('insertAndFetch() should keep the given order', async () => {
      const movies = await Movie.query(knex).insertAndFetch([3, 1, 2].map(movie));
      expect(names(movies)).to.eql(['movie 3', 'movie 1', 'movie 2']);
    });
  });
};
