const { setTimeout: sleep } = require('node:timers/promises');
const expect = require('expect.js');
const { transaction } = require('../../');

module.exports = (session) => {
  const Model1 = session.models.Model1;

  describe('transaction afterCommit() and afterRollback()', () => {
    beforeEach(() => {
      return session.populate([]);
    });

    // The names of the committed rows, read outside the transaction.
    async function committedNames() {
      const rows = await session.knex('Model1').orderBy('model1Prop1');
      return rows.map((it) => it.model1Prop1);
    }

    // Collects what the callbacks report to knex's `log.error`.
    async function withLoggedErrors(run) {
      const logger = session.knex.client.logger;
      const errors = [];
      logger.error = (error) => errors.push(error);

      try {
        await run();
      } finally {
        delete logger.error;
      }

      return errors;
    }

    it('runs the afterCommit() callbacks after the commit, one by one, before the promise resolves', async () => {
      const events = [];

      const result = await Model1.transaction(async (trx) => {
        await Model1.query(trx).insert({ model1Prop1: 'a' });

        trx.afterCommit(async () => {
          events.push(['first start', await committedNames()]);
          await sleep(20);
          events.push(['first end']);
        });
        trx.afterRollback(() => events.push(['rollback']));
        trx.afterCommit(() => events.push(['second']));

        events.push(['callback end']);
        return 'result';
      });

      expect(result).to.equal('result');
      expect(events).to.eql([['callback end'], ['first start', ['a']], ['first end'], ['second']]);
    });

    it('runs the afterRollback() callbacks when the transaction rolls back, and rejects with its error', async () => {
      const events = [];
      const error = new Error('roll back');

      try {
        await Model1.transaction(async (trx) => {
          await Model1.query(trx).insert({ model1Prop1: 'a' });

          trx.afterCommit(() => events.push('commit'));
          trx.afterRollback(async () => {
            await sleep(20);
            events.push(['rollback', await committedNames()]);
          });

          throw error;
        });

        expect().fail('should not get here');
      } catch (err) {
        expect(err).to.be(error);
      }

      expect(events).to.eql([['rollback', []]]);
    });

    it('works with transaction(knex, callback) and transaction(Model, callback)', async () => {
      const events = [];

      await transaction(session.knex, async (trx) => {
        trx.afterCommit(() => events.push('knex'));
      });

      await transaction(Model1, async (BoundModel1, trx) => {
        await BoundModel1.query().insert({ model1Prop1: 'a' });
        trx.afterCommit(() => events.push('model'));
      });

      expect(events).to.eql(['knex', 'model']);
    });

    it('works with Model.startTransaction(): commit() and rollback() wait for the callbacks', async () => {
      const events = [];

      let trx = await Model1.startTransaction();
      await Model1.query(trx).insert({ model1Prop1: 'a' });
      trx.afterCommit(async () => {
        await sleep(20);
        events.push(['commit', await committedNames()]);
      });
      trx.afterRollback(() => events.push('rollback 1'));
      await trx.commit();

      expect(events).to.eql([['commit', ['a']]]);

      trx = await transaction.start(session.knex);
      await Model1.query(trx).insert({ model1Prop1: 'b' });
      trx.afterCommit(() => events.push('commit 2'));
      trx.afterRollback(async () => {
        await sleep(20);
        events.push('rollback 2');
      });
      await trx.rollback();

      expect(events).to.eql([['commit', ['a']], 'rollback 2']);
      expect(await committedNames()).to.eql(['a']);
    });

    describe('nested transactions', () => {
      it('runs the callbacks of a released savepoint after the outermost transaction commits, in registration order', async () => {
        const events = [];

        await Model1.transaction(async (trx) => {
          trx.afterCommit(() => events.push('outer 1'));

          await trx.transaction(async (inner) => {
            await Model1.query(inner).insert({ model1Prop1: 'a' });
            inner.afterCommit(() => events.push('inner'));

            await inner.savepoint(async (innermost) => {
              innermost.afterCommit(() => events.push('innermost'));
            });
          });

          events.push('inner released');
          trx.afterCommit(() => events.push('outer 2'));
        });

        expect(events).to.eql(['inner released', 'outer 1', 'inner', 'innermost', 'outer 2']);
      });

      it('drops the afterCommit() callbacks of a savepoint that rolls back, and runs its afterRollback() callbacks right away', async () => {
        const events = [];

        await Model1.transaction(async (trx) => {
          trx.afterCommit(() => events.push('outer commit'));
          trx.afterRollback(() => events.push('outer rollback'));

          try {
            await trx.transaction(async (inner) => {
              await Model1.query(inner).insert({ model1Prop1: 'a' });
              inner.afterCommit(() => events.push('inner commit'));
              inner.afterRollback(() => events.push('inner rollback'));

              // Released, but inside the savepoint that rolls back.
              await inner.transaction(async (innermost) => {
                innermost.afterCommit(() => events.push('innermost commit'));
                innermost.afterRollback(() => events.push('innermost rollback'));
              });

              throw new Error('roll back the savepoint');
            });
          } catch {
            events.push('savepoint rolled back');
          }

          await Model1.query(trx).insert({ model1Prop1: 'b' });
        });

        expect(events).to.eql([
          'inner rollback',
          'innermost rollback',
          'savepoint rolled back',
          'outer commit',
        ]);
        expect(await committedNames()).to.eql(['b']);
      });

      it('runs the afterRollback() callbacks of released savepoints when the outermost transaction rolls back', async () => {
        const events = [];

        try {
          await Model1.transaction(async (trx) => {
            trx.afterRollback(() => events.push('outer rollback'));

            await trx.transaction(async (inner) => {
              inner.afterCommit(() => events.push('inner commit'));
              inner.afterRollback(() => events.push('inner rollback'));
            });

            throw new Error('roll back');
          });
        } catch {
          events.push('rolled back');
        }

        expect(events).to.eql(['outer rollback', 'inner rollback', 'rolled back']);
      });

      it('gives the methods to a nested transaction started without a callback', async () => {
        const events = [];

        await Model1.transaction(async (trx) => {
          const inner = await trx.transaction();
          inner.afterCommit(() => events.push('inner commit'));
          await inner.commit();

          expect(events).to.eql([]);
        });

        expect(events).to.eql(['inner commit']);
      });
    });

    it('resolves a committed transaction when a callback throws, runs the other callbacks and reports the error to knex', async () => {
      const events = [];
      const error = new Error('email failed');
      let result;

      const errors = await withLoggedErrors(async () => {
        result = await Model1.transaction(async (trx) => {
          await Model1.query(trx).insert({ model1Prop1: 'a' });

          trx.afterCommit(() => {
            throw error;
          });
          trx.afterCommit(() => events.push('second'));

          return 'result';
        });
      });

      expect(result).to.equal('result');
      expect(events).to.eql(['second']);
      expect(await committedNames()).to.eql(['a']);
      expect(errors).to.have.length(1);
      expect(errors[0].message).to.equal(
        'objection: an afterCommit() callback failed: email failed',
      );
      expect(errors[0].cause).to.be(error);
    });

    it('rejects with the error of the transaction when an afterRollback() callback throws', async () => {
      const error = new Error('roll back');
      let caught;

      const errors = await withLoggedErrors(async () => {
        try {
          await Model1.transaction(async (trx) => {
            trx.afterRollback(() => Promise.reject(new Error('cleanup failed')));
            throw error;
          });
        } catch (err) {
          caught = err;
        }
      });

      expect(caught).to.be(error);
      expect(errors.map((it) => it.message)).to.eql([
        'objection: an afterRollback() callback failed: cleanup failed',
      ]);
    });

    it('throws when the transaction has ended or the callback is not a function', async () => {
      let trx;

      await Model1.transaction(async (it) => {
        trx = it;
        expect(() => trx.afterCommit('not a function')).to.throwError((err) => {
          expect(err).to.be.a(TypeError);
          expect(err.message).to.equal('objection: afterCommit() takes a function');
        });
      });

      expect(() => trx.afterCommit(() => {})).to.throwError((err) => {
        expect(err.message).to.equal(
          'objection: afterCommit() was called after the transaction was committed or rolled back',
        );
      });
      expect(() => trx.afterRollback(() => {})).to.throwError(/afterRollback\(\) was called after/);
    });

    describe('transaction.afterCommit() and transaction.afterRollback()', () => {
      it('runs the afterCommit() callback right away outside a transaction, and never the afterRollback() one', async () => {
        const events = [];

        await transaction.afterCommit(session.knex, async () => {
          await sleep(10);
          events.push('commit');
        });
        await transaction.afterRollback(session.knex, () => events.push('rollback'));
        await transaction.afterCommit(undefined, () => events.push('no knex'));

        expect(events).to.eql(['commit', 'no knex']);

        try {
          await transaction.afterCommit(session.knex, () => {
            throw new Error('outside');
          });
          expect().fail('should not get here');
        } catch (err) {
          expect(err.message).to.equal('outside');
        }
      });

      it('registers on any knex transaction, also one that knex started', async () => {
        const events = [];

        // A transaction of knex itself, without the methods.
        const trx = await session.knex.transaction();
        expect(trx.afterCommit).to.be(undefined);

        await Model1.query(trx).insert({ model1Prop1: 'a' });
        await transaction.afterCommit(trx, async () => {
          events.push(['commit', await committedNames()]);
        });
        await transaction.afterRollback(trx, () => events.push('rollback'));
        await trx.commit();

        expect(events).to.eql([['commit', ['a']]]);

        await Model1.transaction(async (trx) => {
          await trx
            .transaction(async (inner) => {
              await transaction.afterRollback(inner, () => events.push('inner rollback'));
              throw new Error('roll back the savepoint');
            })
            .catch(() => {});
        });

        expect(events).to.eql([['commit', ['a']], 'inner rollback']);
      });
    });
  });
};
