const expect = require('expect.js');
const { Model, ref } = require('../../../');

// `isDistinctFrom()` and `isNotDistinctFrom()`: comparisons where null is a
// value, `<=>` on MySQL and MariaDB, `IS` on SQLite, `IS DISTINCT FROM` on
// postgres.
module.exports = (session) => {
  describe('isDistinctFrom() and isNotDistinctFrom()', () => {
    const knex = session.knex;

    class Rating extends Model {
      static tableName = 'df_rating';
    }

    before(async () => {
      await knex.schema.dropTableIfExists('df_rating');
      await knex.schema.createTable('df_rating', (table) => {
        table.integer('id').primary();
        table.integer('critic');
        table.integer('audience');
      });
    });

    after(() => knex.schema.dropTableIfExists('df_rating'));

    beforeEach(async () => {
      await knex('df_rating').delete();
      await knex('df_rating').insert([
        { id: 1, critic: 7, audience: 7 },
        { id: 2, critic: 8, audience: null },
        { id: 3, critic: null, audience: null },
        { id: 4, critic: 6, audience: 9 },
      ]);
    });

    const ids = (rows) => rows.map((row) => row.id);

    it('isDistinctFrom(value) keeps the rows where the column is null, unlike ne()', async () => {
      const ne = await Rating.query(knex).where(Rating.ref('critic').ne(7)).orderBy('id');
      const distinct = await Rating.query(knex)
        .where(Rating.ref('critic').isDistinctFrom(7))
        .orderBy('id');

      expect(ids(ne)).to.eql([2, 4]);
      expect(ids(distinct)).to.eql([2, 3, 4]);
    });

    it('isNotDistinctFrom(null) matches null, and isDistinctFrom(null) the rest', async () => {
      expect(
        ids(await Rating.query(knex).where(ref('audience').isNotDistinctFrom(null)).orderBy('id')),
      ).to.eql([2, 3]);
      expect(
        ids(await Rating.query(knex).where(ref('audience').isDistinctFrom(null)).orderBy('id')),
      ).to.eql([1, 4]);
    });

    it('two columns: both null is equal, one null is different', async () => {
      const same = await Rating.query(knex)
        .where(ref('critic').isNotDistinctFrom(ref('audience')))
        .orderBy('id');
      const differ = await Rating.query(knex)
        .where(ref('critic').isDistinctFrom(ref('audience')))
        .orderBy('id');

      expect(ids(same)).to.eql([1, 3]);
      expect(ids(differ)).to.eql([2, 4]);
    });

    it('as a selected value, and inside and()', async () => {
      const rows = await Rating.query(knex)
        .select('id', ref('critic').isNotDistinctFrom(ref('audience')).as('same'))
        .orderBy('id');

      expect(rows.map((row) => Boolean(Number(row.same)))).to.eql([true, false, true, false]);

      const both = await Rating.query(knex)
        .where(ref('critic').isDistinctFrom(7).and(ref('audience').isNotDistinctFrom(null)))
        .orderBy('id');

      expect(ids(both)).to.eql([2, 3]);
    });
  });
};
