const expect = require('expect.js');
const { Model, fn, raw } = require('../../../');

// knex wrote the `group by` and `having` of a query after its unions, where
// they grouped the last query of the union instead of the first.
module.exports = (session) => {
  describe('group by and having of a query with unions', () => {
    const knex = session.knex;

    class Review extends Model {
      static tableName = 'ug_review';
    }

    before(async () => {
      await knex.schema.dropTableIfExists('ug_review');
      await knex.schema.createTable('ug_review', (table) => {
        table.integer('id').primary();
        table.integer('movieId');
        table.integer('score');
      });
      await knex('ug_review').insert([
        { id: 1, movieId: 1, score: 9 },
        { id: 2, movieId: 1, score: 7 },
        { id: 3, movieId: 2, score: 8 },
        { id: 4, movieId: 3, score: 4 },
      ]);
    });

    after(async () => {
      await knex.schema.dropTableIfExists('ug_review');
    });

    const rows = (result) => result.map((row) => `${row.movieId}:${Number(row.reviews)}`);

    it('groups the first query: the reviews of each movie, then the total', async () => {
      const result = await Review.query(knex)
        .select('movieId', fn.count().as('reviews'))
        .groupBy('movieId')
        .unionAll(Review.query().select(raw('?', [0]), fn.count()))
        .orderBy('movieId')
        .castTo(Object);

      expect(rows(result)).to.eql(['0:4', '1:2', '2:1', '3:1']);
    });

    it('filters the groups of the first query with having, and its bindings stay in order', async () => {
      const result = await Review.query(knex)
        .select('movieId', fn.count().as('reviews'))
        .where('score', '>', 5)
        .groupBy('movieId')
        .having(fn.count(), '>=', 2)
        .unionAll(
          Review.query()
            .select('movieId', raw('?', [1]))
            .where('id', 4),
        )
        .orderBy('movieId')
        .castTo(Object);

      expect(rows(result)).to.eql(['1:2', '3:1']);
    });

    it('groups the first query in a subquery too', async () => {
      const union = () =>
        Review.query(knex)
          .select('movieId')
          .groupBy('movieId')
          .having(fn.count(), '>=', 2)
          .unionAll(Review.query().select('movieId').where('id', 4));

      expect(await union().resultSize()).to.equal(2);

      const page = await union().orderBy('movieId').page(0, 1);
      expect(page.results.map((row) => row.movieId)).to.eql([1]);
      expect(page.total).to.equal(2);

      const reviews = await Review.query(knex).whereIn('movieId', union()).orderBy('id');
      expect(reviews.map((review) => review.id)).to.eql([1, 2, 4]);
    });

    it('groups a wrapped first query inside its parentheses', async function () {
      // SQLite doesn't take parentheses around the queries of a union.
      if (session.isSqlite()) {
        this.skip();
      }

      const result = await Review.query(knex)
        .select('movieId', fn.count().as('reviews'))
        .groupBy('movieId')
        .unionAll(
          Review.query()
            .select('movieId', fn.count().as('reviews'))
            .where('id', 4)
            .groupBy('movieId'),
          true,
        )
        .orderBy('movieId')
        .castTo(Object);

      expect(rows(result)).to.eql(['1:2', '2:1', '3:1', '3:1']);
    });
  });
};
