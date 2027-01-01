const expect = require('expect.js');
const { Model, UniqueViolationError, raw, ref } = require('../../../');

// `Model.useSqlCache`: the compiled SQL of plain queries is cached by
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

    class Owner extends Model {
      static get tableName() {
        return 'sql_cache_items';
      }

      static get useSqlCache() {
        return true;
      }

      static get relationMappings() {
        return {
          pairs: {
            relation: Model.HasManyRelation,
            modelClass: Pair,
            join: { from: 'sql_cache_items.id', to: 'sql_cache_pairs.a' },
          },
        };
      }
    }

    // A table whose database makes the ids and has a default.
    class Row extends Model {
      static get tableName() {
        return 'sql_cache_rows';
      }

      static get useSqlCache() {
        return true;
      }

      static get jsonAttributes() {
        return ['tags'];
      }
    }

    // The rows with `ids`, in the order of the list, as the table has them.
    async function rowsOf(ids) {
      const rows = await knex('sql_cache_rows').whereIn('id', ids);
      return ids.map((id) => {
        const { name, num, tags } = rows.find((row) => row.id === id);
        return { name, num, tags };
      });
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
      await knex.schema.dropTableIfExists('sql_cache_rows');
      await knex.schema.createTable('sql_cache_rows', (table) => {
        table.increments('id');
        table.string('name');
        table.integer('num').defaultTo(5);
        table.text('tags');
      });
    });

    after(async () => {
      await knex.schema.dropTableIfExists('sql_cache_items');
      await knex.schema.dropTableIfExists('sql_cache_pairs');
      await knex.schema.dropTableIfExists('sql_cache_rows');
    });

    beforeEach(async () => {
      await knex('sql_cache_items').delete();
      await knex('sql_cache_pairs').delete();
      await knex('sql_cache_rows').delete();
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

    describe('dates', () => {
      // Without milliseconds, which a `datetime` of MySQL doesn't keep.
      const dates = [1, 2, 3, 4].map((day) => new Date(Date.UTC(2026, 0, day, 12)));
      let stamp;

      class Dated extends Model {
        static tableName = 'sql_cache_dates';
        static useSqlCache = true;

        $beforeInsert() {
          this.changedAt = stamp;
        }

        $beforeUpdate() {
          this.changedAt = stamp;
        }
      }

      before(async () => {
        await knex.schema.dropTableIfExists('sql_cache_dates');
        await knex.schema.createTable('sql_cache_dates', (table) => {
          table.increments('id');
          table.string('name');
          table.dateTime('changedAt');
        });
      });

      after(() => knex.schema.dropTableIfExists('sql_cache_dates'));

      const stored = async () =>
        (await knex('sql_cache_dates').orderBy('id')).map(({ name, changedAt }) => [
          name,
          new Date(changedAt).getTime(),
        ]);

      it('inserts and patches with a date should run the cached SQL with the new dates', async () => {
        const insert = async ([name, date]) => {
          stamp = date;
          return (await Dated.query(knex).insert({ name })).name;
        };

        await expectRuns(
          insert,
          [
            [['b', dates[1]], 'b'],
            [['c', dates[2]], 'c'],
          ],
          { cached: true, warmUp: ['a', dates[0]] },
        );

        expect(await stored()).to.eql([
          ['a', dates[0].getTime()],
          ['b', dates[1].getTime()],
          ['c', dates[2].getTime()],
        ]);

        const ids = await knex('sql_cache_dates').orderBy('id').pluck('id');
        const patch = async ([i, name, date]) => {
          stamp = date;
          return Dated.query(knex).findById(ids[i]).patch({ name });
        };

        await expectRuns(
          patch,
          [
            [[1, 'y', dates[2]], 1],
            [[2, 'z', dates[3]], 1],
          ],
          { cached: true, warmUp: [0, 'x', dates[1]] },
        );

        expect(await stored()).to.eql([
          ['x', dates[1].getTime()],
          ['y', dates[2].getTime()],
          ['z', dates[3].getTime()],
        ]);
      });
    });

    it('a write with SQL should convert its row as often as without the cache', async () => {
      const counts = [];

      for (const cached of [false, true]) {
        let count = 0;

        class Counted extends Row {
          static get useSqlCache() {
            return cached;
          }

          $formatDatabaseJson(json) {
            ++count;
            return super.$formatDatabaseJson(json);
          }
        }

        const { id } = await Counted.query(knex).insert({ num: 1, name: raw('?', ['r']) });
        counts.push(count);
        count = 0;

        await Counted.query(knex)
          .findById(id)
          .patch({ num: 2, name: raw('upper(name)') });
        counts.push(count);
        expect(await rowsOf([id])).to.eql([{ name: 'R', num: 2, tags: null }]);
      }

      const [insert, patch, cachedInsert, cachedPatch] = counts;
      expect([cachedInsert, cachedPatch]).to.eql([insert, patch]);
    });

    it('a patch of a value that changes the SQL should not be cached', async () => {
      for (const patch of [{ name: raw('?', ['r']) }, { name: Item.raw('upper(name)') }]) {
        await expectRuns(async (id) => Item.query(knex).patch(patch).findById(id), [[1, 1]], {
          cached: false,
        });
      }

      expect(await knex('sql_cache_items').where('id', 1).first('name')).to.eql({ name: 'R' });
    });

    it('a patch with a null should be cached, as another shape than a value', async () => {
      // A class of its own, whose cache has no patch of a name yet.
      class Named extends Item {}

      await expectRuns(
        async ([id, name]) => Named.query(knex).patch({ name }).findById(id),
        [
          [[1, null], 1],
          [[2, null], 1],
        ],
        { cached: true, warmUp: [3, null] },
      );

      compiles = 0;
      await Named.query(knex).patch({ name: 'x' }).findById(3);
      expect(compiles).to.be.greaterThan(0);
      expect(await knex('sql_cache_items').orderBy('id').pluck('name')).to.eql([null, null, 'x']);
    });

    it('insert() of one row should run the cached SQL with the new values', async () => {
      const ids = [];

      await expectRuns(
        async ([name, num]) => {
          const row = await Row.query(knex).insert({ name, num });
          ids.push(row.id);
          return { name: row.name, num: row.num };
        },
        [
          [['x', 1], { name: 'x', num: 1 }],
          [['y', 2], { name: 'y', num: 2 }],
          [['x', 1], { name: 'x', num: 1 }],
        ],
        { cached: true, warmUp: ['w', 0] },
      );

      // knex sorts the columns of an insert.
      expect(queries.at(-1).bindings).to.eql(['x', 1]);
      expect(new Set(ids).size).to.equal(4);
      expect(await rowsOf(ids)).to.eql([
        { name: 'w', num: 0, tags: null },
        { name: 'x', num: 1, tags: null },
        { name: 'y', num: 2, tags: null },
        { name: 'x', num: 1, tags: null },
      ]);
    });

    it('inserts of the same columns in another order should share a shape', async () => {
      await Row.query(knex).insert({ name: 'a', num: 1, tags: null });
      compiles = 0;

      const row = await Row.query(knex).insert({ tags: null, num: 2, name: 'b' });
      expect(compiles).to.equal(0);
      expect(await rowsOf([row.id])).to.eql([{ name: 'b', num: 2, tags: null }]);
    });

    it('an insert with a null should be another shape than one with a value', async () => {
      const inserted = [];

      for (const [name, isCompiled] of [
        ['a', true],
        [null, true],
        ['b', false],
        [null, false],
      ]) {
        compiles = 0;
        inserted.push((await Row.query(knex).insert({ name, tags: ['t'] })).id);
        expect(compiles > 0).to.equal(isCompiled);
      }

      expect((await rowsOf(inserted)).map((row) => row.name)).to.eql(['a', null, 'b', null]);
    });

    it('$query().insert(), a JSON column and the columns of a $beforeInsert() hook', async () => {
      class Stamped extends Row {
        $beforeInsert() {
          this.num = 7;
        }
      }

      const ids = [];

      await expectRuns(
        async (tags) => {
          const row = await Stamped.fromJson({ name: 's', tags }).$query(knex).insert();
          ids.push(row.id);
          return row.tags;
        },
        [
          [['a'], ['a']],
          [
            ['b', { c: 1 }],
            ['b', { c: 1 }],
          ],
        ],
        { cached: true, warmUp: [] },
      );

      expect(await rowsOf(ids)).to.eql([
        { name: 's', num: 7, tags: '[]' },
        { name: 's', num: 7, tags: '["a"]' },
        { name: 's', num: 7, tags: '["b",{"c":1}]' },
      ]);
    });

    it('an insert should keep an id it is given, and get one without', async () => {
      for (let round = 1; round <= 2; ++round) {
        const id = 1000 * round;
        const given = await Row.query(knex).insert({ id, name: 'given' });
        const generated = await Row.query(knex).insert({ name: 'generated' });

        expect(given.id).to.equal(id);
        expect(generated.id).to.be.a('number');
        expect(await rowsOf([id, generated.id])).to.eql([
          { name: 'given', num: 5, tags: null },
          { name: 'generated', num: 5, tags: null },
        ]);
        await knex('sql_cache_rows').delete();
      }
    });

    describe('inserts through a relation', () => {
      class Related extends Model {
        static get tableName() {
          return 'sql_cache_items';
        }

        static get relationMappings() {
          const id = 'sql_cache_items.id';

          return {
            many: {
              relation: Model.HasManyRelation,
              modelClass: Row,
              join: { from: id, to: 'sql_cache_rows.num' },
            },
            one: {
              relation: Model.BelongsToOneRelation,
              modelClass: Row,
              join: { from: 'sql_cache_items.num', to: 'sql_cache_rows.id' },
            },
            manyToMany: {
              relation: Model.ManyToManyRelation,
              modelClass: Row,
              join: {
                from: id,
                through: {
                  from: 'sql_cache_pairs.a',
                  to: 'sql_cache_pairs.b',
                  extra: { extraName: 'name' },
                },
                to: 'sql_cache_rows.id',
              },
            },
          };
        }
      }

      // The compiled inserts of a row, without the queries of the owner and of
      // the join table.
      let rowCompiles;

      beforeEach(async () => {
        const client = knex.client;
        const queryCompiler = client.queryCompiler;
        rowCompiles = 0;
        client.queryCompiler = function (...args) {
          rowCompiles += args[0]._single.table === 'sql_cache_rows' ? 1 : 0;
          return queryCompiler.apply(this, args);
        };
        await knex('sql_cache_pairs').delete();
      });

      // Inserts a row for each of the owners 1 to 3, and returns the rows. They
      // share the SQL of a plain insert of the same columns, so the first one
      // may come from the cache too.
      async function insertRows(relation, toRow) {
        const inserted = [];

        for (const id of [1, 2, 3]) {
          rowCompiles = 0;
          inserted.push(await Related.relatedQuery(relation, knex).for(id).insert(toRow(id)));
          expect(id === 1 || rowCompiles === 0).to.equal(true);
        }

        return inserted;
      }

      it('HasManyRelation', async () => {
        const rows = await insertRows('many', (id) => ({ name: `n${id}` }));

        expect(await rowsOf(rows.map((row) => row.id))).to.eql([
          { name: 'n1', num: 1, tags: null },
          { name: 'n2', num: 2, tags: null },
          { name: 'n3', num: 3, tags: null },
        ]);

        const owner = await Related.query(knex).findById(1);
        rowCompiles = 0;
        const row = await owner.$relatedQuery('many', knex).insert({ name: 'instance' });
        expect(rowCompiles).to.equal(0);
        expect(await rowsOf([row.id])).to.eql([{ name: 'instance', num: 1, tags: null }]);
      });

      it('BelongsToOneRelation', async () => {
        const rows = await insertRows('one', (id) => ({ name: `n${id}`, tags: ['t'] }));

        expect((await rowsOf(rows.map((row) => row.id))).map((row) => row.name)).to.eql([
          'n1',
          'n2',
          'n3',
        ]);
        expect(await knex('sql_cache_items').orderBy('id').pluck('num')).to.eql(
          rows.map((row) => row.id),
        );
      });

      it('ManyToManyRelation, with an extra of the join table', async () => {
        const rows = await insertRows('manyToMany', (id) => ({
          name: `n${id}`,
          extraName: `extra${id}`,
        }));

        expect((await rowsOf(rows.map((row) => row.id))).map((row) => row.name)).to.eql([
          'n1',
          'n2',
          'n3',
        ]);
        expect(await knex('sql_cache_pairs').orderBy('a')).to.eql(
          rows.map((row, i) => ({ a: i + 1, b: row.id, name: `extra${i + 1}` })),
        );
      });

      it('a relation whose insert is a class of its own should not be cached', async () => {
        const { HasManyRelation } = Model;

        class OwnRelation extends HasManyRelation {
          insert(builder, owner) {
            const Operation = super.insert(builder, owner).constructor;
            class OwnInsert extends Operation {}
            return new OwnInsert('insert', { relation: this, owner });
          }
        }

        class OwnRelated extends Related {
          static get relationMappings() {
            const { many } = super.relationMappings;
            return { many: { ...many, relation: OwnRelation } };
          }
        }

        for (const id of [1, 2]) {
          rowCompiles = 0;
          await OwnRelated.relatedQuery('many', knex).for(id).insert({ name: 'own' });
          expect(rowCompiles).to.equal(1);
        }
      });
    });

    it('an insert with a composite id should be cached', async () => {
      await expectRuns(
        async ([a, b]) => plain(await Pair.query(knex).insert({ a, b, name: 'p' })),
        [
          [[5, 1], { a: 5, b: 1, name: 'p' }],
          [[5, 2], { a: 5, b: 2, name: 'p' }],
        ],
        { cached: true, warmUp: [5, 3] },
      );

      expect(await knex('sql_cache_pairs').where('a', 5).orderBy('b').pluck('b')).to.eql([1, 2, 3]);
    });

    it('other inserts should not be cached', async () => {
      const inserts = [
        () => Row.query(knex).insert({ name: raw('?', ['r']) }),
        () => Row.query(knex).insert([{ name: 'm' }, { name: 'n' }]),
        () => Row.query(knex).insert({ id: 50, name: 'c' }).onConflict('id').merge(),
        () => Row.query(knex).insert({ id: 50, name: 'd' }).onConflict('id').ignore(),
      ];

      for (const insert of inserts) {
        await expectRuns(async () => (await insert()) !== undefined, [[1, true]], {
          cached: false,
        });
      }

      expect(await knex('sql_cache_rows').orderBy('id').pluck('name')).to.have.length(7);
      expect(await rowsOf([50])).to.eql([{ name: 'c', num: 5, tags: null }]);
    });

    it('a cached insert should run in its transaction, and give the errors of the database', async () => {
      await Row.query(knex).insert({ id: 60, name: 'first' });

      await Row.transaction(knex, async (trx) => {
        await Row.query(trx).insert({ id: 61, name: 'second' });
        await trx.rollback();
      }).catch(() => {});

      expect(await knex('sql_cache_rows').pluck('id')).to.eql([60]);

      let error;
      await Row.query(knex)
        .insert({ id: 60, name: 'again' })
        .catch((err) => {
          error = err;
        });
      expect(error).to.be.a(UniqueViolationError);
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

    it('a null, which changes the SQL, should be another shape than a value', async () => {
      const query = (name) => Item.query(knex).where('name', name).select('id');

      for (let run = 0; run < 2; ++run) {
        expect(plain(await query(null))).to.eql([{ id: 3 }]);
        expect(queries.at(-1).bindings).to.eql([]);
        expect(plain(await query('a'))).to.eql([{ id: 1 }]);
        expect(queries.at(-1).bindings).to.eql(['a']);
        expect(plain(await query('b'))).to.eql([{ id: 2 }]);
      }
    });

    it('operations whose SQL depends on their values should not be cached', async () => {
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

    // Lists of 9 to 10 values are padded to 10, and 11 to 12 to 12.
    const ids = (n) => Array.from({ length: n }, (_, i) => i + 1);

    it('findByIds() should pad the list and cache each padded length', async () => {
      await expectRuns(
        async (n) => plain(await Item.query(knex).findByIds(ids(n)).select('id').orderBy('id')),
        [
          [9, [{ id: 1 }, { id: 2 }, { id: 3 }]],
          [10, [{ id: 1 }, { id: 2 }, { id: 3 }]],
        ],
        { cached: true },
      );

      if (session.isPostgres()) {
        // On postgres, the values are one array, `= any(?)`, and a list of any
        // length runs the SQL of the same shape.
        expect(queries.at(-1).bindings).to.eql([ids(10)]);
        compiles = 0;
        await Item.query(knex).findByIds(ids(11)).select('id').orderBy('id');
        expect(compiles).to.equal(0);
        expect(queries.at(-1).bindings).to.eql([ids(11)]);
        return;
      }

      // The last value is repeated up to the padded length.
      expect(queries.at(-1).bindings).to.eql(ids(10));
      await Item.query(knex).findByIds(ids(9));
      expect(queries.at(-1).bindings).to.eql([...ids(9), 9]);

      // 11 values are a shape of their own, padded to 12.
      compiles = 0;
      await Item.query(knex).findByIds(ids(11)).select('id').orderBy('id');
      expect(compiles).to.be.greaterThan(0);
      expect(queries.at(-1).bindings).to.eql([...ids(11), 11]);

      compiles = 0;
      await Item.query(knex).findByIds(ids(12)).select('id').orderBy('id');
      expect(compiles).to.equal(0);
    });

    it('withGraphFetched() should run the cached SQL for every number of owners in a padded length', async () => {
      const load = async (n) =>
        plain(
          (await Owner.query(knex).findByIds(ids(n)).withGraphFetched('pairs').orderBy('id')).map(
            (owner) => ({ id: owner.id, pairs: owner.pairs.map((it) => it.name).sort() }),
          ),
        );
      const expected = [
        { id: 1, pairs: ['p11', 'p12'] },
        { id: 2, pairs: [] },
        { id: 3, pairs: [] },
      ];

      // 3 owners are found, so the eager query has 3 values either way.
      await expectRuns(
        load,
        [
          [9, expected],
          [10, expected],
        ],
        { cached: true },
      );

      // Repeated values don't repeat the related rows.
      await knex('sql_cache_items').insert([
        { id: 4, name: 'd', num: 40 },
        { id: 5, name: 'e', num: 50 },
      ]);
      const owners = await Owner.query(knex).findByIds(ids(5)).withGraphFetched('pairs');
      expect(owners.flatMap((it) => it.pairs.map((pair) => pair.name)).sort()).to.eql([
        'p11',
        'p12',
      ]);
    });

    it('a whereInComposite() that the padding does not apply to should not be cached', async () => {
      // More than 512 values. On postgres they're one array, `= any(?)`, of
      // any length, which is cached.
      await expectRuns(
        async (n) => plain(await Item.query(knex).findByIds(ids(n)).select('id').orderBy('id')),
        [[513, [{ id: 1 }, { id: 2 }, { id: 3 }]]],
        { cached: session.isPostgres() },
      );
      expect(queries.at(-1).bindings).to.eql(session.isPostgres() ? [ids(513)] : ids(513));

      // Values of more than one type.
      await expectRuns(
        async (values) =>
          plain(await Item.query(knex).findByIds(values).select('id').orderBy('id')),
        [
          [
            [1, '2'],
            [{ id: 1 }, { id: 2 }],
          ],
        ],
        { cached: false },
      );

      // Two columns. On SQLite they're OR groups, which knex compiles with
      // compilers of their own, so only a compile at all is checked.
      await Pair.query(knex).findByIds([[1, 1]]);
      compiles = 0;
      expect(
        plain(
          await Pair.query(knex)
            .findByIds([[1, 2]])
            .select('name'),
        ),
      ).to.eql([{ name: 'p12' }]);
      expect(compiles).to.be.greaterThan(0);
    });

    it('a whereIn() of a model without useSqlCache should not be padded', async () => {
      await Uncached.query(knex).findByIds(ids(9));
      // On postgres, the values are one array, `= any(?)`.
      expect(queries.at(-1).bindings).to.eql(session.isPostgres() ? [ids(9)] : ids(9));
    });

    it('should emit the query events with the SQL and the new values', async () => {
      await Item.query(knex).findById(1);
      queries = [];
      await Item.query(knex).findById(2);

      expect(queries).to.have.length(1);
      expect(queries[0].bindings).to.eql([2]);
      expect(queries[0].sql).to.contain('sql_cache_items');
    });

    // Every query below differs from some other one in one argument that isn't
    // a value. Each runs on a model with an empty cache, which compiles it, and
    // on one model whose cache all of them share. If two shapes had the same
    // key, the second would get the SQL of the first.
    it('a query should never get the SQL of another shape', async () => {
      const makeItem = () =>
        class extends Model {
          static get tableName() {
            return 'sql_cache_items';
          }

          static get useSqlCache() {
            return true;
          }
        };

      const queriesOf = (M) => [
        M.query(knex).where('id', 1),
        M.query(knex).where('num', 1),
        M.query(knex).where('id', '1'),
        M.query(knex).where('id', '=', 1),
        M.query(knex).where('id', '>', 1),
        M.query(knex).where('id', '<', 1),
        M.query(knex).where('id', '>=', 1),
        M.query(knex).where('id', '<=', 1),
        M.query(knex).where('id', '<>', 1),
        M.query(knex).where('id', '!=', 1),
        M.query(knex).where('name', 'like', 'a%'),
        M.query(knex).where('name', 'not like', 'a%'),
        M.query(knex).where('name', 'LIKE', 'a%'),
        M.query(knex).where('id', 1).where('num', 10),
        M.query(knex).where('num', 10).where('id', 1),
        M.query(knex).where('id', 1).andWhere('num', 10),
        M.query(knex).where('sql_cache_items.id', 1),
        M.query(knex).where(ref('id'), 1),
        M.query(knex).where(ref('num'), 1),
        M.query(knex).where(M.ref('id'), 1),
        M.query(knex).alias('i').where(M.ref('id'), 1),
        M.query(knex).alias('j').where(M.ref('id'), 1),
        M.query(knex).orderBy(ref('id')),
        M.query(knex).orderBy(M.ref('id')),
        M.query(knex).orderBy(M.ref('id'), 'desc'),
        M.query(knex).alias('i').where('i.id', 1),
        M.query(knex).alias('j').where('j.id', 1),
        M.query(knex).alias('i').where('id', 1),
        M.query(knex).alias('j').where('id', 1),
        M.query(knex).alias('i').select('id').orderBy('id'),
        M.query(knex).alias('j').select('id').orderBy('id'),
        M.query(knex).orderBy('id'),
        M.query(knex).orderBy('num'),
        M.query(knex).orderBy('id', 'asc'),
        M.query(knex).orderBy('id', 'desc'),
        M.query(knex).orderBy('id', 'DESC'),
        M.query(knex).orderBy('id').orderBy('num'),
        M.query(knex).orderBy('num').orderBy('id'),
        M.query(knex).limit(1),
        M.query(knex).offset(1),
        M.query(knex).offset(0),
        M.query(knex).limit(1).offset(1),
        M.query(knex).limit(1).offset(0),
        M.query(knex).offset(1).limit(1),
        M.query(knex).where('id', 1).limit(1),
        M.query(knex).limit(1).where('id', 1),
        M.query(knex).first(),
        M.query(knex).first().where('id', 1),
        M.query(knex).select('id'),
        M.query(knex).select('num'),
        M.query(knex).select('id', 'num'),
        M.query(knex).select('num', 'id'),
        M.query(knex).select(['id', 'num']),
        M.query(knex).select('id').select('num'),
        M.query(knex).select('sql_cache_items.*'),
        M.query(knex).findById(1),
        M.query(knex).findById('1'),
        M.query(knex).findByIds([1]),
        M.query(knex).findByIds([1, 2]),
        M.query(knex).findByIds([1, 2, 3]),
        M.query(knex).findByIds(['1', '2']),
        M.query(knex).findByIds([1, null]),
        M.query(knex).whereInComposite('id', [1, 2]),
        M.query(knex).whereNotInComposite('id', [1, 2]),
        M.query(knex).whereInComposite('num', [1, 2]),
        M.query(knex).whereComposite('id', 1),
        M.query(knex).whereComposite(['id', 'num'], [1, 10]),
        M.query(knex).whereComposite(['num', 'id'], [10, 1]),
        M.query(knex).whereComposite(['id', 'num'], '>', [1, 10]),
        M.query(knex)
          .onBuild((query) => query.where('num', 10))
          .where('id', 1),
        M.query(knex)
          .onBuild((query) => query.where('id', 1))
          .where('num', 10),
        M.query(knex)
          .onBuild((query) => query.where('num', 10).orWhere('num', 20))
          .where('id', 1),
        M.query(knex).deleteById(1),
        M.query(knex).delete().where('id', 1),
        M.query(knex).delete().where('num', 1),
        M.query(knex).delete().where('id', '>', 1),
        M.query(knex).patch({ name: 'x' }).where('id', 1),
        M.query(knex).patch({ num: 1 }).where('id', 1),
        M.query(knex).patch({ name: 'x', num: 1 }).where('id', 1),
        M.query(knex).patch({ num: 1, name: 'x' }).where('id', 1),
        M.query(knex).patch({ name: 'x' }).where('num', 1),
        M.query(knex).patch({ name: 1 }).where('id', 1),
        M.query(knex).patch({ name: 'x' }).findById(1),
        M.query(knex).patchAndFetchById(1, { name: 'x' }),
        M.query(knex).update({ id: 1, name: 'x', num: 1 }).where('id', 1),
        M.fromJson({ id: 1 }).$query(knex).patch({ name: 'x' }),
        M.fromJson({ id: 1 }).$query(knex).patch({ num: 1 }),
        M.fromJson({ id: 1, name: 'x', num: 1 }).$query(knex).update(),
      ];

      const Shared = makeItem();
      const count = queriesOf(Shared).length;

      for (let pass = 0; pass < 2; ++pass) {
        let sharedCompiles = 0;

        for (let i = 0; i < count; ++i) {
          queries = [];
          await queriesOf(makeItem())[i];
          const expected = queries;

          queries = [];
          const before = compiles;
          await queriesOf(Shared)[i];
          sharedCompiles += compiles - before;

          expect({ i, queries }).to.eql({ i, queries: expected });
        }

        if (pass === 1) {
          // Most of the queries of the shared model came from its cache.
          expect(sharedCompiles).to.be.lessThan(count / 4);
        }
      }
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
