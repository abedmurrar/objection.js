const expect = require('expect.js');
const Knex = require('knex');
const { transaction } = require('../../');

// `immediate: true` in the config of a transaction: `BEGIN IMMEDIATE` on
// SQLite, which takes the write lock when the transaction starts.
module.exports = (session) => {
  const { Model1 } = session.models;
  const knex = session.knex;
  const isSqlite = session.isSqlite();

  async function rejection(promise) {
    try {
      await promise;
    } catch (err) {
      return err;
    }

    throw new Error('should have rejected');
  }

  // The statements that knex sends while `fn` runs.
  async function statementsOf(fn) {
    const seen = [];
    const listener = (query) => seen.push(query.sql);
    knex.on('query', listener);

    try {
      await fn();
    } finally {
      knex.off('query', listener);
    }

    return seen;
  }

  describe('immediate transactions', () => {
    if (!isSqlite) {
      it('throw on databases other than SQLite', async () => {
        const err = await rejection(Model1.transaction(() => {}, { immediate: true }));
        expect(err.message).to.match(
          /^objection\.transaction: immediate works on SQLite, not \w+\./,
        );

        const startErr = await rejection(Model1.startTransaction({ immediate: true }));
        expect(startErr.message).to.match(/immediate works on SQLite/);
      });

      it('immediate: false starts a transaction as before', async () => {
        expect(await Model1.transaction(async () => 'ran', { immediate: false })).to.equal('ran');
      });

      return;
    }

    describe('with a second connection that writes', () => {
      // A second knex on the same file: its own connection, its own lock.
      let other;

      before(async function () {
        if (session.isBetterSqlite()) {
          // The wait for the lock blocks the process, and with it the
          // transaction that holds the lock.
          this.skip();
        }

        other = Knex(knex.client.config);
        await knex.schema.dropTableIfExists('immediate_counter');
        await knex.schema.createTable('immediate_counter', (table) => {
          table.integer('id').primary();
          table.integer('count');
        });
      });

      beforeEach(async () => {
        await knex('immediate_counter').delete();
        await knex('immediate_counter').insert({ id: 1, count: 0 });
      });

      after(async () => {
        await knex.schema.dropTableIfExists('immediate_counter');
        await other?.destroy();
      });

      // Reads the count, waits, and writes the count plus one. The second one
      // starts later and writes first.
      function increments(config) {
        const increment = (db, wait) =>
          transaction(
            db,
            async (trx) => {
              const { count } = await trx('immediate_counter').where('id', 1).first();
              await new Promise((resolve) => setTimeout(resolve, wait));
              await trx('immediate_counter')
                .where('id', 1)
                .update({ count: count + 1 });
            },
            config,
          ).then(
            () => 'committed',
            (err) => err.code,
          );

        return Promise.all([increment(knex, 200), increment(other, 50)]);
      }

      async function count() {
        return (await knex('immediate_counter').where('id', 1).first()).count;
      }

      it('a deferred transaction that read first fails with SQLITE_BUSY', async () => {
        // What `immediate` is for: knex's `BEGIN` takes the write lock at the
        // first write, and the other connection wrote in between.
        expect(await increments({})).to.eql(['SQLITE_BUSY', 'committed']);
        expect(await count()).to.equal(1);
      });

      it('an immediate transaction waits for the other writer', async () => {
        expect(await increments({ immediate: true })).to.eql(['committed', 'committed']);
        expect(await count()).to.equal(2);
      });
    });

    it('sends BEGIN IMMEDIATE in every way to start a transaction', async () => {
      const statements = await statementsOf(async () => {
        await Model1.transaction((trx) => trx.raw('select 1'), { immediate: true });
        await transaction(knex, (trx) => trx.raw('select 2'), { immediate: true });
        await transaction(Model1, (Bound, trx) => trx.raw('select 3'), { immediate: true });
        await Model1.transaction((trx) => trx.raw('select 4'), { immediate: true, attempts: 2 });

        const started = await Model1.startTransaction({ immediate: true });
        await started.raw('select 5');
        await started.commit();

        const startedByKnex = await transaction.start(knex, { immediate: true });
        await startedByKnex.raw('select 6');
        await startedByKnex.rollback();
      });

      expect(statements).to.eql([
        ...['BEGIN IMMEDIATE;', 'select 1', 'COMMIT;'],
        ...['BEGIN IMMEDIATE;', 'select 2', 'COMMIT;'],
        ...['BEGIN IMMEDIATE;', 'select 3', 'COMMIT;'],
        ...['BEGIN IMMEDIATE;', 'select 4', 'COMMIT;'],
        ...['BEGIN IMMEDIATE;', 'select 5', 'COMMIT;'],
        ...['BEGIN IMMEDIATE;', 'select 6', 'ROLLBACK'],
      ]);
    });

    it('immediate: false and no immediate send BEGIN', async () => {
      const statements = await statementsOf(async () => {
        await Model1.transaction((trx) => trx.raw('select 1'), { immediate: false });
        await Model1.transaction((trx) => trx.raw('select 2'));

        const started = await Model1.startTransaction({ immediate: false });
        await started.commit();
      });

      expect(statements).to.eql([
        ...['BEGIN;', 'select 1', 'COMMIT;'],
        ...['BEGIN;', 'select 2', 'COMMIT;'],
        ...['BEGIN;', 'COMMIT;'],
      ]);
    });

    it('rolls back and runs the hooks like any transaction', async () => {
      const calls = [];
      const err = await rejection(
        Model1.transaction(
          async (trx) => {
            trx.afterRollback(() => calls.push('rolled back'));
            await Model1.query(trx).insert({ model1Prop1: 'immediate' });
            throw new Error('stop');
          },
          { immediate: true },
        ),
      );

      expect(err.message).to.equal('stop');
      expect(calls).to.eql(['rolled back']);
      expect(await Model1.query().where('model1Prop1', 'immediate')).to.eql([]);

      const started = await Model1.startTransaction({ immediate: true });
      started.afterCommit(() => calls.push('committed'));
      await Model1.query(started).insert({ model1Prop1: 'immediate' });
      await started.commit();

      expect(calls).to.eql(['rolled back', 'committed']);
      expect(await Model1.query().where('model1Prop1', 'immediate').resultSize()).to.equal(1);
      await Model1.query().where('model1Prop1', 'immediate').delete();
    });

    it('throw for a value that is not a boolean', async () => {
      for (const immediate of ['yes', 1, null]) {
        const err = await rejection(Model1.transaction(() => {}, { immediate }));
        expect(err.message).to.equal(
          `objection.transaction: immediate must be true or false, not ${immediate === null ? 'null' : typeof immediate}`,
        );
      }

      const startErr = await rejection(Model1.startTransaction({ immediate: 'yes' }));
      expect(startErr.message).to.match(/immediate must be true or false, not string/);
    });

    it('throws for a transaction in a transaction', async () => {
      const nested = await Model1.transaction((trx) =>
        rejection(transaction(trx, () => {}, { immediate: true })),
      );

      expect(nested.message).to.match(/savepoint, which can't start immediately/);
    });
  });
};
