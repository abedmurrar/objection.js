const fc = require('fast-check');
const expect = require('expect.js');
const { Model, raw, ref } = require('../../../');

// `Model.useSqlCache` with where clauses. How a clause is written depends on the
// others: an `or` in one scope puts its clauses in parentheses when there are
// more scopes, like the owner condition of a relation. So besides each clause,
// random combinations of them are compared with the same query without a cache.
//
// SQL_CACHE_FUZZ_RUNS sets the number of random queries (400 by default), and
// SQL_CACHE_FUZZ_SEED the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.SQL_CACHE_FUZZ_SEED || 4242);
const RUNS = Number(process.env.SQL_CACHE_FUZZ_RUNS || 400);

module.exports = (session) => {
  describe('Model.useSqlCache with where clauses', () => {
    const knex = session.knex;
    let compiles;
    let queries;
    let restoreCompiler;

    function defineModels(useSqlCache) {
      class Item extends Model {
        static tableName = 'scwItem';
        static useSqlCache = useSqlCache;
        static modifiers = {
          small: (query) => query.where('num', '<', 3).orWhereNull('num'),
        };
      }

      class Owner extends Model {
        static tableName = 'scwOwner';
        static useSqlCache = useSqlCache;
        static relationMappings = {
          items: {
            relation: Model.HasManyRelation,
            modelClass: Item,
            join: { from: 'scwOwner.id', to: 'scwItem.ownerId' },
          },
        };
      }

      return { Item, Owner };
    }

    const { Item: Cached } = defineModels(true);
    const { Item: Uncached, Owner: UncachedOwner } = defineModels(false);

    before(async () => {
      await knex.schema.dropTableIfExists('scwItem');
      await knex.schema.dropTableIfExists('scwOwner');
      await knex.schema.createTable('scwOwner', (table) => {
        table.integer('id').primary();
      });
      await knex.schema.createTable('scwItem', (table) => {
        table.integer('id').primary();
        table.integer('ownerId');
        table.string('name');
        table.integer('num');
      });
      await knex('scwOwner').insert([{ id: 1 }, { id: 2 }, { id: 3 }]);
      await knex('scwItem').insert(
        Array.from({ length: 24 }, (_, i) => ({
          id: i + 1,
          ownerId: (i % 3) + 1,
          name: i % 4 === 0 ? null : `n${i % 4}`,
          num: i % 7 === 0 ? null : i % 6,
        })),
      );
    });

    after(async () => {
      await knex.schema.dropTableIfExists('scwItem');
      await knex.schema.dropTableIfExists('scwOwner');
    });

    beforeEach(() => {
      compiles = 0;
      queries = [];
      const client = knex.client;
      const queryCompiler = client.queryCompiler;
      client.queryCompiler = function (...args) {
        compiles++;
        return queryCompiler.apply(this, args);
      };
      restoreCompiler = () => {
        client.queryCompiler = queryCompiler;
      };
      knex.on('query', onQuery);
    });

    afterEach(() => {
      restoreCompiler();
      knex.off('query', onQuery);
    });

    function onQuery(query) {
      queries.push({ sql: query.sql, bindings: query.bindings });
    }

    const idsOf = (rows) => rows.map((row) => row.id).sort((a, b) => a - b);

    // Every value of the rows, with its type, in any order of the rows.
    const rowsOf = (rows) =>
      [rows]
        .flat()
        .map((row) => JSON.stringify(row))
        .sort();

    // Runs the query of `build` with each of the values, which have one shape:
    // only the first run compiles it, and each finds what it finds without the
    // cache.
    async function expectCached(build, values) {
      const expected = [];

      for (const value of values) {
        expected.push(rowsOf(await build(Uncached.query(knex), value)));
      }

      await build(Cached.query(knex), values[0]);
      compiles = 0;

      for (const [i, value] of values.entries()) {
        expect(rowsOf(await build(Cached.query(knex), value))).to.eql(expected[i]);
      }

      expect(compiles).to.be(0);
    }

    it('caches where() of an object', async () => {
      await expectCached(
        (query, [name, num]) => query.where({ name, num }),
        [
          ['n1', 1],
          ['n2', 2],
          ['n3', 9],
        ],
      );
      await expectCached((query, num) => query.where({ name: null, num }), [4, 2, 0]);
      await expectCached((query, num) => query.whereNot({ name: 'n1', num }), [1, 5]);
      await expectCached((query, num) => query.where('id', 1).orWhere({ name: 'n1', num }), [1, 5]);
    });

    it('caches a null and the clauses that look for one', async () => {
      await expectCached((query, num) => query.where('name', null).where('num', num), [4, 2]);
      await expectCached((query, num) => query.whereNull('name').where('num', num), [4, 2]);
      await expectCached((query, num) => query.whereNotNull('name').where('num', num), [4, 2]);
      await expectCached((query, num) => query.where('num', num).orWhereNull('name'), [4, 2]);
      await expectCached((query, num) => query.where('num', num).orWhereNotNull('name'), [4, 2]);
    });

    it('caches whereNot(), orWhere(), whereBetween() and whereIn()', async () => {
      await expectCached((query, num) => query.whereNot('num', num), [4, 2]);
      await expectCached((query, num) => query.where('num', num).orWhere('num', '>', num), [4, 2]);
      await expectCached((query, num) => query.where('id', num).orWhereNot('num', num), [4, 2]);

      const ranges = [
        [1, 2],
        [3, 9],
        [5, 1],
      ];
      await expectCached((query, range) => query.whereBetween('num', range), ranges);
      await expectCached((query, range) => query.whereNotBetween('num', range), ranges);
      await expectCached(
        (query, range) => query.where('id', 1).orWhereBetween('num', range),
        ranges,
      );

      const lists = [
        [1, 2, 3, 4, 5, 6, 7, 8, 9],
        [2, 4, 6, 8, 10, 12, 14, 16, 18, 20],
      ];
      await expectCached((query, ids) => query.whereIn('id', ids), lists);
      await expectCached((query, ids) => query.whereNotIn('id', ids), lists);
      await expectCached((query, ids) => query.where('num', 1).orWhereIn('id', ids), lists);
      await expectCached((query, ids) => query.where('num', 1).orWhereNotIn('id', ids), lists);
    });

    it('caches a ref() of a column in every clause that takes a column', async () => {
      const num = Uncached.ref('num');
      const nums = [4, 2];
      const ranges = [
        [1, 2],
        [3, 9],
      ];
      const lists = [
        [1, 2, 3],
        [2, 4, 6],
      ];

      await expectCached((query, value) => query.where(num, value), nums);
      await expectCached((query, value) => query.where(ref('num'), value), nums);
      await expectCached((query, value) => query.where(ref('scwItem.num'), '>', value), nums);
      await expectCached((query, value) => query.where(num, null).where('id', '>', value), nums);
      await expectCached((query, value) => query.whereNot(num, value), nums);
      await expectCached((query, value) => query.where('id', 1).orWhere(num, value), nums);
      await expectCached((query, value) => query.whereNull(num).where('id', '>', value), nums);
      await expectCached((query, value) => query.where(num, value).orWhereNotNull(num), nums);
      await expectCached((query, range) => query.whereBetween(num, range), ranges);
      await expectCached((query, range) => query.whereNotBetween(num, range), ranges);
      await expectCached((query, list) => query.whereIn(num, list), lists);
      await expectCached((query, list) => query.whereNotIn(num, list), lists);
      await expectCached(
        (query, value) => query.where(num, '<', value).orderBy(num, 'desc').orderBy(ref('id')),
        nums,
      );
      await expectCached(
        (query, value) =>
          query.where(num, '<', value).select(num).max('id as top').groupBy(num, 'num'),
        nums,
      );
      await expectCached(
        (query, value) => query.alias('i').where(Uncached.ref('num'), value),
        nums,
      );
    });

    it('orders by a ref() as without the cache', async () => {
      const sorted = (Item, direction) =>
        Item.query(knex)
          .whereNotNull(Item.ref('num'))
          .orderBy(Item.ref('num'), direction)
          .orderBy(Item.ref('id'));

      for (const direction of ['asc', 'desc', 'asc', 'desc']) {
        const expected = (await sorted(Uncached, direction)).map((item) => item.id);
        expect((await sorted(Cached, direction)).map((item) => item.id)).to.eql(expected);
      }
    });

    it('caches an aggregate of a column', async () => {
      const methods = ['count', 'countDistinct', 'min', 'max', 'sum', 'sumDistinct', 'avg'];

      for (const method of [...methods, 'avgDistinct']) {
        await expectCached(
          (query, num) => query[method]('num as value').where('num', '<', num),
          [3, 5, 0],
        );
      }

      await expectCached((query, num) => query.max('num').where('num', '<', num), [3, 5]);
      await expectCached((query, num) => query.max(ref('num')).where('num', '<', num), [3, 5]);
      await expectCached(
        (query, num) => query.count('* as total').min('id as first').where('num', num),
        [3, 5],
      );
    });

    it('caches groupBy() of columns', async () => {
      const top = (query, num) => query.max('id as top').where('num', '<', num);
      const nums = [3, 5];

      await expectCached((query, num) => top(query, num).select('name').groupBy('name'), nums);
      await expectCached(
        (query, num) => top(query, num).select('ownerId').groupBy('ownerId', 'name'),
        nums,
      );
      await expectCached(
        (query, num) => top(query, num).select('num').groupBy(['num', 'name']).orderBy('top'),
        nums,
      );
    });

    it('caches a delete and a patch with these clauses', async () => {
      const { Item } = defineModels(true);
      await knex('scwItem').insert([101, 102, 103, 104].map((id) => ({ id, num: 50 })));

      expect(await Item.query(knex).patch({ num: 51 }).whereIn('id', [101, 102])).to.be(2);
      compiles = 0;
      expect(await Item.query(knex).patch({ num: 52 }).whereIn('id', [102, 103])).to.be(2);
      expect(compiles).to.be(0);

      expect(await Item.query(knex).delete().where({ id: 101, num: 51 })).to.be(1);
      compiles = 0;
      expect(await Item.query(knex).delete().where({ id: 102, num: 51 })).to.be(0);
      expect(await Item.query(knex).delete().where({ id: 102, num: 52 })).to.be(1);
      expect(compiles).to.be(0);
      expect(idsOf(await knex('scwItem').where('id', '>', 100))).to.eql([103, 104]);
      await knex('scwItem').where('id', '>', 100).delete();
    });

    it('caches the count of resultSize() and page()', async () => {
      const { Item, Owner } = defineModels(true);
      const small = (num) => Item.query(knex).where('num', '<', num);
      const totalOf = async (num) => (await Uncached.query(knex).where('num', '<', num)).length;

      // The query and its count have the same clauses, and SQL of their own.
      expect(await small(3)).to.have.length(await totalOf(3));
      expect(await small(3).resultSize()).to.be(await totalOf(3));
      compiles = 0;
      expect(await small(5)).to.have.length(await totalOf(5));
      expect(await small(5).resultSize()).to.be(await totalOf(5));
      // An order, a limit and an offset aren't in the count.
      expect(await small(4).orderBy('id').limit(2).offset(1).resultSize()).to.be(await totalOf(4));
      expect(compiles).to.be(3);

      const page = (num) => small(num).orderBy('id').page(1, 2);
      await page(3);
      compiles = 0;
      expect((await page(5)).total).to.be(await totalOf(5));
      expect(compiles).to.be(1);

      const items = (id) => Owner.fromJson({ id }).$relatedQuery('items', knex);
      expect(await items(1).resultSize()).to.be(8);
      compiles = 0;
      expect(await items(2).where('id', '<', 0).resultSize()).to.be(0);
      expect(compiles).to.be.greaterThan(0);
      compiles = 0;
      expect(await items(3).resultSize()).to.be(8);
      expect(compiles).to.be(0);
    });

    it('builds a count with a timeout or raw SQL as usual', async () => {
      const { Item } = defineModels(true);
      const counts = [
        () => Item.query(knex).timeout(10000).resultSize(),
        () => Item.query(knex).whereRaw('num < ?', [3]).resultSize(),
      ];

      for (const count of counts) {
        const total = await count();
        expect(total).to.be.greaterThan(0);
        compiles = 0;
        expect(await count()).to.be(total);
        expect(compiles).to.be.greaterThan(0);
      }
    });

    it('the same clauses in other scopes are another shape', async () => {
      const { Item, Owner } = defineModels(true);
      const uncached = { Item: Uncached, Owner: UncachedOwner };
      // The first three have the same clauses in the same order, but objection
      // writes `a and b or c`, `(a and b) and c` and `a and (b or c)`.
      const builds = [
        (models) => models.Item.query(knex).where('num', 1).where('id', '>', 3).orWhere('id', 5),
        (models) =>
          models.Item.query(knex)
            .where('num', 1)
            .where('id', '>', 3)
            .onBuild((query) => query.orWhere('id', 5)),
        (models) =>
          models.Item.query(knex)
            .where('num', 1)
            .onBuild((query) => query.where('id', '>', 3).orWhere('id', 5)),
        (models) =>
          models.Owner.fromJson({ id: 1 })
            .$relatedQuery('items', knex)
            .where('num', 1)
            .orWhere('id', 5),
      ];
      const sqls = new Set();

      for (let run = 0; run < 2; ++run) {
        for (const build of builds) {
          const expected = idsOf(await build(uncached));
          expect(idsOf(await build({ Item, Owner }))).to.eql(expected);
          sqls.add(queries.at(-1).sql);
        }
      }

      expect(sqls.size).to.be(builds.length);
      compiles = 0;
      await builds[2]({ Item, Owner });
      expect(compiles).to.be(0);
    });

    it('builds the other forms of these clauses as usual', async () => {
      const builds = [
        (query) => query.whereIn('id', []),
        (query) => query.whereNotIn('id', []),
        (query) => query.whereIn('num', [1, null]),
        (query) => query.whereIn('id', knex('scwItem').select('id').where('num', 1)),
        (query) => query.where({ num: raw('1 + ?', 1) }),
        (query) => query.where((q) => q.where('num', 1).orWhere('num', 2)),
        (query) => query.orWhere((q) => q.where('num', 1)),
        (query) => query.count({ total: 'id' }),
        (query) => query.count('id', { as: 'total' }),
        (query) => query.max(raw('num + ?', 1)),
        (query) => query.where('num', ref('id')),
        (query) => query.where(ref('num').castText(), '1'),
        (query) => query.orderBy(ref('num').castText()).orderBy('id'),
        (query) => query.select('num').groupBy(raw('num')),
        // knex leaves the name out.
        (query) => query.select('ownerId').groupBy(['ownerId'], 'name'),
      ];

      for (const build of builds) {
        const expected = rowsOf(await build(Uncached.query(knex)));
        await build(Cached.query(knex));
        compiles = 0;
        expect(rowsOf(await build(Cached.query(knex)))).to.eql(expected);
        expect(compiles).to.be.greaterThan(0);
      }
    });

    // A group of clauses is written where its first one is. The values of the first run
    // are the same in both orders, so it can't tell them apart.
    describe('a clause of another scope between the clauses of an or', () => {
      const between = {
        'findById()': (query, id) => query.findById(id),
        'findByIds()': (query, id) => query.findByIds([id]),
        'onBuild()': (query, id) => query.onBuild((it) => void it.where('id', id)),
        'whereNotInComposite() in onBuild()': (query, id) =>
          query.onBuild((it) => void it.whereNotInComposite('id', [id])),
      };
      const starts = {
        'orWhere()': (query, a, b, add) => add(query.where('num', a)).orWhere('ownerId', b),
        'whereNotInComposite()': (query, a, b, add) =>
          add(query.whereNotInComposite('num', [a])).where('ownerId', b),
      };
      const runs = {
        find: (query) => query,
        'patch()': (query) => query.patch({ name: 'new' }),
        'delete()': (query) => query.delete(),
      };

      for (const [startName, start] of Object.entries(starts)) {
        for (const [name, add] of Object.entries(between)) {
          for (const [runName, run] of Object.entries(runs)) {
            it(`${startName}, ${name}, ${runName}`, async () => {
              const { Item: Fresh } = defineModels(true);
              const results = [];

              // Gives the rows of the table after the query, and rolls it back.
              const runWith = async (Item, [a, b, id]) => {
                let result;
                queries = [];

                await knex
                  .transaction(async (trx) => {
                    const found = await start(run(Item.query(trx)), a, b, (it) => add(it, id));
                    const { sql, bindings } = queries.at(-1);
                    const rows = await trx('scwItem').orderBy('id');
                    result = { found: rowsOf(found), sql, bindings, rows };
                    throw new Error('rollback');
                  })
                  .catch((err) => expect(err.message).to.equal('rollback'));

                return result;
              };

              for (const values of [
                [2, 2, 2],
                [1, 2, 5],
                [4, 3, 11],
              ]) {
                results.push([await runWith(Fresh, values), await runWith(Uncached, values)]);
              }

              for (const [cached, uncached] of results) {
                expect(cached).to.eql(uncached);
              }
            });
          }
        }
      }
    });

    it('whereIn() does not share the shape of whereInComposite()', async () => {
      const { Item: Fresh } = defineModels(true);

      // A name that isn't a column, like one from a request.
      for (const [name, build] of [
        ['scwItem.id:', (query) => query.findByIds([1, 2])],
        ['id:not', (query) => query.whereNotInComposite('id', [1, 2])],
      ]) {
        const error = await Fresh.query(knex)
          .whereIn(name, [1, 2])
          .catch((err) => err);
        expect(error).to.be.an(Error);
        expect(rowsOf(await build(Fresh.query(knex)))).to.eql(
          rowsOf(await build(Uncached.query(knex))),
        );
      }
    });

    it('does not pad a list without useSqlCache', async () => {
      await Uncached.query(knex).whereIn('id', [1, 2, 3, 4, 5, 6, 7, 8, 9]);
      expect(queries.at(-1).bindings).to.have.length(9);
    });

    // Clauses with what `next()` picks and the values that `next.value()` gives them.
    const clauses = [
      (query, next) => query.where('num', next.value(6)),
      (query, next) => query.where('num', ['<', '>', '<>', '>='][next(4)], next.value(6)),
      (query, next) => query.where('name', [null, 'n1', 'n2'][next(3)]),
      (query, next) => query.where({ num: next.value(6), name: [null, 'n3'][next(2)] }),
      (query, next) => query.where({ name: 'n2', num: next.value(6) }),
      (query, next) => query.andWhere('id', '<', next.value(24)),
      (query, next) => query.whereNot('num', next.value(6)),
      (query, next) => query.whereNot({ num: next.value(6), name: 'n1' }),
      (query, next) => query.orWhere('num', next.value(6)),
      (query, next) => query.orWhere({ num: next.value(6), name: 'n1' }),
      (query, next) => query.orWhereNot('id', '>', next.value(24)),
      (query, next) => query[['whereNull', 'whereNotNull'][next(2)]]('name'),
      (query, next) => query[['orWhereNull', 'orWhereNotNull'][next(2)]]('num'),
      (query, next) => query.whereBetween('id', [next.value(12), 12 + next.value(12)]),
      (query, next) => query.orWhereNotBetween('id', [next.value(12), 12 + next.value(12)]),
      (query, next) => query.whereIn('id', list(next)),
      (query, next) => query.whereNotIn('id', list(next)),
      (query, next) => query.orWhereIn('id', list(next)),
      (query, next) => query.findByIds(list(next)),
      (query, next) => query.findById(1 + next.value(24)),
      (query, next) => query.whereNotInComposite('id', list(next)),
      (query, next) => query.where(ref('num'), ['<', '>', '='][next(3)], next.value(6)),
      (query, next) => query.orWhere(Uncached.ref('num'), next.value(6)),
      (query) => query.orWhere(Uncached.ref('num'), null),
      (query, next) => query.whereIn(Uncached.ref('id'), list(next)),
      (query) => query.modify('small'),
      (query, next) => query.onBuild((it) => it.where('num', '<', next.fixed)),
      (query, next) => query.onBuild((it) => it.orWhere('num', next.fixed)),
      (query, next) => query.where((it) => it.where('num', next(6)).orWhere('id', next(24))),
    ];

    // What a query can find instead of the items.
    const summaries = [
      (query) => query.count('id as total'),
      (query) => query.countDistinct('num as nums').min('id as first'),
      (query) => query.select('ownerId').max('num as top').groupBy('ownerId'),
      (query) => query.sum('num as total').select('name').groupBy('name', 'ownerId'),
    ];

    const list = (next) => Array.from({ length: 1 + next(11) }, () => 1 + next.value(24));

    // The numbers that a clause asks for, each smaller than what it gives
    // `next()`.
    const numbersArb = fc.array(fc.nat(9999), { minLength: 13, maxLength: 13 });
    const queryArb = fc.record({
      source: fc.nat(2),
      owners: numbersArb,
      fixed: fc.nat(5),
      summary: fc.option(fc.nat(summaries.length - 1), { freq: 2 }),
      steps: fc.array(fc.record({ clause: fc.nat(clauses.length - 1), numbers: numbersArb }), {
        minLength: 1,
        maxLength: 4,
      }),
    });

    // With `sameValues`, every value is 1, and the query has the same shape.
    function reader(numbers, fixed, sameValues) {
      let i = 0;
      const next = (count) => numbers[i++ % numbers.length] % count;
      next.value = (count) => {
        const value = next(count);
        return sameValues ? 1 : value;
      };
      next.fixed = sameValues ? 1 : fixed;
      return next;
    }

    // A query of an item, of the items of an owner, or of the items of a query
    // for owners, with 1 to 4 clauses, or a summary of them. With `lastInHook`,
    // a hook adds the last clause, so it's in a scope of its own.
    function buildQuery({ Item, Owner }, spec, { lastInHook, sameValues = false }) {
      const { source, owners, fixed, summary, steps } = spec;
      const next = reader(owners, fixed, sameValues);
      let query = [
        () => Item.query(knex),
        () => Owner.fromJson({ id: 1 + next.value(3) }).$relatedQuery('items', knex),
        () => Owner.relatedQuery('items', knex).for([1 + next.value(3), 1 + next.value(3)]),
      ][source]();

      for (const [i, { clause, numbers }] of steps.entries()) {
        const add = (it) => clauses[clause](it, reader(numbers, fixed, sameValues));
        query =
          lastInHook && i === steps.length - 1 ? query.onBuild((it) => void add(it)) : add(query);
      }

      return summary === null ? query : summaries[summary](query);
    }

    it('random queries find the same rows, with the SQL of their own shape', async () => {
      let shared;
      let cached = 0;
      let runs = 0;

      // Runs a query and its count, and expects what they are without a cache.
      async function expectOwnShape(spec, lastInHook) {
        const build = (models) => buildQuery(models, spec, { lastInHook });
        const uncached = { Item: Uncached, Owner: UncachedOwner };
        const expected = {
          rows: rowsOf(await build(uncached)),
          count: await build(uncached).resultSize(),
        };

        const fresh = defineModels(true);
        queries = [];
        await build(fresh);
        await build(fresh).resultSize();
        expected.queries = queries;

        // The first run can't tell values that are the same apart. The query must get its
        // own values in the right places after it too.
        const warmed = defineModels(true);
        queries = [];
        await buildQuery(warmed, spec, { lastInHook, sameValues: true });
        queries = [];
        expect({ rows: rowsOf(await build(warmed)), query: queries[0] }).to.eql({
          rows: expected.rows,
          query: expected.queries[0],
        });

        queries = [];
        compiles = 0;
        const rows = rowsOf(await build(shared));
        const count = await build(shared).resultSize();
        expect({ lastInHook, rows, count, queries }).to.eql({ lastInHook, ...expected });
      }

      await fc.assert(
        fc.asyncProperty(queryArb, async (spec) => {
          // The cache of a class keeps a limited number of shapes.
          if (runs % 500 === 0) {
            shared = defineModels(true);
          }

          // The two have the same clauses, in the same order. So the second run
          // of each would find the SQL of the other one, if they had one shape.
          for (const lastInHook of [false, true, false, true]) {
            await expectOwnShape(spec, lastInHook);
          }

          cached += compiles === 0 ? 1 : 0;
          runs++;
        }),
        { numRuns: RUNS, seed: SEED },
      );

      // Most of them have only clauses that are cached.
      expect(cached).to.be.greaterThan(runs / 2);
    });
  });
};
