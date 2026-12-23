const expect = require('expect.js');
const { transaction } = require('../../');

// The config of knex's `transaction()`, `{ isolationLevel, readOnly }`, through
// every way objection starts a transaction.
module.exports = (session) => {
  const { Model1 } = session.models;
  const isMySql = session.isMySql();
  const isPostgres = session.isPostgres();
  const isSqlite = session.isSqlite();

  // The statements that start the transactions of `run()`.
  async function startStatements(run) {
    const statements = [];
    const onQuery = (query) => {
      if (/^(set transaction|begin)/i.test(query.sql)) {
        statements.push(query.sql);
      }
    };

    session.knex.client.on('query', onQuery);

    try {
      await run();
    } finally {
      session.knex.client.off('query', onQuery);
    }

    return statements;
  }

  // What knex sends for a transaction at the level, see knex's `begin()`.
  function expectedStart(level) {
    if (isPostgres) {
      return [`BEGIN TRANSACTION ISOLATION LEVEL ${level};`];
    } else if (isSqlite) {
      // SQLite's transactions are serializable: knex warns and leaves it out.
      return ['BEGIN;'];
    } else {
      return [`SET TRANSACTION ISOLATION LEVEL ${level};`, 'BEGIN;'];
    }
  }

  // The level of the running transaction, where the database tells it.
  async function currentLevel(trx) {
    if (isPostgres) {
      const result = await trx.raw("select current_setting('transaction_isolation') as level");
      return result.rows[0].level;
    }

    // `@@transaction_isolation` is the level of the session, not of the
    // transaction. MariaDB has no `events_transactions_current` by default.
    await trx.raw('select 1');
    const [rows] = await trx.raw(
      'select t.ISOLATION_LEVEL as level from performance_schema.events_transactions_current t ' +
        'join performance_schema.threads th on th.THREAD_ID = t.THREAD_ID ' +
        'where th.PROCESSLIST_ID = connection_id()',
    );
    return rows[0] ? rows[0].level.toLowerCase().replace('-', ' ') : null;
  }

  // knex warns on SQLite, which has no levels.
  async function withoutWarnings(run) {
    const logger = session.knex.client.logger;
    const warn = logger.warn;
    const warnings = [];
    logger.warn = (message) => warnings.push(message);

    try {
      await run();
    } finally {
      logger.warn = warn;
    }

    return warnings;
  }

  describe('transaction isolation levels', () => {
    beforeEach(() => {
      return session.populate([{ id: 1, model1Prop1: 'hello 1' }]);
    });

    const ways = [
      [
        'Model.transaction(callback, config)',
        (config) => Model1.transaction(async () => 1, config),
      ],
      [
        'Model.transaction(knex, callback, config)',
        (config) => Model1.transaction(session.knex, async () => 1, config),
      ],
      [
        'transaction(Model, callback, config)',
        (config) => transaction(Model1, async () => 1, config),
      ],
      [
        'transaction(knex, callback, config)',
        (config) => transaction(session.knex, async () => 1, config),
      ],
      [
        'Model.startTransaction(config)',
        async (config) => (await Model1.startTransaction(config)).commit(),
      ],
      [
        'Model.startTransaction(knex, config)',
        async (config) => (await Model1.startTransaction(session.knex, config)).commit(),
      ],
      [
        'transaction.start(Model, config)',
        async (config) => (await transaction.start(Model1, config)).commit(),
      ],
      [
        '$transaction(callback, config)',
        (config) => Model1.fromJson({}).$transaction(async () => 1, config),
      ],
    ];

    for (const [name, start] of ways) {
      it(`${name} starts the transaction at the level`, async () => {
        const warnings = await withoutWarnings(async () => {
          const statements = await startStatements(() => start({ isolationLevel: 'serializable' }));
          expect(statements).to.eql(expectedStart('serializable'));
        });

        expect(warnings.length).to.equal(isSqlite ? 1 : 0);
      });
    }

    if (isPostgres || isMySql) {
      for (const level of [
        'read uncommitted',
        'read committed',
        'repeatable read',
        'serializable',
      ]) {
        it(`the transaction runs at ${level}`, async () => {
          const seen = await Model1.transaction((trx) => currentLevel(trx), {
            isolationLevel: level,
          });

          // MariaDB doesn't tell.
          if (seen !== null) {
            expect(seen).to.equal(level);
          }
        });
      }

      it('a read only transaction can read but not write', async () => {
        const rows = await Model1.transaction((trx) => Model1.query(trx), { readOnly: true });
        expect(rows.map((it) => it.id)).to.eql([1]);

        let error = null;

        try {
          await Model1.transaction((trx) => Model1.query(trx).insert({ model1Prop1: 'new' }), {
            readOnly: true,
          });
        } catch (err) {
          error = err;
        }

        expect(error.message).to.match(/read.only transaction/i);
        expect(await Model1.query().resultSize()).to.equal(1);
      });
    }

    if (isPostgres) {
      it('a transaction can take both the level and read only', async () => {
        const level = await Model1.transaction((trx) => currentLevel(trx), {
          isolationLevel: 'serializable',
          readOnly: true,
        });

        expect(level).to.equal('serializable');
      });
    }

    if (isMySql) {
      it('a transaction on MySQL rejects both the level and read only', async () => {
        let called = false;
        let error = null;

        try {
          await Model1.transaction(
            async () => {
              called = true;
            },
            { isolationLevel: 'serializable', readOnly: true },
          );
        } catch (err) {
          error = err;
        }

        expect(called).to.equal(false);
        expect(error.message).to.contain("can't take both isolationLevel and readOnly");
      });
    }

    it('a nested transaction rejects a level, as a savepoint has none', async () => {
      await Model1.transaction(async (trx) => {
        for (const nested of [
          () => Model1.transaction(trx, async () => 1, { isolationLevel: 'serializable' }),
          () => transaction(trx, async () => 1, { readOnly: true }),
          () => Model1.bindKnex(trx).transaction(async () => 1, { readOnly: false }),
          () => transaction.start(trx, { isolationLevel: 'read committed' }),
        ]) {
          let error = null;

          try {
            await nested();
          } catch (err) {
            error = err;
          }

          expect(error.message).to.contain('a transaction started in a transaction is a savepoint');
        }

        // A nested transaction without a level still works.
        expect(await Model1.transaction(trx, async () => 2)).to.equal(2);
      });
    });

    it('rejects a config that is no object, and a level knex has not', async () => {
      for (const [config, message] of [
        ['serializable', 'the config must be an object'],
        [{ isolationLevel: 'bogus' }, 'Invalid isolationLevel'],
      ]) {
        let error = null;
        const promise = Model1.transaction(async () => 1, config);

        try {
          await promise;
        } catch (err) {
          error = err;
        }

        expect(error.message).to.contain(message);
      }
    });

    it("rejects 'snapshot', which only SQL Server has", async () => {
      let error = null;

      try {
        await transaction.start(Model1, { isolationLevel: 'snapshot' });
      } catch (err) {
        error = err;
      }

      expect(error.message).to.contain("'snapshot' is only on SQL Server");
    });
  });
};
