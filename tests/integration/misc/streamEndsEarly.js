const { setTimeout: sleep } = require('node:timers/promises');
const expect = require('expect.js');
const Knex = require('knex');
const { Model } = require('../../../');

// A `stream()` that ends before its last row leaves a query that the server
// still answers. Its connection must take the next query at once: with a pool of
// one connection, or in a transaction, the next query has no other.
module.exports = (session) => {
  describe('a stream that ends early', () => {
    // 4 MB, more than what fits in the buffers of the sockets.
    const ROWS = 4000;
    // True for no row, after 3 seconds.
    const SLOW = session.isPostgres() ? 'pg_sleep(3) is null' : 'sleep(3) = 2';

    class Line extends Model {
      static tableName = 'stream_line';
    }

    let knex;

    before(async () => {
      await session.knex.schema.dropTableIfExists('stream_line');
      await session.knex.schema.createTable('stream_line', (table) => {
        table.integer('id').primary();
        table.text('text');
      });
      const rows = Array.from({ length: ROWS }, (_, i) => ({ id: i + 1, text: 'x'.repeat(1000) }));
      await session.knex.batchInsert('stream_line', rows, 400);
    });

    after(() => session.knex.schema.dropTableIfExists('stream_line'));

    beforeEach(() => {
      const config = session.opt.knexConfig;
      knex = Knex({
        ...config,
        pool: { ...config.pool, min: 0, max: 1 },
        acquireConnectionTimeout: 3000,
      });
    });

    // Doesn't wait: a connection that hangs would never end.
    afterEach(() => {
      knex.destroy().catch(() => {});
    });

    // The rows are counted in less than a second, unless the connection is busy.
    async function expectFree(trxOrKnex) {
      const count = await Promise.race([Line.query(trxOrKnex).resultSize(), sleep(1000, 'busy')]);
      expect(count).to.equal(ROWS);
    }

    async function readOne(trxOrKnex) {
      for await (const line of Line.query(trxOrKnex).orderBy('id').stream()) {
        expect(line.id).to.equal(1);
        break;
      }
    }

    async function rejection(promise) {
      try {
        await promise;
      } catch (err) {
        return err;
      }

      throw new Error('should have rejected');
    }

    it('should free its connection when the loop stops', async () => {
      await readOne(knex);
      await expectFree(knex);
    });

    it('should free the connection of its transaction when the loop stops', async () => {
      await knex.transaction(async (trx) => {
        await readOne(trx);
        await expectFree(trx);
      });
      await expectFree(knex);
    });

    // knex gives the connection of a stream back when the stream closes, and
    // again when its query settles. The second time could take it from the
    // query that got it in between, and give it to one more.
    describe('gives its connection back once', () => {
      async function expectOneAtATime(endStream) {
        const lines = Line.query(knex).orderBy('id').limit(50).stream();
        await lines.next();

        let running = 0;
        let most = 0;
        const others = Array.from({ length: 4 }, () =>
          knex.transaction(async (trx) => {
            most = Math.max(most, ++running);
            await Line.query(trx).findById(1);
            await sleep(20);
            await Line.query(trx).findById(2);
            --running;
          }),
        );

        await endStream(lines);
        await Promise.all(others);
        expect(most).to.equal(1);
      }

      it('when the loop reads every row', () =>
        expectOneAtATime(async (lines) => {
          for await (const line of lines) {
            expect(line.id).to.be.greaterThan(1);
          }
        }));

      it('when the loop stops', () => expectOneAtATime((lines) => lines.return()));
    });

    it('should free its connection when the signal is aborted between two rows', async () => {
      const controller = new AbortController();
      const reason = new Error('nobody waits');
      const read = async () => {
        for await (const _ of Line.query(knex).signal(controller.signal).stream()) {
          controller.abort(reason);
        }
      };

      expect(await rejection(read())).to.be(reason);
      await expectFree(knex);
    });

    if (!session.isSqlite()) {
      it('should leave out an error that the server sends after the loop has stopped', async () => {
        // Two rows in place of one value, for the line 3000 only.
        const TWO_ROWS =
          '(select other.id from stream_line as other where other.id <= 2 and stream_line.id = 3000)';

        for await (const line of Line.query(knex)
          .whereRaw(`${TWO_ROWS} is null`)
          .orderBy('id')
          .stream()) {
          expect(line.id).to.equal(1);
          break;
        }

        await expectFree(knex);
      });

      it('should free its connection when the signal is aborted before the first row', async () => {
        const controller = new AbortController();
        const reason = new Error('nobody waits');
        const rows = Line.query(knex).whereRaw(SLOW).signal(controller.signal).stream();
        const first = rejection(rows.next());
        await sleep(100);
        controller.abort(reason);

        expect(await first).to.be(reason);
        // The error of the cancelled query isn't the next one of the loop.
        expect(await rows.next()).to.eql({ value: undefined, done: true });
        await expectFree(knex);
      });
    }
  });
};
