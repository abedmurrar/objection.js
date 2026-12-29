const { setTimeout: sleep } = require('node:timers/promises');
const expect = require('expect.js');
const { transaction } = require('../../');

// `attempts` in the config of a transaction: the callback runs again after a
// deadlock or a serialization failure, up to `attempts` times in all.
module.exports = (session) => {
  const { Model1 } = session.models;
  const isMySql = session.isMySql();
  const isPostgres = session.isPostgres();

  // A promise and its resolve function.
  function signal() {
    let resolve;
    const promise = new Promise((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  // An error like the ones objection throws for a deadlock: a DBError with
  // the driver's error in `nativeError`.
  function conflictError(code) {
    return Object.assign(new Error(`conflict ${code}`), { nativeError: { code } });
  }

  async function rejection(promise) {
    try {
      await promise;
    } catch (err) {
      return err;
    }

    throw new Error('should have rejected');
  }

  describe('transaction attempts', () => {
    beforeEach(() => {
      return session.populate([
        { id: 1, model1Prop1: 'one' },
        { id: 2, model1Prop1: 'two' },
      ]);
    });

    if (isMySql || isPostgres) {
      // Two transactions that lock rows 1 and 2 in opposite order, each waiting
      // until the other has its first row: a deadlock. The database fails one.
      const patch = (trx, id, name) => Model1.query(trx).findById(id).patch({ model1Prop1: name });

      const deadlock = async (config, patchSecond = patch) => {
        const runs = { a: 0, b: 0 };
        const firstLocks = [signal(), signal()];

        const work = (name, first, second, mine, theirs) => async (trx) => {
          runs[name] += 1;
          await patch(trx, first, name);

          if (runs[name] === 1) {
            mine.resolve();
            await theirs.promise;
          }

          await patchSecond(trx, second, name);
          return name;
        };

        const results = await Promise.allSettled([
          Model1.transaction(work('a', 1, 2, firstLocks[0], firstLocks[1]), config),
          Model1.transaction(work('b', 2, 1, firstLocks[1], firstLocks[0]), config),
        ]);

        return { runs, results };
      };

      it('without attempts, a deadlock fails one of the transactions', async () => {
        const { runs, results } = await deadlock(undefined);
        const failed = results.filter((result) => result.status === 'rejected');

        expect(failed).to.have.length(1);
        const err = failed[0].reason;
        expect(err.nativeError.code).to.equal(isMySql ? 'ER_LOCK_DEADLOCK' : '40P01');
        expect(runs).to.eql({ a: 1, b: 1 });
      });

      it('with attempts, the failed transaction runs again and both commit', async () => {
        const { runs, results } = await deadlock({ attempts: 3 });

        expect(results.map((result) => result.status)).to.eql(['fulfilled', 'fulfilled']);
        expect(results.map((result) => result.value)).to.eql(['a', 'b']);
        // One of them ran twice.
        expect(runs.a + runs.b).to.equal(3);

        // The one that ran again wrote both rows last.
        const again = runs.a === 2 ? 'a' : 'b';
        const rows = await Model1.query().whereIn('id', [1, 2]).orderBy('id');
        expect(rows.map((row) => row.model1Prop1)).to.eql([again, again]);
      });

      const expectBothCommitted = async ({ runs, results }) => {
        expect(results.map((result) => result.reason)).to.eql([undefined, undefined]);
        expect(runs.a + runs.b).to.equal(3);

        const again = runs.a === 2 ? 'a' : 'b';
        const rows = await Model1.query().whereIn('id', [1, 2]).orderBy('id');
        expect(rows.map((row) => row.model1Prop1)).to.eql([again, again]);
      };

      it('with attempts, it runs again when the error of another query comes first', async () => {
        // The deadlock is in a nested transaction, which rejects once its savepoint has
        // rolled back. PostgreSQL has failed the query of the outer one before that.
        const result = await deadlock({ attempts: 3 }, (trx, id, name) =>
          Promise.all([
            trx.transaction((nested) => patch(nested, id, name)),
            sleep(100).then(() => Model1.query(trx).findById(id)),
          ]),
        );

        await expectBothCommitted(result);
      });

      it('with attempts, it runs again when the code caught the deadlock', async () => {
        const result = await deadlock({ attempts: 3 }, (trx, id, name) =>
          patch(trx, id, name).catch(() => {}),
        );

        await expectBothCommitted(result);
      });

      it('with isolationLevel and attempts, the level still reaches the database', async () => {
        const statements = [];
        const onQuery = (query) => {
          if (/^(set transaction|begin)/i.test(query.sql)) {
            statements.push(query.sql);
          }
        };

        session.knex.client.on('query', onQuery);

        try {
          await Model1.transaction(async () => 1, {
            isolationLevel: 'serializable',
            attempts: 2,
          });
        } finally {
          session.knex.client.off('query', onQuery);
        }

        expect(statements.join(' ')).to.match(/ISOLATION LEVEL serializable/);
      });
    }

    if (isMySql) {
      // MariaDB with `innodb_snapshot_isolation`, the default since 11.6.2, fails
      // the write of a row that another transaction changed after the first read
      // of this one. MySQL and older versions of MariaDB write it.
      it('with attempts, a transaction that writes a changed row runs again', async () => {
        const [variables] = await session.knex.raw(
          "show variables like 'innodb_snapshot_isolation'",
        );
        const failsWrite = variables.some((row) => Object.values(row)[1] === 'ON');

        if (session.opt.knexConfig.name === 'mariadb13') {
          // So that one of the servers really fails the write.
          expect(failsWrite).to.equal(true);
        }

        let runs = 0;
        let others = 0;

        const work = async (trx) => {
          runs += 1;
          await Model1.query(trx).findById(1);

          if (runs === 1) {
            // Commits on another connection.
            await Model1.query()
              .findById(1)
              .patch({ model1Prop1: `other ${++others}` });
          }

          await Model1.query(trx).findById(1).patch({ model1Prop2: runs });
        };

        if (failsWrite) {
          const err = await rejection(Model1.transaction(work));
          expect(err.nativeError.code).to.equal('ER_CHECKREAD');
          expect(runs).to.equal(1);
          runs = 0;
        }

        await Model1.transaction(work, { attempts: 2 });
        expect(runs).to.equal(failsWrite ? 2 : 1);

        const row = await Model1.query().findById(1);
        expect([row.model1Prop1, row.model1Prop2]).to.eql([`other ${others}`, runs]);
      });
    }

    if (isPostgres) {
      // Write skew: each reads the row the other writes. Postgres fails one of
      // two serializable transactions like these with 40001.
      const writeSkew = async (config) => {
        const runs = { a: 0, b: 0 };
        const reads = [signal(), signal()];

        const work = (name, read, write, mine, theirs) => async (trx) => {
          runs[name] += 1;
          await Model1.query(trx).findById(read);

          if (runs[name] === 1) {
            mine.resolve();
            await theirs.promise;
          }

          await Model1.query(trx).findById(write).patch({ model1Prop1: name });
          return name;
        };

        const level = { isolationLevel: 'serializable', ...config };
        const results = await Promise.allSettled([
          Model1.transaction(work('a', 1, 2, reads[0], reads[1]), level),
          Model1.transaction(work('b', 2, 1, reads[1], reads[0]), level),
        ]);

        return { runs, results };
      };

      it('without attempts, a serialization failure fails one of the transactions', async () => {
        const { results } = await writeSkew({});
        const failed = results.filter((result) => result.status === 'rejected');

        expect(failed).to.have.length(1);
        const err = failed[0].reason;
        expect(err.nativeError ? err.nativeError.code : err.code).to.equal('40001');
      });

      it('with attempts, a serialization failure runs the transaction again', async () => {
        const { runs, results } = await writeSkew({ attempts: 2 });

        expect(results.map((result) => result.status)).to.eql(['fulfilled', 'fulfilled']);
        expect(runs.a + runs.b).to.equal(3);
      });
    }

    describe('which errors run it again', () => {
      for (const code of [
        'ER_LOCK_DEADLOCK',
        'ER_CHECKREAD',
        'ER_TRANSACTION_ROLLBACK_DURING_COMMIT',
        '40P01',
        '40001',
      ]) {
        it(`${code} runs the callback again, with a new transaction`, async () => {
          const transactions = [];

          const result = await Model1.transaction(
            async (trx) => {
              transactions.push(trx);

              if (transactions.length < 3) {
                throw conflictError(code);
              }

              return 'done';
            },
            { attempts: 3 },
          );

          expect(result).to.equal('done');
          expect(transactions).to.have.length(3);
          expect(new Set(transactions).size).to.equal(3);
        });
      }

      it("the error of knex's own queries, which has the code itself", async () => {
        let runs = 0;

        await Model1.transaction(
          async () => {
            if (++runs < 2) {
              throw Object.assign(new Error('deadlock'), { code: 'ER_LOCK_DEADLOCK' });
            }
          },
          { attempts: 2 },
        );

        expect(runs).to.equal(2);
      });

      it('other errors are thrown at once', async () => {
        let runs = 0;
        const thrown = new Error('not a conflict');

        const err = await rejection(
          Model1.transaction(
            async () => {
              runs += 1;
              throw thrown;
            },
            { attempts: 5 },
          ),
        );

        expect(err).to.equal(thrown);
        expect(runs).to.equal(1);

        // Not even other errors of the database.
        runs = 0;
        const unique = await rejection(
          Model1.transaction(
            async (trx) => {
              runs += 1;
              await Model1.query(trx).insert({ id: 1, model1Prop1: 'again' });
            },
            { attempts: 5 },
          ),
        );

        expect(unique.name).to.equal('UniqueViolationError');
        expect(runs).to.equal(1);
      });

      it('after the last attempt, the conflict is thrown', async () => {
        let runs = 0;
        const thrown = conflictError('ER_LOCK_DEADLOCK');

        const err = await rejection(
          Model1.transaction(
            async () => {
              runs += 1;
              throw thrown;
            },
            { attempts: 3 },
          ),
        );

        expect(err).to.equal(thrown);
        expect(runs).to.equal(3);
      });

      it('the writes of a failed attempt are rolled back', async () => {
        let runs = 0;

        await Model1.transaction(
          async (trx) => {
            runs += 1;
            await Model1.query(trx).insert({ id: 10 + runs, model1Prop1: `run ${runs}` });

            if (runs === 1) {
              throw conflictError('40P01');
            }
          },
          { attempts: 2 },
        );

        const rows = await Model1.query().where('id', '>', 10).orderBy('id');
        expect(rows.map((row) => row.model1Prop1)).to.eql(['run 2']);
      });

      it('afterRollback() runs for each failed attempt, afterCommit() once', async () => {
        const events = [];
        let runs = 0;

        await Model1.transaction(
          async (trx) => {
            runs += 1;
            const run = runs;
            trx.afterCommit(() => events.push(`commit ${run}`));
            trx.afterRollback(() => events.push(`rollback ${run}`));

            if (run < 3) {
              throw conflictError('40001');
            }
          },
          { attempts: 3 },
        );

        expect(events).to.eql(['rollback 1', 'rollback 2', 'commit 3']);
      });
    });

    describe('every way to run a callback', () => {
      const ways = [
        ['Model.transaction(callback, config)', (cb, config) => Model1.transaction(cb, config)],
        [
          'Model.transaction(knex, callback, config)',
          (cb, config) => Model1.transaction(session.knex, cb, config),
        ],
        [
          'transaction(Model, callback, config)',
          (cb, config) => transaction(Model1, (BoundModel1, trx) => cb(trx), config),
        ],
        [
          'transaction(knex, callback, config)',
          (cb, config) => transaction(session.knex, cb, config),
        ],
        [
          '$transaction(callback, config)',
          (cb, config) => Model1.fromJson({}).$transaction(cb, config),
        ],
      ];

      for (const [name, run] of ways) {
        it(`${name} takes attempts`, async () => {
          let runs = 0;

          await run(
            async () => {
              if (++runs < 2) {
                throw conflictError('ER_LOCK_DEADLOCK');
              }
            },
            { attempts: 2 },
          );

          expect(runs).to.equal(2);
        });
      }
    });

    describe('wrong attempts', () => {
      for (const attempts of [0, -1, 1.5, '3', null, Infinity]) {
        it(`attempts: ${String(attempts)} is an error, and nothing runs`, async () => {
          let runs = 0;
          const err = await rejection(
            Model1.transaction(
              async () => {
                runs += 1;
              },
              { attempts },
            ),
          );

          expect(err.message).to.match(/attempts must be an integer of 1 or more/);
          expect(runs).to.equal(0);
        });
      }

      it('attempts: 1 runs the callback once', async () => {
        let runs = 0;
        const err = await rejection(
          Model1.transaction(
            async () => {
              runs += 1;
              throw conflictError('ER_LOCK_DEADLOCK');
            },
            { attempts: 1 },
          ),
        );

        expect(err.nativeError.code).to.equal('ER_LOCK_DEADLOCK');
        expect(runs).to.equal(1);
      });

      it('a transaction without a callback has nothing to run again', async () => {
        for (const start of [
          () => Model1.startTransaction({ attempts: 2 }),
          () => transaction.start(Model1, { attempts: 2 }),
        ]) {
          const err = await rejection(start());
          expect(err.message).to.match(/attempts needs a callback to run again/);
        }
      });

      it('a savepoint in a transaction cannot run again on its own', async () => {
        await Model1.transaction(async (trx) => {
          let runs = 0;
          const err = await rejection(
            Model1.transaction(
              trx,
              async () => {
                runs += 1;
              },
              { attempts: 2 },
            ),
          );

          expect(err.message).to.match(/Set attempts on the outer transaction/);
          expect(runs).to.equal(0);

          // attempts: 1 is the same as no attempts.
          await Model1.transaction(trx, async () => 1, { attempts: 1 });
        });
      });
    });
  });
};
