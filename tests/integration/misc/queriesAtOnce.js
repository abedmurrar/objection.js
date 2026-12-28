const expect = require('expect.js');
const { Model, raw } = require('../../../');

const ROWS = 'qao_rows';

// The connection of a transaction runs one query at a time. pg 9 will reject a second
// one, and so do these tests, see `rejectQueriesAtOnce()` in `../index.js`.
module.exports = (session) => {
  const { knex } = session;

  describe('queries that a transaction starts at the same time', () => {
    class BaseRow extends Model {
      static tableName = ROWS;

      async $beforeInsert({ transaction }) {
        if (this.adds) {
          const id = this.adds;
          delete this.adds;
          await add(transaction, id);
        }
      }
    }

    const Row = BaseRow.bindKnex(knex);
    const IDS = [1, 2, 3, 4, 5];

    const add = (trx, id) =>
      Row.query(trx)
        .findById(id)
        .patch({ n: raw('n + 1') });

    const drop = () => knex.schema.dropTableIfExists(ROWS);
    const valuesOf = (db) => db(ROWS).where('id', '<', 100).orderBy('id').pluck('n');

    before(async () => {
      await drop();
      await knex.schema.createTable(ROWS, (table) => {
        table.integer('id').primary();
        table.integer('n');
      });
    });

    after(drop);

    beforeEach(async () => {
      await knex(ROWS).delete();
      await knex(ROWS).insert(IDS.map((id) => ({ id, n: 0 })));
    });

    it('should run in their order', async () => {
      const results = await Row.transaction((trx) =>
        Promise.all([
          ...IDS.map((id) => add(trx, id)),
          trx(ROWS).where('id', 1).increment('n'),
          valuesOf(trx),
        ]),
      );

      expect(results.slice(0, 5)).to.eql([1, 1, 1, 1, 1]);
      expect(await valuesOf(knex)).to.eql([2, 1, 1, 1, 1]);
    });

    it('should run in the hooks of several models', async () => {
      await Row.transaction((trx) =>
        Row.query(trx).insert(IDS.map((id) => ({ id: 100 + id, n: 0, adds: id }))),
      );

      expect(await valuesOf(knex)).to.eql([1, 1, 1, 1, 1]);
    });

    it('should run in nested transactions', async () => {
      await Row.transaction((trx) =>
        Promise.all([
          add(trx, 1),
          trx.transaction((nested) => Promise.all([add(nested, 2), add(nested, 3)])),
          trx.transaction((nested) => Promise.all([add(nested, 3), add(nested, 4)])),
        ]),
      );

      expect(await valuesOf(knex)).to.eql([1, 1, 2, 1, 0]);
    });
  });
};
