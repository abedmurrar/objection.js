const expect = require('expect.js');
const { transaction } = require('../../');

// `settings` in the config of a transaction: `set_config(name, value, true)`
// after `BEGIN` on PostgreSQL, for this transaction only.
module.exports = (session) => {
  const { Model1 } = session.models;
  const knex = session.knex;
  const isPostgres = session.isPostgres();

  async function rejection(promise) {
    try {
      await promise;
    } catch (err) {
      return err;
    }

    throw new Error('should have rejected');
  }

  // The value of a setting, or null when it isn't set.
  async function setting(db, name) {
    const { rows } = await db.raw('select current_setting(?, true) as value', [name]);
    return rows[0].value === '' ? null : rows[0].value;
  }

  describe('transaction settings', () => {
    if (!isPostgres) {
      it('throw on databases other than PostgreSQL', async () => {
        const err = await rejection(
          Model1.transaction(() => {}, { settings: { 'app.tenant_id': 7 } }),
        );
        expect(err.message).to.match(
          /^objection\.transaction: settings work on PostgreSQL, not \w+\./,
        );

        const startErr = await rejection(
          Model1.startTransaction({ settings: { 'app.tenant_id': 7 } }),
        );
        expect(startErr.message).to.match(/settings work on PostgreSQL/);
      });

      return;
    }

    it('last for the transaction and are bound', async () => {
      const seen = await Model1.transaction(
        async (trx) => [
          await setting(trx, 'app.tenant_id'),
          await setting(trx, 'app.user'),
          await setting(trx, 'app.admin'),
        ],
        {
          settings: { 'app.tenant_id': 7, 'app.user': "o'neil; drop table x", 'app.admin': false },
        },
      );

      expect(seen).to.eql(['7', "o'neil; drop table x", 'false']);

      // The pool has one connection in the tests, so this is the same one.
      expect(await setting(knex, 'app.tenant_id')).to.equal(null);
    });

    it('in transaction(knex, ...), transaction(Model, ...) and with attempts', async () => {
      expect(
        await transaction(knex, (trx) => setting(trx, 'app.a'), { settings: { 'app.a': 1 } }),
      ).to.equal('1');

      expect(
        await transaction(Model1, (Bound, trx) => setting(trx, 'app.b'), {
          settings: { 'app.b': 2 },
        }),
      ).to.equal('2');

      // Each attempt is a new transaction, with the settings again.
      let calls = 0;
      const seen = await Model1.transaction(
        async (trx) => {
          const value = await setting(trx, 'app.c');

          if (++calls === 1) {
            throw Object.assign(new Error('conflict'), { nativeError: { code: '40001' } });
          }

          return value;
        },
        { attempts: 2, settings: { 'app.c': 'x' } },
      );

      expect([calls, seen]).to.eql([2, 'x']);
    });

    it('startTransaction() sets them before it resolves', async () => {
      const trx = await Model1.startTransaction({ settings: { 'app.tenant_id': 9 } });

      try {
        expect(await setting(trx, 'app.tenant_id')).to.equal('9');
      } finally {
        await trx.rollback();
      }

      expect(await setting(knex, 'app.tenant_id')).to.equal(null);
    });

    it('statement_timeout stops a slow query', async () => {
      const err = await rejection(
        Model1.transaction((trx) => trx.raw('select pg_sleep(2)'), {
          settings: { statement_timeout: '50ms' },
        }),
      );

      expect(err.nativeError ? err.nativeError.code : err.code).to.equal('57014');
    });

    it('a setting that the database rejects rolls the transaction back', async () => {
      const err = await rejection(
        Model1.transaction(
          () => {
            throw new Error('the callback ran');
          },
          { settings: { statement_timeout: 'soon' } },
        ),
      );
      expect(err.message).to.match(/statement_timeout/);

      const startErr = await rejection(
        Model1.startTransaction({ settings: { statement_timeout: 'soon' } }),
      );
      expect(startErr.message).to.match(/statement_timeout/);

      // The connection went back to the pool and works.
      expect(await setting(knex, 'app.tenant_id')).to.equal(null);
    });

    it('throw for a bad value, a non-object and a savepoint', async () => {
      const bad = await rejection(Model1.transaction(() => {}, { settings: { 'app.x': null } }));
      expect(bad.message).to.equal(
        'objection.transaction: the setting app.x must be a string, a number or a boolean, not null',
      );

      const notObject = await rejection(Model1.transaction(() => {}, { settings: 'app.x=1' }));
      expect(notObject.message).to.match(/settings must be an object/);

      const nested = await Model1.transaction(async (trx) =>
        rejection(Model1.transaction(trx, () => {}, { settings: { 'app.x': 1 } })),
      );
      expect(nested.message).to.match(
        /is a savepoint, whose settings would last until the outer transaction ends/,
      );
    });
  });
};
