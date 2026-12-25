const expect = require('expect.js');
const { Model, fn, ref } = require('../../../');

// The frames of `over()`: `rows: [start, end]` and `range: [start, end]`.
module.exports = (session) => {
  describe('window frames in over()', () => {
    const knex = session.knex;

    class Score extends Model {
      static tableName = 'wf_score';
    }

    before(async () => {
      await knex.schema.dropTableIfExists('wf_score');
      await knex.schema.createTable('wf_score', (table) => {
        table.integer('id').primary();
        table.string('grp');
        table.integer('val');
      });
    });

    after(() => knex.schema.dropTableIfExists('wf_score'));

    beforeEach(async () => {
      await knex('wf_score').delete();
      await knex('wf_score').insert([
        { id: 1, grp: 'a', val: 1 },
        { id: 2, grp: 'a', val: 2 },
        { id: 3, grp: 'a', val: 4 },
        { id: 4, grp: 'a', val: 8 },
        { id: 5, grp: 'b', val: 16 },
      ]);
    });

    const values = (rows) => rows.map((row) => Number(row.v));

    it('rows: [-1, 0], the row before and the current one', async () => {
      const rows = await Score.query(knex)
        .select(
          'id',
          fn
            .sum(ref('val'))
            .over({ partitionBy: 'grp', orderBy: 'id', rows: [-1, 0] })
            .as('v'),
        )
        .orderBy('id');

      expect(values(rows)).to.eql([1, 3, 6, 12, 16]);
    });

    it('rows: [null, 0], a running total, and [null, null], the whole partition', async () => {
      const rows = await Score.query(knex)
        .select(
          'id',
          fn
            .sum(ref('val'))
            .over({ partitionBy: 'grp', orderBy: 'id', rows: [null, 0] })
            .as('v'),
          fn
            .sum(ref('val'))
            .over({ partitionBy: 'grp', orderBy: 'id', rows: [null, null] })
            .as('total'),
        )
        .orderBy('id');

      expect(values(rows)).to.eql([1, 3, 7, 15, 16]);
      expect(rows.map((row) => Number(row.total))).to.eql([15, 15, 15, 15, 16]);
    });

    it('rows: [1, 2], rows after the current one', async () => {
      const rows = await Score.query(knex)
        .select(
          'id',
          fn
            .sum(ref('val'))
            .over({ partitionBy: 'grp', orderBy: 'id', rows: [1, 2] })
            .as('v'),
        )
        .orderBy('id');

      expect(rows.map((row) => (row.v === null ? null : Number(row.v)))).to.eql([
        6,
        12,
        8,
        null,
        null,
      ]);
    });

    it('range: [-2, 0], by the value of orderBy', async () => {
      const rows = await Score.query(knex)
        .select(
          'id',
          fn
            .count()
            .over({ orderBy: 'val', range: [-2, 0] })
            .as('v'),
        )
        .orderBy('id');

      // val 1: {1}, 2: {1, 2}, 4: {2, 4}, 8: {8}, 16: {16}
      expect(values(rows)).to.eql([1, 2, 2, 1, 1]);
    });
  });
};
