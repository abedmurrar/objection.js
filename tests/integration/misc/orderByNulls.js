const expect = require('expect.js');
const { Model, ref } = require('../../../');

// `orderBy(column, direction, 'first' | 'last')`. knex 3.3 sorts only by
// whether the value is null on the databases without `nulls first`, and the
// direction flips the side of the nulls.
module.exports = (session) => {
  describe('orderBy() with nulls first or last', () => {
    const knex = session.knex;

    class Item extends Model {
      static tableName = 'obn_item';
    }

    const values = (items) => items.map((it) => it.v);

    before(async () => {
      Item.knex(knex);

      await knex.schema.dropTableIfExists('obn_item');
      await knex.schema.createTable('obn_item', (table) => {
        table.integer('id').primary();
        table.integer('v').nullable();
        table.string('w');
      });

      await knex('obn_item').insert([
        { id: 1, v: 1, w: 'b' },
        { id: 2, v: null, w: 'a' },
        { id: 3, v: 3, w: 'a' },
        { id: 4, v: 2, w: 'b' },
        { id: 5, v: null, w: 'b' },
      ]);
    });

    after(async () => {
      await knex.schema.dropTableIfExists('obn_item');
    });

    it('sorts by the column, with the nulls on the side asked for', async () => {
      expect(values(await Item.query().orderBy('v', 'asc', 'first').orderBy('id'))).to.eql([
        null,
        null,
        1,
        2,
        3,
      ]);
      expect(values(await Item.query().orderBy('v', 'asc', 'last').orderBy('id'))).to.eql([
        1,
        2,
        3,
        null,
        null,
      ]);
      expect(values(await Item.query().orderBy('v', 'desc', 'first').orderBy('id'))).to.eql([
        null,
        null,
        3,
        2,
        1,
      ]);
      expect(values(await Item.query().orderBy('v', 'desc', 'last').orderBy('id'))).to.eql([
        3,
        2,
        1,
        null,
        null,
      ]);
    });

    it('takes the nulls of the objects of an array, a qualified column and a ref', async () => {
      const items = await Item.query().orderBy([
        { column: 'w', order: 'desc' },
        { column: 'obn_item.v', order: 'desc', nulls: 'first' },
        { column: ref('id'), order: 'asc' },
      ]);

      expect(items.map((it) => it.id)).to.eql([5, 4, 1, 2, 3]);

      const byRef = await Item.query().orderBy(ref('obn_item.v'), 'asc', 'last').orderBy('id');

      expect(values(byRef)).to.eql([1, 2, 3, null, null]);
    });

    it('keeps the order of the other orderBy() calls', async () => {
      const items = await Item.query().orderBy('w').orderBy('v', 'desc', 'first').orderBy('id');

      expect(items.map((it) => it.id)).to.eql([2, 3, 5, 4, 1]);
    });

    it('with the SQL cache, which leaves an order with nulls to the operation', async () => {
      class CachedItem extends Item {
        static useSqlCache = true;
      }

      for (let i = 0; i < 2; i++) {
        expect(values(await CachedItem.query().orderBy('v', 'desc', 'first').orderBy('id'))).to.eql(
          [null, null, 3, 2, 1],
        );
        expect(values(await CachedItem.query().orderBy('v', 'asc', 'last').orderBy('id'))).to.eql([
          1,
          2,
          3,
          null,
          null,
        ]);
      }
    });

    it('works with first() and page()', async () => {
      const first = await Item.query().orderBy('v', 'desc', 'last').first();
      const page = await Item.query().orderBy('v', 'asc', 'first').orderBy('id').page(0, 3);

      expect(first.v).to.equal(3);
      expect(values(page.results)).to.eql([null, null, 1]);
      expect(page.total).to.equal(5);
    });

    // knex writes `nulls` into the SQL as it is on postgres (knex #6627).
    describe('a nulls value other than first or last', () => {
      const injected = 'last, (select 1)';

      const expectThrow = (makeQuery) => {
        let error = null;

        try {
          makeQuery();
        } catch (err) {
          error = err;
        }

        expect(error).to.be.an(Error);
        expect(error.message).to.contain("nulls is 'first' or 'last'");
      };

      it('throws when orderBy() is called, before any SQL is built', () => {
        expectThrow(() => Item.query().orderBy('v', 'asc', injected));
        expectThrow(() => Item.query().orderBy('v', 'desc', 'FIRST'));
        expectThrow(() => Item.query().orderBy('v', 'desc', 'nulls first'));
        expectThrow(() => Item.query().orderBy('v', 'asc', { toString: () => 'last' }));
      });

      it('throws in the object form of orderBy()', () => {
        expectThrow(() => Item.query().orderBy([{ column: 'v', order: 'asc', nulls: injected }]));
        expectThrow(() =>
          Item.query().orderBy([
            'id',
            { column: 'v', nulls: 'first' },
            { column: 'w', nulls: 'x' },
          ]),
        );
      });

      it('sends no query', async () => {
        const queries = [];
        const onQuery = (query) => queries.push(query.sql);
        knex.on('query', onQuery);

        try {
          await Item.query()
            .orderBy('v', 'asc', injected)
            .catch(() => null);
        } catch {
          // Thrown before the query could be awaited.
        } finally {
          knex.removeListener('query', onQuery);
        }

        expect(queries).to.eql([]);
      });

      it('keeps an empty or missing nulls meaning no nulls order', async () => {
        expect(values(await Item.query().orderBy('id', 'asc', ''))).to.eql([1, null, 3, 2, null]);
        expect(values(await Item.query().orderBy([{ column: 'id', nulls: null }]))).to.eql([
          1,
          null,
          3,
          2,
          null,
        ]);
      });
    });
  });
};
