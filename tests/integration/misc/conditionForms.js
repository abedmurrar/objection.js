const expect = require('expect.js');
const { Model, fn, raw, ref, val } = require('../../../');

// Forms of conditions, groups and orders that failed, or that left a part out.
module.exports = (session) => {
  describe('forms of conditions', () => {
    const knex = session.knex;

    class Sale extends Model {
      static tableName = 'cf_sales';
      static jsonAttributes = ['data'];
    }

    const names = (rows) => rows.map((row) => row.sku);
    const ids = (rows) => rows.map((row) => row.id);

    before(async () => {
      Sale.knex(knex);

      await knex.schema.dropTableIfExists('cf_sales');
      await knex.schema.createTable('cf_sales', (table) => {
        table.integer('id').primary();
        table.string('sku');
        table.integer('shop');
        table.integer('amount');
        table.jsonb('data');
      });

      // The groups: a has 2 sales of 30, b 1 of 5, c 3 of 60, and one has no sku.
      await Sale.query().insert([
        { id: 1, sku: 'a', shop: 1, amount: 10, data: { tags: ['x'], kind: { n: 1 } } },
        { id: 2, sku: 'a', shop: 2, amount: 20, data: { tags: ['y'], kind: { n: 2 } } },
        { id: 3, sku: 'b', shop: 1, amount: 5, data: { tags: ['x', 'y'], kind: null } },
        { id: 4, sku: 'c', shop: 1, amount: 10, data: { tags: [], same: [] } },
        { id: 5, sku: 'c', shop: 1, amount: 20, data: { tags: 5 } },
        { id: 6, sku: 'c', shop: 2, amount: 30 },
        { id: 7, sku: null, shop: 2, amount: 1 },
      ]);
    });

    after(() => knex.schema.dropTableIfExists('cf_sales'));

    describe('having()', () => {
      const groups = () => Sale.query().select('sku').groupBy('sku').orderBy('sku');
      const skus = () => groups().whereNotNull('sku');
      const total = () => fn.sum(ref('amount'));

      it('keeps the having() conditions of a callback', async () => {
        const inOne = (group) => group.having(total(), '>', 40).orHaving(fn.count(), '=', 1);

        expect(names(await skus().having(inOne))).to.eql(['b', 'c']);
        expect(names(await skus().havingWrapped(inOne))).to.eql(['b', 'c']);
        expect(names(await skus().having('sku', '<>', 'b').andHaving(inOne))).to.eql(['c']);
        expect(names(await skus().having('sku', '=', 'a').orHaving(inOne))).to.eql(['a', 'b', 'c']);
        expect(
          names(
            await skus().having(function () {
              this.having(fn.count(), '=', 1);
            }),
          ),
        ).to.eql(['b']);
      });

      it('keeps those of a callback in a callback', async () => {
        const rows = await skus().having((group) =>
          group
            .having('sku', '<>', 'a')
            .having((inner) => inner.having(total(), '<', 10).orHaving('sku', '=', 'a')),
        );

        expect(names(rows)).to.eql(['b']);
      });

      it('takes the other having methods and where() in a callback', async () => {
        const of = async (callback) => names(await skus().having(callback));

        expect(await of((group) => group.havingIn('sku', ['a', 'b']))).to.eql(['a', 'b']);
        expect(await of((group) => group.havingNotIn('sku', ['a', 'b']))).to.eql(['c']);
        expect(await of((group) => group.havingIn('sku', []))).to.eql([]);
        expect(await of((group) => group.havingBetween(total(), [10, 40]))).to.eql(['a']);
        expect(await of((group) => group.havingNull('sku'))).to.eql([]);
        expect(await of((group) => group.havingRaw('count(*) > ?', [2]))).to.eql(['c']);
        expect(await of((group) => group.having(fn.count().gt(2)))).to.eql(['c']);
        expect(await of((group) => group.where('sku', 'c').orWhere('sku', 'a'))).to.eql(['a', 'c']);
        expect(await of((group) => group.where('sku', 'c').orHaving('sku', 'a'))).to.eql([
          'a',
          'c',
        ]);
      });

      it('takes a column and a value, like where()', async () => {
        expect(names(await skus().having(fn.count(), 2))).to.eql(['a']);
        expect(names(await skus().having('sku', 'a').orHaving('sku', 'b'))).to.eql(['a', 'b']);
        expect(names(await skus().having('sku', 'a').andHaving('sku', 'b'))).to.eql([]);
        expect(names(await groups().having('sku', null))).to.eql([null]);
        // The databases sort null first or last.
        expect(await groups().having('sku', 'b').orHaving('sku', null)).to.have.length(2);
      });

      it('takes an object', async () => {
        const both = () =>
          Sale.query().select('sku', 'shop').groupBy('sku', 'shop').orderBy(['sku', 'shop']);

        expect(await both().having({ sku: 'a', shop: 2 })).to.eql([{ sku: 'a', shop: 2 }]);
        expect(await both().having({ sku: 'a', shop: 2 }).orHaving({ sku: 'c', shop: 1 })).to.eql([
          { sku: 'a', shop: 2 },
          { sku: 'c', shop: 1 },
        ]);
        expect(await both().having({ sku: null, shop: 2 })).to.eql([{ sku: null, shop: 2 }]);
      });

      it('throws for undefined', async () => {
        expect(() => skus().having('sku', undefined)).to.throwException(/undefined passed/);

        let error = null;

        try {
          await skus().having({ sku: undefined });
        } catch (err) {
          error = err;
        }

        expect(error.message).to.contain('undefined passed');
      });
    });

    describe('groupBy()', () => {
      const pairs = (...args) =>
        Sale.query()
          .select('sku', 'shop')
          .groupBy(...args)
          .orderBy(['sku', 'shop']);
      const expected = 6;

      it('groups by every argument after a ref(), a raw() or a knex.raw()', async () => {
        expect(await pairs('sku', 'shop')).to.have.length(expected);
        expect(await pairs(ref('sku'), ref('shop'))).to.have.length(expected);
        expect(await pairs(Sale.ref('sku'), 'shop')).to.have.length(expected);
        expect(await pairs('sku', ref('shop'))).to.have.length(expected);
        expect(await pairs([ref('sku'), ref('shop')])).to.have.length(expected);
        expect(await pairs(raw('??', ['sku']), 'shop')).to.have.length(expected);
        expect(await pairs(knex.raw('??', ['sku']), knex.raw('??', ['shop']))).to.have.length(
          expected,
        );
      });
    });

    describe('distinct()', () => {
      it('only selects its columns, also of a raw(), an object or a callback', async () => {
        const upper = () => raw('upper(??)', ['sku']);
        const sorted = (rows) =>
          rows.map((row) => Object.values(row).join()).sort((a, b) => a.localeCompare(b));
        const sales = () => Sale.query().whereNotNull('sku');

        expect(sorted(await sales().distinct({ name: 'sku' }))).to.eql(['a', 'b', 'c']);
        expect(sorted(await sales().distinct({ name: 'sku', at: 'shop' }))).to.eql([
          'a,1',
          'a,2',
          'b,1',
          'c,1',
          'c,2',
        ]);
        expect(sorted(await sales().distinct(upper()))).to.eql(['A', 'B', 'C']);
        expect(sorted(await sales().distinct({ name: upper() }))).to.eql(['A', 'B', 'C']);
        expect(
          sorted(await sales().distinct((sub) => sub.max('id').from('cf_sales').as('last'))),
        ).to.eql(['7']);
        expect(await sales().distinct({ name: 'sku' }).resultSize()).to.equal(3);
        expect(await sales().distinct(upper().as('name')).resultSize()).to.equal(3);
      });

      it('without columns, selects the columns of the table', async () => {
        const [sale] = await Sale.query().distinct().where('id', 7);
        expect(sale).to.eql({ id: 7, sku: null, shop: 2, amount: 1, data: null });
      });
    });

    describe('onExists() of a join', () => {
      const pairs = (addExists) =>
        Sale.query()
          .alias('s')
          .join('cf_sales as o', (join) =>
            addExists(join.on('o.shop', 's.shop').on('o.id', 's.id')),
          )
          .select('s.id')
          .orderBy('s.id');

      // Another sale of the same product.
      function another() {
        this.select('x.id')
          .from('cf_sales as x')
          .whereColumn('x.sku', 's.sku')
          .whereColumn('x.id', '<>', 's.id');
      }

      it('takes a function, as in knex', async () => {
        expect(ids(await pairs((join) => join.onExists(another)))).to.eql([1, 2, 4, 5, 6]);
        expect(ids(await pairs((join) => join.onNotExists(another)))).to.eql([3, 7]);
        expect(ids(await pairs((join) => join.onExists((query) => another.call(query))))).to.eql([
          1, 2, 4, 5, 6,
        ]);
      });
    });

    describe('orderBy of over()', () => {
      it('takes { column, order }', async () => {
        const last = (orderBy) =>
          Sale.query()
            .where('sku', 'c')
            .select('id', fn.rowNumber().over({ partitionBy: 'sku', orderBy }).as('n'))
            .orderBy('n');

        expect(ids(await last([{ column: 'amount', order: 'desc' }]))).to.eql([6, 5, 4]);
        expect(ids(await last({ column: ref('amount'), order: 'DESC' }))).to.eql([6, 5, 4]);
        expect(ids(await last({ column: 'amount' }))).to.eql([4, 5, 6]);
        expect(ids(await last([{ column: 'shop', order: 'desc' }, ['amount', 'desc']]))).to.eql([
          6, 5, 4,
        ]);
      });

      it('throws for an object with something else', () => {
        const over = (orderBy) => () => fn.rowNumber().over({ orderBy }).toKnexRaw(Sale.query());

        expect(over({ column: 'id', nulls: 'last' })).to.throwException(/has "nulls"/);
        expect(over({ order: 'desc' })).to.throwException(/has no column/);
        expect(over({ column: 'id', order: 'up' })).to.throwException(/invalid direction/);
      });
    });

    describe('an object as an argument of fn', () => {
      it('is a JSON value, as in val()', async () => {
        const query = (arg) =>
          Sale.query()
            .findById(6)
            .select(fn.coalesce(ref('data'), arg).as('data'));

        expect((await query({ kind: 'none' })).data).to.eql({ kind: 'none' });
        expect((await query({})).data).to.eql({});
        expect((await query({ kind: 'none' }).toKnexQuery()).data).to.eql(
          (await query(val({ kind: 'none' })).toKnexQuery()).data,
        );
      });

      it('alone too', () => {
        const sql = (arg) => fn('some_function', arg).toKnexRaw(Sale.query()).toString();

        expect(sql({ a: 1 })).to.equal(sql(val({ a: 1 })));
        expect(sql({ a: 1 })).to.not.contain('[object');
      });

      it('in the results of fn.case() too', () => {
        const sql = (a, b) =>
          fn.case().when(ref('id').gt(1), a).else(b).toKnexRaw(Sale.query()).toString();

        expect(sql({ a: 1 }, { b: 2 })).to.equal(sql(val({ a: 1 }), val({ b: 2 })));
      });

      it('but not in comparisons, where a cast would keep an index from being used', () => {
        const compare = () =>
          Sale.query()
            .where(ref('sku').eq({ a: 1 }))
            .toKnexQuery()
            .toSQL().sql;

        // knex refuses objects in the conditions of its MySQL dialects.
        if (session.isMySql()) {
          expect(compare).to.throwException(/must not be object or array/);
        } else {
          expect(compare()).to.not.match(/cast|json/i);
        }
      });

      it('works with filter() and over()', () => {
        const filtered = (arg) =>
          fn.max(arg).filter(ref('id').gt(1)).over({ partitionBy: 'sku' }).as('m');
        const sql = (arg) => filtered(arg).toKnexRaw(Sale.query()).toString();

        expect(sql({ a: 1 })).to.equal(sql(val({ a: 1 })));
      });
    });

    describe('ref() in the whereJson* methods', () => {
      const find = async (method, ...args) =>
        ids(
          await Sale.query()
            .alias('s')
            .select('s.id')
            [method](...args)
            .orderBy('s.id'),
        );

      it('is the field of the table or its alias', async () => {
        const field = (path) => Sale.ref(`data:${path}`);

        expect(await find('whereJsonSupersetOf', field('tags'), ['x'])).to.eql([1, 3]);
        expect(await find('whereJsonSupersetOf', Sale.ref('data'), { kind: { n: 2 } })).to.eql([2]);
        expect(await find('whereJsonSubsetOf', ref('s.data:tags'), ['x'])).to.eql([1, 4]);
        expect(await find('whereJsonIsArray', field('tags'))).to.eql([1, 2, 3, 4]);
        expect(await find('whereJsonIsObject', field('kind'))).to.eql([1, 2]);
        expect(await find('whereJsonHasAny', field('kind'), ['n', 'm'])).to.eql([1, 2]);
        expect(await find('whereJsonHasAll', Sale.ref('data'), ['tags', 'same'])).to.eql([4]);
        expect(await find('whereJsonNotArray', ref('data:tags').from('s'))).to.contain(5);
      });

      it('is a field as the second argument too', async () => {
        const [tags, same] = [Sale.ref('data:tags'), Sale.ref('data:same')];

        if (session.isSqlite()) {
          let error = null;

          try {
            await find('whereJsonSupersetOf', tags, same);
          } catch (err) {
            error = err;
          }

          expect(error.message).to.contain('takes a JSON value on the right');
          return;
        }

        expect(await find('whereJsonSupersetOf', tags, same)).to.eql([4]);
        expect(await find('whereJsonSupersetOf', 's.data:tags', same)).to.eql([4]);
      });

      it('works in a joined query', async () => {
        class Shop extends Model {
          static tableName = 'cf_sales';
          static relationMappings = {
            sales: {
              relation: Model.HasManyRelation,
              modelClass: Sale,
              join: { from: 'cf_sales.shop', to: 'cf_sales.id' },
            },
          };
        }

        const rows = await Shop.bindKnex(knex)
          .query()
          .joinRelated('sales')
          .whereJsonSupersetOf(ref('sales.data:tags'), ['y'])
          .select('cf_sales.id')
          .orderBy('cf_sales.id');

        // The sales with an id that is the shop: 1 and 2, and the tag is of sale 2.
        expect(ids(rows)).to.eql([2, 6, 7]);
      });

      it('throws for other expressions', async () => {
        const errorOf = async (...args) => {
          try {
            await Sale.query().whereJsonSupersetOf(...args);
          } catch (err) {
            return err.message;
          }
        };

        expect(await errorOf(raw('data'), ['x'])).to.contain('takes a column');
        expect(await errorOf('data:tags', val(['x']))).to.contain('not an SQL expression');
      });
    });
  });
};
