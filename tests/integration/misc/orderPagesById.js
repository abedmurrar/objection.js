const expect = require('expect.js');
const { Model, raw, ref } = require('../../../');

// `static orderPagesById`: the sort of `page()` and `range()` ends with the id columns, so
// that rows with the same value are on one page each.
module.exports = (session) => {
  describe('orderPagesById', () => {
    const knex = session.knex;
    const TIES = 35;

    class Base extends Model {
      static orderPagesById = true;
    }

    class Owner extends Base {
      static tableName = 'page_order_owners';
      static relationMappings = () => ({
        items: {
          relation: Model.HasManyRelation,
          modelClass: Item,
          join: { from: 'page_order_owners.id', to: 'page_order_items.ownerId' },
        },
      });
    }

    class Item extends Base {
      static tableName = 'page_order_items';
      static relationMappings = () => ({
        owner: {
          relation: Model.BelongsToOneRelation,
          modelClass: Owner,
          join: { from: 'page_order_items.ownerId', to: 'page_order_owners.id' },
        },
      });
    }

    class Pair extends Base {
      static tableName = 'page_order_pairs';
      static idColumn = ['a', 'b'];
    }

    const TABLES = ['page_order_pairs', 'page_order_items', 'page_order_owners'];

    before(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('page_order_owners', (table) => {
        table.integer('id').primary();
        table.string('name');
      });
      await knex.schema.createTable('page_order_items', (table) => {
        table.integer('id').primary();
        table.integer('ownerId');
        table.integer('made');
        table.string('name', 200);
      });
      await knex.schema.createTable('page_order_pairs', (table) => {
        table.integer('a');
        table.integer('b');
        table.integer('made');
        table.primary(['a', 'b']);
      });

      await knex('page_order_owners').insert([1, 2, 3].map((id) => ({ id, name: `o${id}` })));
      await knex('page_order_items').insert(
        Array.from({ length: TIES }, (_, i) => ({
          id: i + 1,
          ownerId: (i % 3) + 1,
          made: 7,
          name: 'n'.repeat(150),
        })),
      );
      await knex('page_order_pairs').insert(
        Array.from({ length: 12 }, (_, i) => ({ a: i % 3, b: i, made: 7 })),
      );
    });

    after(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    // The ids of all pages, which have every row once.
    async function idsOfPages(build, size, count = TIES) {
      const ids = [];

      for (let page = 0; page * size < count; ++page) {
        const { results, total } = await build(page, size);
        expect(total).to.equal(count);
        ids.push(...results.map((it) => it.$id()));
      }

      return ids;
    }

    const ascending = Array.from({ length: TIES }, (_, i) => i + 1);
    const descending = [...ascending].reverse();

    for (const size of [7, 10]) {
      it(`should have every row once on pages of ${size}`, async () => {
        for (const [order, wanted] of [
          ['asc', ascending],
          ['desc', descending],
        ]) {
          const sorted = () => Item.query(knex).orderBy('made', order);
          const joined = () =>
            sorted().joinRelated('owner').select('page_order_items.*', 'owner.name as ownerName');

          for (const build of [
            (page) => sorted().page(page, size),
            (page) => sorted().range(page * size, (page + 1) * size - 1),
            (page) => Item.query(knex).page(page, size).orderBy('made', order),
            (page) => joined().page(page, size),
            (page) => sorted().withGraphFetched('owner').page(page, size),
            (page) => sorted().alias('i').page(page, size),
          ]) {
            expect(await idsOfPages(build, size)).to.eql(wanted);
          }
        }
      });
    }

    it('should have every row once for a composite id', async () => {
      const build = (page, size) => Pair.query(knex).orderBy('made', 'desc').page(page, size);
      const wanted = await Pair.query(knex).orderBy('a', 'desc').orderBy('b', 'desc');

      expect(await idsOfPages(build, 5, 12)).to.eql(wanted.map((it) => it.$id()));
    });

    // The rows of `castTo()` are models of a class with another id.
    describe('with castTo()', () => {
      const cast = () =>
        Pair.query(knex)
          .join('page_order_owners', 'page_order_owners.id', 'page_order_pairs.a')
          .select('page_order_pairs.*', 'page_order_owners.name')
          .orderBy('page_order_pairs.made', 'desc')
          .castTo(Owner);
      const pairOf = (row) => [row.a, row.b];
      let wanted;

      before(async () => {
        const pairs = await knex('page_order_pairs').where('a', '>', 0).orderBy('b', 'desc');
        wanted = pairs.map(pairOf).sort((x, y) => y[0] - x[0] || y[1] - x[1]);
      });

      it('should sort the pages by the id of the table', async () => {
        for (const build of [
          (page) => cast().page(page, 3),
          (page) => cast().range(page * 3, page * 3 + 2),
          (page) =>
            cast()
              .limit(3)
              .offset(page * 3)
              .range(),
        ]) {
          const pages = [];

          for (let page = 0; page < 3; ++page) {
            const { results, total } = await build(page);
            expect(total).to.equal(8);
            expect(results.every((row) => row instanceof Owner)).to.equal(true);
            pages.push(...results.map(pairOf));
          }

          expect(pages).to.eql(wanted);
        }
      });

      it('should sort cursorPage() by the id of the table', async () => {
        const pages = [];
        let next;

        do {
          const page = await cast().cursorPage(3, next);
          pages.push(...page.results.map(pairOf));
          next = page.next;
        } while (next);

        expect(pages).to.eql(wanted);
      });
    });

    // The `id` and the `name` of the rows are those of the owners.
    it('should go on after the right row in cursorPage() when a join replaces its columns', async () => {
      const query = () =>
        Item.query(knex)
          .joinRelated('owner')
          .select('page_order_items.id as itemId', 'made', 'owner.id', 'owner.name');

      for (const build of [
        () => query().orderBy('made'),
        () => query().orderBy('made').castTo(Owner),
        () => query().orderBy('page_order_items.name'),
        () => query().orderBy('page_order_items.name').castTo(Object),
      ]) {
        const ids = [];
        let next;

        do {
          const page = await build().cursorPage(4, next);
          ids.push(...page.results.map((it) => it.itemId));
          next = page.next;
        } while (next && ids.length <= TIES);

        expect(ids).to.eql(ascending);
      }
    });

    it('should page the rows of a relation', async () => {
      const owner = await Owner.query(knex).findById(1);
      const build = (page, size) =>
        owner.$relatedQuery('items', knex).orderBy('made', 'desc').page(page, size);

      expect(await idsOfPages(build, 5, 12)).to.eql(descending.filter((id) => id % 3 === 1));
    });

    describe('the sort', () => {
      const id = 'page_order_items.id';
      const column = (name) => name.replace(/[`"]/g, '');

      // The `order by` of the query, which runs too.
      async function orderOf(query) {
        const { sql } = query.clone().toKnexQuery().toSQL();
        await query;
        return column(/ order by (.*?)(?: limit .*)?$/.exec(sql)?.[1] ?? '');
      }

      const cases = {
        'goes on in the direction of the last column': [
          (q) => q.orderBy('made').orderBy('name', 'desc'),
          `made asc, name desc, ${id} desc`,
        ],
        'takes the columns of an array': [
          (q) => q.orderBy([{ column: 'made', order: 'DESC' }, 'name']),
          `made DESC, name asc, ${id} asc`,
        ],
        'follows a ref()': [(q) => q.orderBy(ref('made'), 'desc'), `made desc, ${id} desc`],
        'follows orderByRaw()': [(q) => q.orderByRaw('made desc'), `made desc, ${id} desc`],
        'follows a raw() without a direction': [
          (q) => q.orderBy(raw('coalesce(??, 0)', ['made'])),
          `coalesce(made, 0) asc, ${id} asc`,
        ],
        'has the id once': [(q) => q.orderBy('made', 'desc').orderBy('id'), 'made desc, id asc'],
        'has the id once with its table': [
          (q) => q.orderBy([{ column: id, order: 'desc' }, 'made']),
          `${id} desc, made asc`,
        ],
        'has the id of a ref() once': [
          (q) => q.orderBy('made').orderBy(Item.ref('id'), 'desc'),
          `made asc, ${id} desc`,
        ],
        'has the id besides the one of another table': [
          (q) =>
            q
              .joinRelated('owner')
              .select('page_order_items.*')
              .orderBy([ref('owner.id')]),
          `owner.id asc, ${id} asc`,
        ],
        'is left out without an orderBy()': [(q) => q, ''],
        'goes on in groups of the id': [
          (q) =>
            q
              .select('page_order_items.id', 'made')
              .groupBy('page_order_items.id', 'made')
              .orderBy('made'),
          `made asc, ${id} asc`,
        ],
        'is left alone in other groups': [
          (q) => q.select('made').groupBy('made').orderBy('made'),
          'made asc',
        ],
        'goes on for distinct rows with the id': [
          (q) => q.distinct('page_order_items.*').orderBy('made'),
          `made asc, ${id} asc`,
        ],
        'is left alone for other distinct rows': [
          (q) => q.distinct('made').orderBy('made'),
          'made asc',
        ],
        'is left alone for the rows of a subquery': [
          (q) => q.from(Item.query().select('made').as('page_order_items')).orderBy('made'),
          'made asc',
        ],
      };

      for (const [name, [build, wanted]] of Object.entries(cases)) {
        it(name, async () => {
          expect(await orderOf(build(Item.query(knex)).page(1, 5))).to.equal(wanted);
        });
      }

      it('is left alone with a union()', async () => {
        const query = Item.query(knex)
          .select('made')
          .union(Item.query(knex).select('made'))
          .orderBy('made')
          .page(0, 5);

        expect(await orderOf(query)).to.equal('made asc');
      });

      it('is left alone for a class without an id', async () => {
        class WithoutId extends Item {
          static idColumn = null;
        }

        expect(await orderOf(WithoutId.query(knex).orderBy('made').page(0, 5))).to.equal(
          'made asc',
        );
      });

      it('is left alone without the setting, and without page() or range()', async () => {
        class Plain extends Item {
          static orderPagesById = false;
        }

        expect(await orderOf(Plain.query(knex).orderBy('made').page(0, 5))).to.equal('made asc');
        expect(await orderOf(Item.query(knex).orderBy('made').limit(5))).to.equal('made asc');
      });
    });

    it('should count without a sort', async () => {
      const queries = [];
      const onQuery = ({ sql }) => queries.push(sql);
      knex.on('query', onQuery);

      try {
        await Item.query(knex).orderBy('made').page(0, 5);
      } finally {
        knex.off('query', onQuery);
      }

      expect(queries.map((sql) => sql.includes('order by'))).to.eql([true, false]);
    });
  });
};
