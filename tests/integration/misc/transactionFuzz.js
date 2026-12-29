const { setTimeout: sleep } = require('node:timers/promises');
const fc = require('fast-check');
const expect = require('expect.js');
const Knex = require('knex');
const { Model, raw } = require('../../../');

// Random transactions that start queries, nested transactions and streams at the same
// time, some of which fail or are aborted, and that end with a commit or an error,
// also while queries still run. Each write adds a power of two of its own to a row. So
// the rows tell which writes the database has kept, and must be the ones whose queries
// resolved in a transaction that committed, once each.
//
// QUERY_FUZZ_RUNS sets the number of runs (60 by default), and QUERY_FUZZ_SEED
// the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.QUERY_FUZZ_SEED || 6060);
const RUNS = Number(process.env.QUERY_FUZZ_RUNS || 60);

const TABLE = 'random_transactions';
const ROWS = [1, 2, 3, 4];
const STOP = 'the transaction stops';

const row = fc.constantFrom(...ROWS);
// Milliseconds before the start of a query.
const delay = fc.constantFrom(0, 0, 0, 1, 3);
const how = fc.constantFrom('patch', 'graph', 'knex', 'raw', 'hook');

const add = fc.record({ type: fc.constant('add'), row, how, delay });
const read = fc.record({ type: fc.constant('read'), delay });
// On PostgreSQL, no other query can run until its loop has ended.
const stream = fc.record({ type: fc.constant('stream'), delay });
// An insert of a row that exists. PostgreSQL fails the whole transaction for it, and for
// a query that is cancelled.
const fail = fc.record({ type: fc.constant('fail'), delay });
const abort = fc.record({
  type: fc.constant('abort'),
  row,
  delay,
  after: fc.constantFrom(0, 1, 2, 5),
  slow: fc.boolean(),
});

const groupsOf = (operations, max) =>
  fc.array(fc.array(operations, { minLength: 1, maxLength: 5 }), { minLength: 1, maxLength: max });

const nestedOf = (operations) =>
  fc.record({
    type: fc.constant('nested'),
    groups: groupsOf(operations, 2),
    rollsBack: fc.boolean(),
    delay,
  });

module.exports = (session) => {
  if (session.isSqlite()) {
    return;
  }

  describe('random transactions', function () {
    this.timeout(300000);

    const endsForErrors = session.isPostgres();
    const simple = endsForErrors
      ? fc.oneof(add, add, read)
      : fc.oneof(add, add, add, read, stream, fail, abort);
    const operation = fc.oneof(
      { weight: 5, arbitrary: simple },
      { weight: 1, arbitrary: nestedOf(fc.oneof(simple, simple, nestedOf(simple))) },
    );
    const start = fc.constantFrom('objection', 'knex');

    let knex;
    let nextAmount;
    let nextId;

    class Row extends Model {
      static tableName = TABLE;

      async $beforeInsert({ transaction }) {
        const { onInsert } = this;

        if (onInsert) {
          delete this.onInsert;
          await onInsert(transaction);
        }
      }
    }

    before(async () => {
      await session.knex.schema.dropTableIfExists(TABLE);
      await session.knex.schema.createTable(TABLE, (table) => {
        table.integer('id').primary();
        table.bigInteger('n');
      });
      const { knexConfig } = session.opt;
      // PostgreSQL looks for a deadlock after a second otherwise.
      const connection = endsForErrors
        ? { ...knexConfig.connection, options: '-c deadlock_timeout=20ms' }
        : knexConfig.connection;
      knex = Knex({ ...knexConfig, connection, pool: { ...knexConfig.pool, min: 0, max: 5 } });
    });

    after(async () => {
      await knex.destroy();
      await session.knex.schema.dropTableIfExists(TABLE);
    });

    async function reset() {
      nextAmount = 1;
      nextId = 100;
      await session.knex(TABLE).delete();
      await session.knex(TABLE).insert(ROWS.map((id) => ({ id, n: 0 })));
    }

    // Gives each write its amount, and each insert its id. They stay the same when the
    // transaction runs again. The sums must stay exact numbers, so the writes after the
    // first 50 are left out.
    const numbered = (groups) =>
      groups.map((group) =>
        group
          .map((it) => {
            if (it.type === 'nested') {
              return { ...it, groups: numbered(it.groups) };
            }

            if (it.type !== 'add' && it.type !== 'abort') {
              return it;
            }

            const amount = nextAmount;
            nextAmount *= 2;
            return { ...it, amount, newId: nextId++ };
          })
          .filter((it) => it.amount === undefined || it.amount < 2 ** 50),
      );

    const addTo = (trx, kind, id, amount) => {
      switch (kind) {
        case 'graph':
          return Row.query(trx).upsertGraph({ id, n: raw('n + ?', [amount]) });
        case 'knex':
          return trx(TABLE).where({ id }).increment('n', amount);
        case 'raw':
          return trx.raw('update ?? set n = n + ? where id = ?', [TABLE, amount, id]);
        default:
          return Row.query(trx)
            .findById(id)
            .patch({ n: raw('n + ?', [amount]) });
      }
    };

    // What the queries of one transaction did. Each entry is a write: the row, the
    // amount, and whether the database must have kept it, or may have.
    const newLog = () => ({ writes: [] });

    async function write(log, { row: id, amount }, run) {
      const entry = { row: id, amount, isKept: false, maybe: false };
      log.writes.push(entry);
      await run(entry);
      entry.isKept = !entry.maybe;
    }

    async function runOperation(trx, log, it) {
      if (it.delay > 0) {
        await sleep(it.delay);
      }

      switch (it.type) {
        case 'add':
          if (it.how !== 'hook') {
            return write(log, it, () => addTo(trx, it.how, it.row, it.amount));
          }

          return Row.query(trx).insert(
            Object.assign(Row.fromJson({ id: it.newId, n: 0 }), {
              onInsert: (transaction) =>
                write(log, it, () => addTo(transaction, 'patch', it.row, it.amount)),
            }),
          );

        case 'read':
          return Row.query(trx).findByIds(ROWS);

        case 'stream':
          for await (const { id } of Row.query(trx).findByIds(ROWS).stream()) {
            expect(ROWS).to.contain(id);
          }
          return undefined;

        case 'fail': {
          const error = await Row.query(trx)
            .insert({ id: 1, n: 0 })
            .then(
              () => null,
              (err) => err,
            );

          if (error?.name !== 'UniqueViolationError') {
            throw error ?? new Error('the insert of a row that exists resolved');
          }
          return undefined;
        }

        case 'abort': {
          const reason = new Error('aborted');
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(reason), it.after);

          return write(log, it, async (entry) => {
            try {
              await Row.query(trx)
                .findById(it.row)
                .patch({ n: raw(it.slow ? 'n + ? + sleep(0.02)' : 'n + ?', [it.amount]) })
                .signal(controller.signal);
            } catch (err) {
              if (err !== reason) {
                throw err;
              }

              // The database can have run it before the cancel.
              entry.maybe = true;
            } finally {
              clearTimeout(timer);
            }
          });
        }

        default:
          return runNested(trx, log, it);
      }
    }

    async function runNested(trx, log, { groups, rollsBack }) {
      const nestedLog = newLog();

      try {
        await trx.transaction(async (nested) => {
          await runGroups(nested, nestedLog, groups);

          if (rollsBack) {
            throw new Error(STOP);
          }
        });
      } catch (err) {
        if (err.message !== STOP) {
          throw err;
        }

        return;
      }

      log.writes.push(...nestedLog.writes);
    }

    async function runGroup(trx, log, group) {
      let first = null;

      await Promise.all(
        group.map((it) =>
          runOperation(trx, log, it).catch((err) => {
            first ??= err;
          }),
        ),
      );

      if (first !== null) {
        throw first;
      }
    }

    // A savepoint also undoes what the transactions around it did after its start. So a
    // nested transaction that rolls back, or that has one that does, runs alone.
    const isAlone = (it) =>
      it.type === 'nested' && (it.rollsBack || it.groups.flat().some(isAlone));

    async function runGroups(trx, log, groups) {
      for (const group of groups) {
        const together = group.filter((it) => !isAlone(it));

        if (together.length > 0) {
          await runGroup(trx, log, together);
        }

        for (const it of group.filter(isAlone)) {
          await runNested(trx, log, it);
        }
      }
    }

    const transaction = (kind, work, config) =>
      kind === 'knex'
        ? knex.transaction(async (trx) => {
            // objection knows the transaction from its first query of a model on.
            await Row.query(trx).limit(0);
            await work(trx);
          })
        : Row.bindKnex(knex).transaction(work, config);

    // Fails when `promise` takes too long.
    async function within(milliseconds, promise) {
      const controller = new AbortController();

      try {
        return await Promise.race([
          promise,
          sleep(milliseconds, null, { signal: controller.signal }).then(() => {
            throw new Error('the transaction hangs');
          }),
        ]);
      } finally {
        controller.abort();
      }
    }

    // Compares the rows with the writes of the transactions that committed.
    async function expectRows(logs) {
      const rows = await session.knex(TABLE).whereIn('id', ROWS).orderBy('id');
      const writes = logs.flatMap((log) => log.writes);

      for (const { id, n } of rows) {
        const ofRow = writes.filter((it) => it.row === id);
        const kept = ofRow.filter((it) => it.isKept).reduce((sum, it) => sum + it.amount, 0);
        let rest = Number(n) - kept;

        const maybe = ofRow.filter((it) => it.maybe).sort((a, b) => b.amount - a.amount);

        for (const { amount } of maybe) {
          if (rest >= amount) {
            rest -= amount;
          }
        }

        if (rest !== 0) {
          throw new Error(`row ${id} has ${n}, and the writes are ${JSON.stringify(ofRow)}`);
        }
      }
    }

    const expectFreeConnections = async () => {
      // knex gives the connection back just after the transaction has settled.
      for (let i = 0; i < 100 && knex.client.pool.numUsed() > 0; ++i) {
        await sleep(10);
      }

      expect(knex.client.pool.numUsed()).to.equal(0);
    };

    it('should keep the writes that resolved, once each', async () => {
      await fc.assert(
        fc.asyncProperty(
          start,
          groupsOf(operation, 3),
          // Queries that nobody waits for before the end of the transaction.
          fc.array(simple, { maxLength: 4 }),
          fc.constantFrom('commit', 'commit', 'error'),
          async (kind, groups, unawaited, end) => {
            await reset();
            const [last, ...first] = numbered([unawaited, ...groups]);
            const log = newLog();
            let rest = [];

            const error = await within(
              20000,
              transaction(kind, async (trx) => {
                await runGroups(trx, log, first);
                rest = last.map((it) => runOperation(trx, log, it).catch((err) => err));

                if (end === 'error') {
                  throw new Error(STOP);
                }
              }).then(
                () => null,
                (err) => err,
              ),
            );

            await within(20000, Promise.all(rest));

            if (end === 'error') {
              expect(error?.message).to.equal(STOP);
            } else if (error !== null) {
              throw error;
            }

            await expectFreeConnections();
            await expectRows(end === 'error' ? [] : [log]);
          },
        ),
        { seed: SEED, numRuns: RUNS },
      );
    });

    // The rows are few, so many of them deadlock.
    it('should keep them once each when the transactions deadlock and run again', async () => {
      const parts = endsForErrors ? fc.oneof(add, add, read) : fc.oneof(add, add, add, read, fail);
      const catches = endsForErrors ? fc.constant(false) : fc.boolean();
      const work = fc.oneof(
        { weight: 6, arbitrary: parts },
        { weight: 1, arbitrary: nestedOf(parts) },
      );
      // PostgreSQL fails the queries after the deadlock with 25P02.
      const runsAgain = new Set(['ER_LOCK_DEADLOCK', 'ER_CHECKREAD', '40P01', '40001', '25P02']);
      const codeOf = (err) => err.nativeError?.code ?? err.code;
      let attempts = 0;
      let transactions = 0;

      await fc.assert(
        fc.asyncProperty(
          fc.array(
            // Whether the code catches the errors of its queries, and goes on.
            fc.record({ kind: start, groups: groupsOf(work, 3), catches }),
            { minLength: 2, maxLength: 4 },
          ),
          async (cases) => {
            await reset();

            const runCase = async ({ kind, catches, ...it }) => {
              const groups = numbered(it.groups);
              let log;

              const run = async (trx) => {
                attempts += 1;
                log = newLog();

                for (const group of groups) {
                  try {
                    await runGroups(trx, log, [group]);
                  } catch (err) {
                    if (!catches || !runsAgain.has(codeOf(err))) {
                      throw err;
                    }
                  }
                }
              };

              if (kind === 'objection') {
                await transaction(kind, run, { attempts: 50 });
                return log;
              }

              for (let attempt = 1; ; ++attempt) {
                try {
                  await transaction(kind, run);
                  return log;
                } catch (err) {
                  if (attempt === 50 || !runsAgain.has(codeOf(err))) {
                    throw err;
                  }

                  await sleep(Math.random() * 10 * attempt);
                }
              }
            };

            transactions += cases.length;
            const results = await within(60000, Promise.allSettled(cases.map(runCase)));
            const failed = results.find((it) => it.status === 'rejected');

            if (failed) {
              throw failed.reason;
            }

            const logs = results.map((it) => it.value);
            await expectFreeConnections();
            await expectRows(logs);
          },
        ),
        { seed: SEED, numRuns: RUNS },
      );

      // Without a deadlock, it would test nothing.
      expect(attempts).to.be.greaterThan(transactions);
    });
  });
};
