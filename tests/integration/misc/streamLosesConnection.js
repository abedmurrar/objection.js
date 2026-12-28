const { setTimeout: sleep } = require('node:timers/promises');
const expect = require('expect.js');
const Knex = require('knex');
const { Model, raw } = require('../../../');

// The server closes the connection of a running `stream()`, as when it restarts
// or an admin ends the connection. The loop must reject, and the pool get its
// place back.
module.exports = (session) => {
  if (session.isSqlite()) {
    return;
  }

  describe('a stream that loses its connection', () => {
    // 400 MB. What fits in the buffers of the sockets arrives also after the server has
    // closed the connection, and 4 MB did when the test was slow to close it.
    const ROWS = 4000;
    const TEXT = raw("repeat('x', 100000)").as('text');
    // True for no row, after 10 seconds.
    const SLOW = session.isPostgres() ? 'pg_sleep(10) is null' : 'sleep(10) = 2';

    class Line extends Model {
      static tableName = 'lost_line';
    }

    let knex;
    let connectionId;

    before(async () => {
      await session.knex.schema.dropTableIfExists('lost_line');
      await session.knex.schema.createTable('lost_line', (table) => {
        table.integer('id').primary();
      });
      const rows = Array.from({ length: ROWS }, (_, i) => ({ id: i + 1 }));
      await session.knex.batchInsert('lost_line', rows, 400);
    });

    after(() => session.knex.schema.dropTableIfExists('lost_line'));

    beforeEach(async () => {
      const config = session.opt.knexConfig;
      knex = Knex({
        ...config,
        pool: { ...config.pool, min: 0, max: 1 },
        acquireConnectionTimeout: 3000,
      });

      const id = session.isPostgres() ? 'pg_backend_pid()' : 'connection_id()';
      const row = await knex.first(knex.raw(`${id} as ??`, ['id']));
      connectionId = Number(row.id);
    });

    // Doesn't wait: a connection that hangs would never end.
    afterEach(() => {
      knex.destroy().catch(() => {});
    });

    const closeConnection = () =>
      session.isPostgres()
        ? session.knex.raw('select pg_terminate_backend(?)', [connectionId])
        : session.knex.raw(`kill ${connectionId}`);

    // The error that `promise` rejects with, or what it does instead.
    const outcome = (promise) =>
      Promise.race([
        promise.then(
          () => 'resolves',
          (err) => err,
        ),
        sleep(3000, 'hangs'),
      ]);

    const readLines = (db) => Line.query(db).select('id', TEXT).orderBy('id').stream();

    async function readAll(rows) {
      for await (const line of rows) {
        expect(line.id).to.be.greaterThan(1);
      }
    }

    const expectFree = async () => {
      expect(await outcome(Line.query(knex).findById(1))).to.equal('resolves');
      expect(knex.client.pool.numUsed()).to.equal(0);
    };

    it('should reject between two rows', async () => {
      const rows = readLines(knex);
      await rows.next();
      await closeConnection();

      expect(await outcome(readAll(rows))).to.be.an(Error);
      expect(await rows.next()).to.eql({ value: undefined, done: true });
      await expectFree();
    });

    it('should reject before the first row', async () => {
      const rows = Line.query(knex).whereRaw(SLOW).stream();
      const first = outcome(rows.next());
      await sleep(100);
      await closeConnection();

      expect(await first).to.be.an(Error);
      await expectFree();
    });

    it('should reject in a transaction', async () => {
      const read = knex.transaction(async (trx) => {
        const rows = readLines(trx);
        await rows.next();
        await closeConnection();
        await readAll(rows);
      });

      expect(await outcome(read)).to.be.an(Error);
      await expectFree();
    });

    it('should end when the loop stops', async () => {
      const rows = readLines(knex);
      await rows.next();
      await closeConnection();

      expect(await outcome(rows.return())).to.equal('resolves');
      await expectFree();
    });
  });
};
