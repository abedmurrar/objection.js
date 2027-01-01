const fc = require('fast-check');
const expect = require('expect.js');
const { Model, ref } = require('../../../');

// The methods of a query can be called in any order, apart from those whose order means
// something, like two `orderBy()` calls. Each run takes random calls, makes the query
// several times with the calls in another order, and compares what it gives.
//
// CALL_ORDER_RUNS sets the number of runs per property (60 by default), and CALL_ORDER_SEED
// the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.CALL_ORDER_SEED || 4242);
const RUNS = Number(process.env.CALL_ORDER_RUNS || 60);

module.exports = (session) => {
  describe('the order of the calls of a query', function () {
    const knex = session.knex;
    this.timeout(120000);

    class Base extends Model {
      static filters = {
        cheap: (query, max) => query.where(`${query.tableRef()}.price`, '<=', max),
      };
    }

    class Owner extends Base {
      static tableName = 'co_owners';
      static relationMappings = () => ({
        items: {
          relation: Model.HasManyRelation,
          modelClass: Item,
          join: { from: 'co_owners.id', to: 'co_items.ownerId' },
        },
        liked: {
          relation: Model.ManyToManyRelation,
          modelClass: Item,
          join: {
            from: 'co_owners.id',
            through: { from: 'co_likes.ownerId', to: 'co_likes.itemId', extra: ['stars'] },
            to: 'co_items.id',
          },
        },
      });
    }

    class Item extends Base {
      static tableName = 'co_items';
      static modifiers = {
        // With parentheses, as `modify()` adds the conditions of a modifier as they are.
        fewStock: (query) =>
          query.where((group) =>
            group.where('co_items.stock', '<', 4).orWhereNull('co_items.stock'),
          ),
      };
      static relationMappings = () => ({
        owner: {
          relation: Model.BelongsToOneRelation,
          modelClass: Owner,
          join: { from: 'co_items.ownerId', to: 'co_owners.id' },
        },
      });
    }

    class SortedItem extends Item {
      static orderPagesById = true;
    }

    const TABLES = ['co_likes', 'co_items', 'co_owners'];

    before(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('co_owners', (table) => {
        table.integer('id').primary();
        table.string('name', 10);
        table.integer('price');
      });
      await knex.schema.createTable('co_items', (table) => {
        table.integer('id').primary();
        table.integer('ownerId');
        table.string('name', 10);
        table.integer('price');
        table.integer('stock');
      });
      await knex.schema.createTable('co_likes', (table) => {
        table.integer('ownerId');
        table.integer('itemId');
        table.integer('stars');
      });

      const ids = Array.from({ length: 24 }, (_, i) => i + 1);
      await knex('co_owners').insert([1, 2, 3].map((id) => ({ id, name: `o${id}`, price: id })));
      await knex('co_items').insert(
        ids.map((id) => ({
          id,
          ownerId: (id % 3) + 1,
          name: `n${id % 4}`,
          price: id % 5,
          stock: id % 6 === 0 ? null : id % 6,
        })),
      );
      await knex('co_likes').insert(
        ids.map((id) => ({ ownerId: ((id + 1) % 3) + 1, itemId: id, stars: id % 4 })),
      );
    });

    after(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    // The queries that the calls are for.
    const roots = {
      query: (trx) => Item.query(trx),
      'query, pages sorted by id': (trx) => SortedItem.query(trx),
      '$relatedQuery(items)': (trx) => Owner.fromJson({ id: 2 }).$relatedQuery('items', trx),
      '$relatedQuery(liked)': (trx) => Owner.fromJson({ id: 2 }).$relatedQuery('liked', trx),
      'relatedQuery(items)': (trx) => Owner.relatedQuery('items', trx).for([1, 2]),
      'relatedQuery(liked)': (trx) => Owner.relatedQuery('liked', trx).for([1, 2]),
    };

    const conditions = {
      where: (query) => query.where('co_items.price', '>', 0),
      whereNot: (query) => query.whereNot('co_items.name', 'n3'),
      whereIn: (query) => query.whereIn('co_items.ownerId', [2, 3]),
      whereGroup: (query) =>
        query.where((group) => group.where('co_items.price', 1).orWhere('co_items.stock', '>', 1)),
      whereRef: (query) => query.where('co_items.id', '>', ref('co_items.price')),
      modify: (query) => query.modify('fewStock'),
      filters: (query) => query.filters({ cheap: 3 }),
      onBuild: (query) => query.onBuild((builder) => void builder.where('co_items.id', '<', 23)),
      joinRelated: (query) => query.joinRelated('owner'),
      whereJoined: (query) => query.where('owner.name', '!=', 'o3'),
    };

    const reads = {
      select: (query) => query.select('co_items.id', 'co_items.price'),
      selectName: (query) => query.select('co_items.name'),
      withGraphFetched: (query) => query.withGraphFetched('owner'),
      modifyGraph: (query) => query.modifyGraph('owner', (owner) => owner.select('name')),
      allowGraph: (query) => query.allowGraph('owner'),
      runAfter: (query) => query.runAfter((result) => result),
      orderByPrice: (query) => query.orderBy('co_items.price', 'desc'),
      orderByStock: (query) => query.orderBy('co_items.stock', 'asc', 'last'),
      orderByName: (query) => query.orderBy([{ column: 'co_items.name', order: 'desc' }]),
    };

    // At most one of these.
    const readEnds = {
      none: [],
      limit: [(query) => query.limit(5)],
      'limit and offset': [(query) => query.limit(5), (query) => query.offset(2)],
      page: [(query) => query.page(1, 4)],
      range: [(query) => query.range(2, 6)],
      cursorPage: [(query) => query.cursorPage(4)],
      'cursorPage after': [(query, after) => query.cursorPage(4, after)],
      first: [(query) => query.first()],
      findById: [(query) => query.findById(7)],
      findByIds: [(query) => query.findByIds([2, 7, 8, 9])],
    };

    const verbs = {
      patch: (query) => query.patch({ name: 'new' }),
      update: (query) => query.update({ name: 'new', price: 9 }),
      // The joined tables have these columns too.
      increment: (query) => query.increment({ price: 3, ownerId: 1 }),
      delete: (query) => query.delete(),
    };

    const writeEnds = {
      none: [],
      findById: [(query) => query.findById(7)],
      'orderBy and limit': [
        (query) => query.orderBy('co_items.id', 'desc'),
        (query) => query.limit(3),
      ],
    };

    // A condition on the joined table needs the join.
    const withJoin = (names) =>
      names.includes('whereJoined') && !names.includes('joinRelated')
        ? [...names, 'joinRelated']
        : names;

    // The calls in another order for each number. Those of `kept` stay in their order.
    function shuffled(calls, kept, number) {
      let state = number;
      const order = calls.map((call) => {
        state = (Math.imul(state ^ 0x5bd1e995, 1664525) + 1013904223) >>> 0;
        return { call, at: state };
      });
      const result = order.sort((a, b) => a.at - b.at).map((it) => it.call);
      const inOrder = calls.filter((call) => kept.includes(call));
      return result.map((call) => (kept.includes(call) ? inOrder.shift() : call));
    }

    const plain = (value) => JSON.parse(JSON.stringify(value ?? null));

    // What a query gives, or the kind of its error, whose message can have the SQL.
    async function outcomeOf(run) {
      try {
        return plain(await run());
      } catch (err) {
        return `error: ${err.constructor.name} ${err.nativeError?.message ?? err.message}`;
      }
    }

    const failed = (outcome) => typeof outcome === 'string' && outcome.startsWith('error: ');
    const numbers = fc.array(fc.integer({ min: 1, max: 1e9 }), { minLength: 3, maxLength: 3 });

    it('should find the same rows', async () => {
      const errors = new Set();
      const names = [...Object.keys(conditions), ...Object.keys(reads)];

      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(...Object.keys(roots)),
          fc.subarray(names, { maxLength: 7 }),
          fc.constantFrom(...Object.keys(readEnds)),
          numbers,
          async (root, picked, end, orders) => {
            const all = { ...conditions, ...reads };
            const isCursor = end.startsWith('cursorPage');
            // Rows with the same values have an order of their own in each database, so the
            // ids end the sort. `cursorPage()` and the class that sorts its pages add them.
            const addsIds = isCursor || (root.includes('sorted') && /page|range/.test(end));
            const byId = (query) => query.orderBy('co_items.id');
            // `cursorPage()` needs the sort columns in the rows.
            const names = isCursor ? picked.filter((name) => !/^select/.test(name)) : picked;
            const calls = withJoin(names).map((name) => all[name]);

            if (!addsIds) {
              calls.push(byId);
            }

            const sorts = calls.filter((call) => call === byId || /orderBy/.test(String(call)));
            const build = (list, after) =>
              list.reduce((query, call) => call(query, after), roots[root](knex));
            let after;

            if (end === 'cursorPage after') {
              const first = await outcomeOf(() => build([...calls, readEnds.cursorPage[0]]));
              after = first.next ?? undefined;
            }

            calls.push(...readEnds[end]);
            const wanted = await outcomeOf(() => build(calls, after));
            const size = isCursor ? null : await outcomeOf(() => build(calls, after).resultSize());

            if (failed(wanted)) {
              errors.add(wanted);
            }

            for (const number of orders) {
              const list = shuffled(calls, sorts, number);
              const what = `${root}: ${list.map(String).join(' | ')}`;
              const found = await outcomeOf(() => build(list, after));
              expect({ what, found }).to.eql({ what, found: wanted });

              if (!isCursor) {
                const found = await outcomeOf(() => build(list, after).resultSize());
                expect({ what, size: found }).to.eql({ what, size });
              }
            }
          },
        ),
        { numRuns: RUNS, seed: SEED },
      );

      // A query that fails in the same way in every order is a bug too.
      expect([...errors]).to.eql([]);
    });

    it('should write the same rows', async () => {
      const errors = new Set();
      const rollback = new Error('rollback');

      async function written(list, root) {
        let outcome;

        await knex
          .transaction(async (trx) => {
            const count = await outcomeOf(() =>
              list.reduce((query, call) => call(query), roots[root](trx)),
            );
            // A failed statement ends the transaction on PostgreSQL.
            outcome = failed(count)
              ? count
              : { count, rows: plain(await trx('co_items').orderBy('id')) };
            throw rollback;
          })
          .catch((err) => {
            if (err !== rollback) {
              throw err;
            }
          });

        return outcome;
      }

      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(...Object.keys(roots)),
          fc.constantFrom(...Object.keys(verbs)),
          fc.subarray(Object.keys(conditions), { maxLength: 5 }),
          fc.constantFrom(...Object.keys(writeEnds)),
          numbers,
          async (root, verb, picked, end, orders) => {
            const calls = [
              verbs[verb],
              ...withJoin(picked).map((name) => conditions[name]),
              ...writeEnds[end],
            ];
            const wanted = await written(calls, root);

            if (failed(wanted)) {
              errors.add(wanted);
            }

            for (const number of orders) {
              const list = shuffled(calls, [], number);
              const what = `${root}: ${list.map(String).join(' | ')}`;
              expect({ what, found: await written(list, root) }).to.eql({ what, found: wanted });
            }
          },
        ),
        { numRuns: RUNS, seed: SEED },
      );

      expect([...errors]).to.eql([]);
    });
  });
};
