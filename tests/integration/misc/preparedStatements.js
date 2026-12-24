const expect = require('expect.js');
const { Model, UniqueViolationError } = require('../../../');

// `Model.usePreparedStatements`: the queries that the SQL cache runs again go
// through the driver's `execute()` on MySQL and MariaDB.
module.exports = (session) => {
  describe('Model.usePreparedStatements', () => {
    const knex = session.knex;
    const driverName = knex.client.driverName;
    const prepares = driverName === 'mysql2' || driverName === 'mariadb';

    class Item extends Model {
      static get tableName() {
        return 'prepared_items';
      }

      static get useSqlCache() {
        return true;
      }

      static get usePreparedStatements() {
        return true;
      }
    }

    class TextItem extends Model {
      static get tableName() {
        return 'prepared_items';
      }

      static get useSqlCache() {
        return true;
      }

      static get usePreparedStatements() {
        return false;
      }
    }

    // The statements that the server ran with `execute()`, for every session.
    async function executeCount() {
      const result = await knex.raw(`show global status like 'Com_stmt_execute'`);
      return Number(result[0][0].Value);
    }

    // The statements that `run` made the server execute.
    async function executesOf(run) {
      const before = await executeCount();
      await run();
      return (await executeCount()) - before;
    }

    before(async () => {
      await knex.schema.dropTableIfExists('prepared_items');
      await knex.schema.createTable('prepared_items', (table) => {
        table.integer('id').primary();
        table.string('name').unique();
        table.integer('num');
        table.decimal('price', 10, 2);
        table.dateTime('seenAt');
      });
    });

    after(async () => {
      await knex.schema.dropTableIfExists('prepared_items');
    });

    beforeEach(async () => {
      await knex('prepared_items').delete();
      await knex('prepared_items').insert([
        { id: 1, name: 'a', num: 10, price: '12.50', seenAt: new Date('2026-01-02T03:04:05Z') },
        { id: 2, name: 'b', num: 20, price: '1.00', seenAt: new Date('2026-06-01T00:00:00Z') },
        { id: 3, name: 'c', num: 30, price: '0.10', seenAt: null },
      ]);
    });

    const plain = (it) => (Array.isArray(it) ? it.map(plain) : it && { ...it });

    it('should return what the text protocol returns', async () => {
      const queries = [
        (M) => M.query(knex).findById(1),
        (M) => M.query(knex).findById(3),
        (M) => M.query(knex).findById(99),
        (M) => M.query(knex).where('num', '>', 10).orderBy('id', 'desc'),
        (M) => M.query(knex).where('name', 'like', 'b%'),
        (M) => M.query(knex).select('id', 'price').orderBy('price').limit(2).offset(1),
        (M) => M.query(knex).findByIds([1, 2, 3]),
        (M) => M.query(knex).where('num', '10'),
      ];

      for (const query of queries) {
        // The first run of each shape compiles it, the second comes from the
        // cache.
        await query(Item);
        await query(TextItem);
        expect(plain(await query(Item))).to.eql(plain(await query(TextItem)));
      }
    });

    if (!prepares) {
      // Other databases run the queries as without the option, which the test
      // above checks.
      return;
    }

    it('should run the queries of the cache with execute()', async () => {
      await Item.query(knex).findById(1);

      const executes = await executesOf(async () => {
        for (let id = 1; id <= 5; ++id) {
          await Item.query(knex).findById(id);
        }
      });

      expect(executes).to.equal(5);
    });

    it('should use the text protocol for the first run of a shape and without the option', async () => {
      const first = await executesOf(() => Item.query(knex).where('num', '<', 25));
      expect(first).to.equal(0);

      await TextItem.query(knex).where('num', '<', 25);
      const text = await executesOf(() => TextItem.query(knex).where('num', '<', 25));
      expect(text).to.equal(0);
    });

    it('patch() and delete() should write with execute()', async () => {
      await Item.query(knex).patch({ num: 11 }).where('id', 99);
      await Item.query(knex).deleteById(99);

      const executes = await executesOf(async () => {
        expect(await Item.query(knex).patch({ num: 12 }).where('id', 1)).to.equal(1);
        expect(await Item.query(knex).deleteById(3)).to.equal(1);
      });

      expect(executes).to.equal(2);
      expect(await knex('prepared_items').orderBy('id').pluck('num')).to.eql([12, 20]);
    });

    it('should run in a transaction, and roll back with it', async () => {
      // The same shape, for a row that doesn't exist.
      await Item.query(knex).patch({ num: 1 }).where('id', 99);

      const executes = await executesOf(async () => {
        await Item.transaction(knex, async (trx) => {
          await Item.query(trx).patch({ num: 21 }).where('id', 2);
          expect((await Item.query(trx).findById(2)).num).to.equal(21);
          await trx.rollback();
        }).catch(() => {});
      });

      expect(executes).to.be.greaterThan(0);
      expect((await TextItem.query(knex).findById(2)).num).to.equal(20);
    });

    it('should wrap the errors of the database like the text protocol', async () => {
      await Item.query(knex).patch({ name: 'x' }).where('id', 1);

      try {
        await Item.query(knex).patch({ name: 'b' }).where('id', 1);
        expect().fail('should have thrown');
      } catch (err) {
        expect(err).to.be.a(UniqueViolationError);
      }
    });

    it('should emit the query events with the SQL and the values', async () => {
      const events = [];
      const onQuery = (query) => events.push({ sql: query.sql, bindings: query.bindings });

      await Item.query(knex).findById(1);
      knex.on('query', onQuery);

      try {
        await Item.query(knex).findById(2);
      } finally {
        knex.off('query', onQuery);
      }

      expect(events).to.have.length(1);
      expect(events[0].bindings).to.eql([2]);
      expect(events[0].sql).to.contain('prepared_items');
    });
  });
};
