const expect = require('expect.js');
const { Model, QueryBuilder, raw, ref } = require('../../../');

// `page()` and `range()` count the rows with a second query, unless the page
// has fewer rows than it asked for: then it's the last one, which tells the
// total. These tests check the total and the number of queries.
module.exports = (session) => {
  describe('the total of page() and range()', () => {
    const knex = session.knex;
    let queries;

    class Item extends Model {
      static tableName = 'pageTotalItem';
      static relationMappings = {
        owner: {
          relation: Model.BelongsToOneRelation,
          modelClass: () => Owner,
          join: { from: 'pageTotalItem.ownerId', to: 'pageTotalOwner.id' },
        },
      };
    }

    class Owner extends Model {
      static tableName = 'pageTotalOwner';
      static relationMappings = {
        items: {
          relation: Model.HasManyRelation,
          modelClass: Item,
          join: { from: 'pageTotalOwner.id', to: 'pageTotalItem.ownerId' },
        },
      };
    }

    before(async () => {
      await knex.schema.dropTableIfExists('pageTotalItem');
      await knex.schema.dropTableIfExists('pageTotalOwner');
      await knex.schema.createTable('pageTotalOwner', (table) => {
        table.integer('id').primary();
      });
      await knex.schema.createTable('pageTotalItem', (table) => {
        table.integer('id').primary();
        table.integer('ownerId');
      });
      await knex('pageTotalOwner').insert([{ id: 1 }, { id: 2 }]);
      await knex('pageTotalItem').insert([1, 2, 3, 4, 5].map((id) => ({ id, ownerId: 1 })));
    });

    after(async () => {
      await knex.schema.dropTableIfExists('pageTotalItem');
      await knex.schema.dropTableIfExists('pageTotalOwner');
    });

    beforeEach(() => {
      queries = 0;
      knex.on('query', onQuery);
    });

    afterEach(() => {
      knex.off('query', onQuery);
    });

    function onQuery() {
      queries++;
    }

    // Runs a query with a page, and expects the ids, the total and the number
    // of queries.
    async function expectPage(query, ids, total, queryCount) {
      queries = 0;
      const page = await query;
      expect({ ids: page.results.map((it) => it.id), total: page.total, queries }).to.eql({
        ids,
        total,
        queries: queryCount,
      });
    }

    const items = () => Item.query(knex).orderBy('id');

    it('every page of every size should have the total', async () => {
      const all = [1, 2, 3, 4, 5];

      for (let size = 0; size <= 7; ++size) {
        for (let page = 0; page <= 6; ++page) {
          const ids = all.slice(page * size, (page + 1) * size);
          const isLast = ids.length < size && ids.length > 0;
          await expectPage(items().page(page, size), ids, 5, isLast ? 1 : 2);
        }
      }
    });

    it('a first page without rows should have the total 0', async () => {
      await expectPage(items().where('id', 100).page(0, 10), [], 0, 1);
      await expectPage(items().where('id', 100).page(1, 10), [], 0, 2);
    });

    it('range() should take the limit and the offset of the query', async () => {
      await expectPage(items().range(3, 9), [4, 5], 5, 1);
      await expectPage(items().range(3, 4), [4, 5], 5, 2);
      await expectPage(items().offset(3).limit(5).range(), [4, 5], 5, 1);
      await expectPage(items().limit('10').range(), [1, 2, 3, 4, 5], 5, 1);
      await expectPage(items().page('1', '3'), [4, 5], 5, 1);
      await expectPage(items().offset(null).limit(9).range(), [1, 2, 3, 4, 5], 5, 1);
      await expectPage(items().limit(null).range(), [1, 2, 3, 4, 5], 5, 2);
      await expectPage(items().range(), [1, 2, 3, 4, 5], 5, 2);
      await expectPage(items().offset(raw('3')).limit(5).range(), [4, 5], 5, 2);
    });

    it('another limit should not be taken for the end of the rows', async () => {
      await expectPage(items().page(0, 10).limit(2), [1, 2], 5, 2);
      await expectPage(items().page(0, 10).page(0, 2), [1, 2], 5, 2);
      await expectPage(items().page(0, 2).page(0, 10), [1, 2, 3, 4, 5], 5, 1);
      await expectPage(
        items()
          .page(0, 10)
          .onBuild((query) => query.limit(3)),
        [1, 2, 3],
        3,
        2,
      );

      class LimitedInFirst extends Item {
        static useLimitInFirst = true;
      }

      // The count has the limit of `first()` too.
      await expectPage(LimitedInFirst.query(knex).orderBy('id').page(0, 10).first(), [1], 1, 2);
    });

    it('hooks that change the results should not change the total', async () => {
      await expectPage(
        items()
          .runAfter((rows) => rows.slice(3))
          .page(0, 10),
        [4, 5],
        5,
        1,
      );

      class Hidden extends Item {
        static afterFind({ result }) {
          return result.filter((item) => item.id !== 2);
        }
      }

      await expectPage(Hidden.query(knex).orderBy('id').page(0, 4), [1, 3, 4], 5, 2);
      await expectPage(Hidden.query(knex).orderBy('id').page(0, 6), [1, 3, 4, 5], 5, 1);
    });

    it('should count the rows of a relation and the owners of a graph', async () => {
      const owner = Owner.fromJson({ id: 1 });
      const pets = () => owner.$relatedQuery('items', knex).orderBy('id');
      await expectPage(pets().page(0, 10), [1, 2, 3, 4, 5], 5, 1);
      await expectPage(pets().page(0, 2), [1, 2], 5, 2);

      const owners = () => Owner.query(knex).orderBy('pageTotalOwner.id');
      await expectPage(owners().withGraphFetched('items').page(0, 10), [1, 2], 2, 2);
      await expectPage(owners().withGraphFetched('items').page(0, 1), [1], 2, 3);

      // 6 rows of 2 owners, and an owner with 5 of them.
      const joined = () => owners().withGraphJoined('items');
      expect((await joined().page(0, 10)).total).to.be(2);
      expect((await joined().page(0, 3)).total).to.be(2);
      expect((await joined().page(1, 5)).total).to.be(2);
    });

    describe('with relations to load', () => {
      const sqls = [];
      let onCount;

      const onSql = ({ sql }) => {
        sqls.push(
          /count\(\*\)/i.test(sql) ? 'count' : /pageTotalItem/.test(sql) ? 'items' : 'page',
        );

        if (sqls.at(-1) === 'count') {
          onCount();
        }
      };

      beforeEach(() => {
        sqls.length = 0;
        onCount = () => {};
      });

      const pageOf = (queryable) =>
        Owner.query(queryable).orderBy('id').withGraphFetched('items').page(0, 1);

      it('the count should run at the same time as their queries', async () => {
        const counts = new Promise((resolve) => {
          onCount = resolve;
        });
        let timer;
        const timeout = new Promise((resolve) => {
          timer = setTimeout(resolve, 5000);
        });

        knex.on('query', onSql);

        try {
          // Loads the items after the count has started.
          const page = await pageOf(knex).modifyGraph('items', (query) =>
            query.runBefore(() => Promise.race([counts, timeout])),
          );

          expect(sqls).to.eql(['page', 'count', 'items']);
          expect(page.total).to.be(2);
          expect(page.results[0].items).to.have.length(5);
        } finally {
          clearTimeout(timer);
          knex.off('query', onSql);
        }
      });

      it('the count should wait for them in a transaction', async () => {
        await knex.transaction(async (trx) => {
          trx.on('query', onSql);
          const page = await pageOf(trx);

          expect(sqls).to.eql(['page', 'items', 'count']);
          expect(page.total).to.be(2);
        });
      });

      it('an error of either should reject', async () => {
        const errorOf = (query) =>
          query.then(
            () => null,
            (err) => err.message,
          );

        class Uncounted extends Owner {
          static QueryBuilder = class extends QueryBuilder {
            resultSize() {
              throw new Error('no count');
            }
          };
        }

        const fail = () => {
          throw new Error('no items');
        };
        const failing = (query) => query.runBefore(fail);
        const page = Uncounted.query(knex).withGraphFetched('items').page(0, 1);

        let running = 0;
        const onStart = () => ++running;
        const onEnd = () => --running;
        knex.on('query', onStart).on('query-response', onEnd);

        try {
          expect(await errorOf(pageOf(knex).modifyGraph('items', failing))).to.be('no items');
          // The count has ended too.
          expect(running).to.be(0);
        } finally {
          knex.off('query', onStart).off('query-response', onEnd);
        }

        expect(await errorOf(page.clone())).to.be('no count');
        expect(await errorOf(page.clone().modifyGraph('items', failing))).to.be('no items');
      });
    });

    it('columns of joined tables with the same name should be counted', async () => {
      const joined = () => Item.query(knex).joinRelated('owner').orderBy('pageTotalItem.id');
      const selects = [
        ['pageTotalItem.id', 'owner.id'],
        ['pageTotalItem.*', 'owner.*'],
        [ref('pageTotalItem.id'), 'owner.id'],
        ['pageTotalItem.id as a', 'owner.id as a'],
        ['pageTotalItem.id', 'owner.id', Owner.query(knex).count('id').as('owners')],
        ['pageTotalItem.id', 'owner.id', raw('1 + 1').as('two')],
      ];

      for (const select of selects) {
        const page = await joined().select(select).page(0, 2);

        expect(page.results).to.have.length(2);
        expect(page.total).to.be(5);
        expect(await joined().select(select).resultSize()).to.be(5);
      }
    });

    it('columns that are selected twice should be counted', async () => {
      const selects = [
        ['id', 'pageTotalItem.*'],
        ['pageTotalItem.*', 'id'],
        [ref('id'), 'ownerId as Id'],
        ['id', 'pageTotalItem.*', raw('1 + 1').as('two')],
      ];

      for (const select of selects) {
        const query = () => Item.query(knex).select(select);

        expect(await query().resultSize()).to.be(5);
        expect(await query().limit(1).offset(3).resultSize()).to.be(5);
      }
    });

    it('groups and distinct rows should be counted as rows', async () => {
      const groups = () => Item.query(knex).select('ownerId').groupBy('ownerId');
      queries = 0;
      expect((await groups().page(0, 10)).total).to.be(1);
      expect((await Item.query(knex).distinct('ownerId').page(0, 10)).total).to.be(1);
      expect(queries).to.be(2);
      expect((await groups().page(0, 1)).total).to.be(1);
      expect(queries).to.be(4);
    });

    it('a resultSize() of a query builder class should be asked', async () => {
      class EstimatingQueryBuilder extends QueryBuilder {
        async resultSize() {
          return 1000;
        }
      }

      class Estimated extends Item {
        static QueryBuilder = EstimatingQueryBuilder;
      }

      await expectPage(Estimated.query(knex).orderBy('id').page(1, 3), [4, 5], 1000, 1);
    });

    it('a query with resolve() should be counted', async () => {
      await expectPage(
        items()
          .resolve([{ id: 7 }])
          .page(0, 10),
        [7],
        5,
        1,
      );
    });
  });
};
