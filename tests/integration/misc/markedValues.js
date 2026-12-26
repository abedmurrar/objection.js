const expect = require('expect.js');
const { Model } = require('../../../');

// A JSON column can hold an object with the property that marks objection's
// models. With mysql2 and pg, it can get there as text too, which is stored as
// a JSON string and parsed when it's read. `toJSON()` threw for each result
// with such a row.
module.exports = (session) => {
  describe('JSON columns with the marker of a model', () => {
    const { knex } = session;
    const marked = { $isObjectionModel: true };

    class Movie extends Model {
      static tableName = 'marked_movies';
      static jsonAttributes = ['meta'];

      static get relationMappings() {
        return {
          sequel: {
            relation: Model.BelongsToOneRelation,
            modelClass: Movie,
            join: { from: 'marked_movies.sequelId', to: 'marked_movies.id' },
          },
        };
      }
    }

    before(async () => {
      await knex.schema.dropTableIfExists('marked_movies');
      await knex.schema.createTable('marked_movies', (table) => {
        table.integer('id').primary();
        table.integer('sequelId');
        table.json('meta');
      });
    });

    beforeEach(() => Movie.query(knex).delete());

    after(() => knex.schema.dropTableIfExists('marked_movies'));

    it('should write, find and send them like other values', async () => {
      await Movie.query(knex).insert({ id: 1, meta: marked });
      await Movie.query(knex).insert({ id: 2, meta: [marked] });
      await Movie.query(knex).insert({ id: 3, meta: JSON.stringify(marked) });

      const movies = await Movie.query(knex).orderBy('id');
      const sent = JSON.parse(JSON.stringify(movies));

      expect(sent[0]).to.eql({ id: 1, sequelId: null, meta: marked });
      expect(sent[1]).to.eql({ id: 2, sequelId: null, meta: [marked] });
      // An object or its text, by whether the driver parses JSON columns.
      expect(typeof sent[2].meta === 'string' ? JSON.parse(sent[2].meta) : sent[2].meta).to.eql(
        marked,
      );
    });

    // `withGraphJoined()` calls the `$afterFind()` hooks of all the models of
    // the graph at once, so it looks for models in the values.
    for (const method of ['withGraphJoined', 'withGraphFetched']) {
      it(`should find them with ${method}()`, async () => {
        const hidden = { ...marked, $objectionModelClass: {}, $afterFind: 'x' };

        await Movie.query(knex).insert({ id: 1, sequelId: 2, meta: [hidden, marked] });
        await Movie.query(knex).insert({ id: 2, meta: { ...hidden, nested: [marked] } });

        const movie = await Movie.query(knex)[method]('sequel').findById(1);

        expect(movie.toJSON()).to.eql({
          id: 1,
          sequelId: 2,
          meta: [hidden, marked],
          sequel: { id: 2, sequelId: null, meta: { ...hidden, nested: [marked] } },
        });
      });
    }
  });
};
