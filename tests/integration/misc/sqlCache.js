const expect = require('expect.js');
const { Model, raw } = require('../../../');

// `Model.useSqlCache` (alpha): the compiled SQL of plain queries is cached by
// their shape and run with the new values.
module.exports = (session) => {
  describe('Model.useSqlCache', () => {
    const knex = session.knex;
    let compiles;
    let queries;
    let restoreCompiler;

    class Item extends Model {
      static get tableName() {
        return 'sql_cache_items';
      }

      static get useSqlCache() {
        return true;
      }
    }

    class Pair extends Model {
      static get tableName() {
        return 'sql_cache_pairs';
      }

      static get idColumn() {
        return ['a', 'b'];
      }

      static get useSqlCache() {
        return true;
      }
    }

    class Uncached extends Model {
      static get tableName() {
        return 'sql_cache_items';
      }

      // Set here, since OBJECTION_TEST_SQL_CACHE turns it on for every model.
      static get useSqlCache() {
        return false;
      }
    }

    before(async () => {
      await knex.schema.dropTableIfExists('sql_cache_items');
      await knex.schema.dropTableIfExists('sql_cache_pairs');
      await knex.schema.createTable('sql_cache_items', (table) => {
        table.integer('id').primary();
        table.string('name');
        table.integer('num');
      });
      await knex.schema.createTable('sql_cache_pairs', (table) => {
        table.integer('a');
        table.integer('b');
        table.string('name');
        table.primary(['a', 'b']);
      });
    });

    after(async () => {
      await knex.schema.dropTableIfExists('sql_cache_items');
      await knex.schema.dropTableIfExists('sql_cache_pairs');
    });

    beforeEach(async () => {
      await knex('sql_cache_items').delete();
      await knex('sql_cache_pairs').delete();
      await knex('sql_cache_items').insert([
        { id: 1, name: 'a', num: 10 },
        { id: 2, name: 'b', num: 20 },
        { id: 3, name: null, num: 30 },
      ]);
      await knex('sql_cache_pairs').insert([
        { a: 1, b: 1, name: 'p11' },
        { a: 1, b: 2, name: 'p12' },
      ]);

      // knex compiles a query with a new query compiler, which a cached query
      // doesn't need.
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

    // Runs `run` with each of the `cases` after a first run with `warmUp`,
    // which compiles the shape: the runs after it come from the cache when
    // `cached`.
    async function expectRuns(run, cases, { cached, warmUp = cases[0][0] }) {
      await run(warmUp);
      compiles = 0;

      for (const [value, expected] of cases) {
        expect(await run(value)).to.eql(expected);
      }

      if (cached) {
        expect(compiles).to.equal(0);
      } else {
        expect(compiles).to.equal(cases.length);
      }
    }

    const plain = (it) => (Array.isArray(it) ? it.map(plain) : it && { ...it });

    it('findById() should run the cached SQL with each id', async () => {
      await expectRuns(
        async (id) => plain(await Item.query(knex).findById(id)),
        [
          [1, { id: 1, name: 'a', num: 10 }],
          [2, { id: 2, name: 'b', num: 20 }],
          [99, undefined],
        ],
        { cached: true },
      );

      expect(queries.at(-1).bindings).to.eql([99]);
    });

    it('findById() of a composite id', async () => {
      await expectRuns(
        async (id) => plain(await Pair.query(knex).findById(id)),
        [
          [[1, 1], { a: 1, b: 1, name: 'p11' }],
          [[1, 2], { a: 1, b: 2, name: 'p12' }],
        ],
        { cached: true },
      );
    });

    it('where(), select(), orderBy(), limit() and offset()', async () => {
      await expectRuns(
        async ([min, limit]) =>
          plain(
            await Item.query(knex)
              .select('id', 'num')
              .where('num', '>=', min)
              .orderBy('num', 'desc')
              .limit(limit)
              .offset(0),
          ),
        [
          [
            [20, 5],
            [
              { id: 3, num: 30 },
              { id: 2, num: 20 },
            ],
          ],
          [[30, 1], [{ id: 3, num: 30 }]],
        ],
        { cached: true },
      );
    });

    it('the values should be bound in the order of the SQL, not of the calls', async () => {
      await expectRuns(
        async ([limit, name]) => plain(await Item.query(knex).limit(limit).where('name', name)),
        [
          [[5, 'a'], [{ id: 1, name: 'a', num: 10 }]],
          [[1, 'b'], [{ id: 2, name: 'b', num: 20 }]],
        ],
        { cached: true },
      );
    });

    it('first() with and without useLimitInFirst', async () => {
      class LimitItem extends Item {
        static get useLimitInFirst() {
          return true;
        }
      }

      for (const ItemClass of [Item, LimitItem]) {
        await expectRuns(
          async (num) =>
            plain(await ItemClass.query(knex).where('num', '>', num).orderBy('id').first()),
          [
            [0, { id: 1, name: 'a', num: 10 }],
            [15, { id: 2, name: 'b', num: 20 }],
          ],
          { cached: true },
        );
      }
    });

    it('deleteById() and delete() with a where', async () => {
      await expectRuns(
        async (id) => Item.query(knex).deleteById(id),
        [
          [1, 1],
          [2, 1],
          [2, 0],
        ],
        { cached: true, warmUp: 99 },
      );
      expect(await knex('sql_cache_items').pluck('id')).to.eql([3]);

      await expectRuns(async (num) => Item.query(knex).delete().where('num', num), [[30, 1]], {
        cached: true,
        warmUp: 99,
      });
    });

    it('patch() by id should run the cached SQL with the new values', async () => {
      await expectRuns(
        async ([id, name]) => Item.query(knex).patch({ name }).findById(id),
        [
          [[1, 'x'], 1],
          [[2, 'y'], 1],
          [[99, 'z'], 0],
        ],
        { cached: true, warmUp: [3, 'w'] },
      );

      // knex binds the values of the patch before the id:
      expect(queries.at(-1).bindings).to.eql(['z', 99]);
      expect(await knex('sql_cache_items').orderBy('id').pluck('name')).to.eql(['x', 'y', 'w']);
    });

    it('update() and $query().patch() should be cached too', async () => {
      await expectRuns(
        async ([id, num]) => Item.query(knex).update({ id, name: 'u', num }).where('id', id),
        [
          [[1, 11], 1],
          [[2, 22], 1],
        ],
        { cached: true, warmUp: [3, 33] },
      );

      await expectRuns(
        async ([id, num]) => Item.fromJson({ id, name: 'u', num: 0 }).$query(knex).patch({ num }),
        [
          [[1, 12], 1],
          [[2, 23], 1],
        ],
        { cached: true, warmUp: [3, 34] },
      );

      expect(await knex('sql_cache_items').orderBy('id').pluck('num')).to.eql([12, 23, 34]);
    });

    it('the columns that a $beforeUpdate() hook sets should be part of the shape', async () => {
      class Stamped extends Item {
        $beforeUpdate() {
          this.num = 7;
        }
      }

      await expectRuns(
        async ([id, name]) => Stamped.query(knex).patch({ name }).findById(id),
        [
          [[1, 'x'], 1],
          [[2, 'y'], 1],
        ],
        { cached: true, warmUp: [3, 'w'] },
      );

      expect(queries.at(-1).bindings).to.eql(['y', 7, 2]);
      expect(await knex('sql_cache_items').orderBy('id').pluck('num')).to.eql([7, 7, 7]);
    });

    it('a patch of a value that changes the SQL should not be cached', async () => {
      for (const patch of [
        { name: null },
        { name: raw('?', ['r']) },
        { name: Item.raw('upper(name)') },
      ]) {
        await expectRuns(async (id) => Item.query(knex).patch(patch).findById(id), [[1, 1]], {
          cached: false,
        });
      }

      expect(await knex('sql_cache_items').where('id', 1).first('name')).to.eql({ name: 'R' });
    });

    it('a query in a transaction should run in the transaction', async () => {
      await Item.query(knex).findById(1);

      await Item.transaction(knex, async (trx) => {
        compiles = 0;
        expect(plain(await Item.query(trx).findById(2))).to.eql({ id: 2, name: 'b', num: 20 });
        await Item.query(trx).deleteById(2);
        expect(await Item.query(trx).findById(2)).to.equal(undefined);
        await trx.rollback();
      }).catch(() => {});

      expect(plain(await Item.query(knex).findById(2))).to.eql({ id: 2, name: 'b', num: 20 });
    });

    it('a value that changes the SQL should not be cached', async () => {
      await expectRuns(
        async (name) => plain(await Item.query(knex).where('name', name).select('id')),
        [
          [null, [{ id: 3 }]],
          [null, [{ id: 3 }]],
        ],
        { cached: false },
      );

      // A string after null in the same shape is compiled too.
      compiles = 0;
      expect(plain(await Item.query(knex).where('name', 'a').select('id'))).to.eql([{ id: 1 }]);
    });

    it('operations whose SQL depends on their values should not be cached', async () => {
      await expectRuns(
        async (ids) => plain(await Item.query(knex).whereIn('id', ids).select('id').orderBy('id')),
        [
          [[1], [{ id: 1 }]],
          [
            [1, 2],
            [{ id: 1 }, { id: 2 }],
          ],
        ],
        { cached: false },
      );

      await expectRuns(
        async (num) =>
          plain(
            await Item.query(knex)
              .where(raw('?? > ?', ['num', num]))
              .select('id'),
          ),
        [[25, [{ id: 3 }]]],
        { cached: false },
      );

      await expectRuns(
        async (name) =>
          plain(await Item.query(knex).where('name', name).orWhere('id', 3).select('id')),
        [['a', [{ id: 1 }, { id: 3 }]]],
        { cached: false },
      );
    });

    it('an onBuild() hook that adds a where clause should be part of the shape', async () => {
      const query = (num, withHook) =>
        Item.query(knex)
          .where('num', '>=', num)
          .onBuild((builder) => {
            if (withHook) {
              builder.where('name', 'b');
            }
          })
          .select('id');

      expect(plain(await query(10, false))).to.eql([{ id: 1 }, { id: 2 }, { id: 3 }]);
      expect(plain(await query(10, true))).to.eql([{ id: 2 }]);
      expect(plain(await query(10, false))).to.eql([{ id: 1 }, { id: 2 }, { id: 3 }]);
    });

    it('an alias should be part of the shape', async () => {
      expect(plain(await Item.query(knex).findById(1).select('id'))).to.eql({ id: 1 });
      expect(plain(await Item.query(knex).alias('i').findById(1).select('i.id'))).to.eql({
        id: 1,
      });
    });

    it('should emit the query events with the SQL and the new values', async () => {
      await Item.query(knex).findById(1);
      queries = [];
      await Item.query(knex).findById(2);

      expect(queries).to.have.length(1);
      expect(queries[0].bindings).to.eql([2]);
      expect(queries[0].sql).to.contain('sql_cache_items');
    });

    it('should not be used without useSqlCache', async () => {
      await expectRuns(
        async (id) => plain(await Uncached.query(knex).findById(id)),
        [
          [1, { id: 1, name: 'a', num: 10 }],
          [2, { id: 2, name: 'b', num: 20 }],
        ],
        { cached: false },
      );
    });
  });
};
