const expect = require('expect.js');
const { Model, raw } = require('../../../');

// knex 3.3 writes the condition of an empty `havingIn()` list in `WHERE`, so
// it removed rows before they were grouped (knex #6603).
module.exports = (session) => {
  describe('havingIn() with an empty list', () => {
    const knex = session.knex;

    class Sale extends Model {
      static tableName = 'ehi_sale';
    }

    // a: 2 sales, b: 1 sale, c: 3 sales.
    const report = () => Sale.query().select('sku').count('* as n').groupBy('sku').orderBy('sku');
    const groups = (rows) => rows.map((it) => [it.sku, Number(it.n)]);

    before(async () => {
      Sale.knex(knex);

      await knex.schema.dropTableIfExists('ehi_sale');
      await knex.schema.createTable('ehi_sale', (table) => {
        table.increments('id');
        table.string('sku');
      });

      await knex('ehi_sale').insert(['a', 'a', 'b', 'c', 'c', 'c'].map((sku) => ({ sku })));
    });

    after(async () => {
      await knex.schema.dropTableIfExists('ehi_sale');
    });

    it('keeps the groups of the condition before an empty orHavingIn()', async () => {
      const rows = await report().having(raw('count(*)'), '>', 1).orHavingIn('sku', []);

      expect(groups(rows)).to.eql([
        ['a', 2],
        ['c', 3],
      ]);
    });

    it('gives no group for an empty havingIn() or andHavingIn()', async () => {
      expect(await report().havingIn('sku', [])).to.eql([]);
      expect(await report().having(raw('count(*)'), '>', 1).andHavingIn('sku', [])).to.eql([]);
    });

    it('gives every group for an empty havingNotIn() or andHavingNotIn()', async () => {
      expect(groups(await report().havingNotIn('sku', []))).to.eql([
        ['a', 2],
        ['b', 1],
        ['c', 3],
      ]);
      expect(
        groups(await report().having(raw('count(*)'), '>', 1).andHavingNotIn('sku', [])),
      ).to.eql([
        ['a', 2],
        ['c', 3],
      ]);
    });

    it("doesn't widen the where clause with an empty orHavingNotIn()", async () => {
      // knex wrote `where sku = 'b' or 1 = 1`, which matched every row.
      const rows = await report()
        .where('sku', 'b')
        .having(raw('count(*)'), '>', 1)
        .orHavingNotIn('sku', []);

      expect(groups(rows)).to.eql([['b', 1]]);
    });

    it('removes the row of an aggregate without groups', async () => {
      // knex returned one row with a count of 0.
      const rows = await Sale.query().count('* as n').havingIn(raw('count(*)'), []);

      expect(rows).to.eql([]);
    });

    it('works with a list of columns', async () => {
      const rows = await report().havingIn(['sku', 'sku'], []);

      expect(rows).to.eql([]);
    });

    it('leaves a list with values as before', async () => {
      expect(groups(await report().havingIn('sku', ['a', 'b']))).to.eql([
        ['a', 2],
        ['b', 1],
      ]);
      expect(groups(await report().havingNotIn('sku', ['a']))).to.eql([
        ['b', 1],
        ['c', 3],
      ]);
      expect(
        groups(await report().having(raw('count(*)'), '>', 2).orHavingIn('sku', ['b'])),
      ).to.eql([
        ['b', 1],
        ['c', 3],
      ]);
    });
  });
};
