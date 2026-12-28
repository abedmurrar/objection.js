const { setTimeout: sleep } = require('node:timers/promises');
const expect = require('expect.js');
const Knex = require('knex');
const { Model, raw } = require('../../../');
const { resetWarnings } = require('../../../lib/utils/warning');

// A transaction has one connection, and a stream holds it until its last row. A loop
// that awaits a query of the same transaction waits forever, and objection says so.
module.exports = (session) => {
  const { knexConfig } = session.opt;

  // Each test takes 6 seconds, so once for each driver.
  if (!['mysql', 'mariadb10', 'postgres'].includes(knexConfig.name || knexConfig.client)) {
    return;
  }

  describe('a query that waits for a stream of its transaction', () => {
    const TABLE = 'behind_stream';
    // 100 MB, more than what fits in the buffers of the sockets.
    const ROWS = 1000;
    const TEXT = raw("repeat('x', 100000)").as('text');

    class AwaitedLine extends Model {
      static tableName = TABLE;
    }

    class Line extends Model {
      static tableName = TABLE;
    }

    let knex;

    before(async () => {
      await session.knex.schema.dropTableIfExists(TABLE);
      await session.knex.schema.createTable(TABLE, (table) => {
        table.integer('id').primary();
        table.integer('n');
      });
      const rows = Array.from({ length: ROWS }, (_, i) => ({ id: i + 1, n: 0 }));
      await session.knex.batchInsert(TABLE, rows, 500);
      // Without the check of the tests that fails a query that has to wait on PostgreSQL.
      knex = Knex({ ...knexConfig, pool: { min: 0, max: 2 } });
    });

    after(async () => {
      await knex.destroy();
      await session.knex.schema.dropTableIfExists(TABLE);
    });

    const readLines = (modelClass, trx) =>
      modelClass.query(trx).select('id', TEXT).orderBy('id').stream();

    const patch = (modelClass, trx, id) => modelClass.query(trx).findById(id).patch({ n: 1 });

    // The query runs when the loop ends.
    const awaitInLoop = () =>
      knex.transaction(async (trx) => {
        let query;

        for await (const { id } of readLines(AwaitedLine, trx)) {
          query = patch(AwaitedLine, trx, id).then();
          expect(await Promise.race([query, sleep(5500, 'waits')])).to.equal('waits');
          break;
        }

        expect(await query).to.equal(1);
      });

    const awaitAfterLoop = () =>
      knex.transaction(async (trx) => {
        let query = null;

        for await (const { id } of readLines(Line, trx)) {
          query ??= patch(Line, trx, 500).then();
          await sleep(100);

          if (id === 60) {
            break;
          }
        }

        expect(await query).to.equal(1);
      });

    it('should warn when the loop awaits it, and not when the loop goes on', async function () {
      this.timeout(30000);
      const warnings = [];
      const onWarning = (warning) => {
        if (warning.code === 'OBJECTION_QUERY_BEHIND_STREAM') {
          warnings.push(warning);
        }
      };

      resetWarnings();
      process.on('warning', onWarning);

      try {
        await Promise.all([awaitInLoop(), awaitAfterLoop()]);
      } finally {
        process.removeListener('warning', onWarning);
      }

      expect(warnings).to.have.length(1);
      expect(warnings[0].name).to.equal('ObjectionWarning');
      expect(warnings[0].message).to.contain('the stream() of AwaitedLine in the same transaction');
    });
  });
};
