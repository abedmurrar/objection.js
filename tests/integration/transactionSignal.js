const { setTimeout: sleep } = require('node:timers/promises');
const expect = require('expect.js');
const Knex = require('knex');
const { raw, transaction } = require('../../');

// `signal` in the config of a transaction: an abort ends its wait for a
// connection and its queries, and the transaction rolls back.
module.exports = (session) => {
  const { Model1 } = session.models;
  const reason = new Error('nobody waits');

  const insert = (trx, id) => Model1.query(trx).insert({ id, model1Prop1: 'new' });
  const ids = async () => (await Model1.query().orderBy('id')).map((it) => it.id);

  async function rejection(promise) {
    try {
      await promise;
    } catch (err) {
      return err;
    }

    throw new Error('should have rejected');
  }

  describe('transaction signal', () => {
    let controller;
    let signal;

    beforeEach(() => {
      controller = new AbortController();
      signal = controller.signal;
      return session.populate([{ id: 1, model1Prop1: 'one' }]);
    });

    it('commits when the signal isn`t aborted', async () => {
      const result = await Model1.transaction(
        async (trx) => {
          await insert(trx, 2);
          return 'done';
        },
        { signal },
      );

      // An abort after the end changes nothing.
      controller.abort(reason);
      expect(result).to.equal('done');
      expect(await ids()).to.eql([1, 2]);
    });

    it('doesn`t start with an aborted signal', async () => {
      const queries = [];
      const onQuery = ({ sql }) => queries.push(sql);
      let runs = 0;
      controller.abort(reason);
      session.knex.on('query', onQuery);

      try {
        const work = async () => {
          runs += 1;
        };

        expect(await rejection(Model1.transaction(work, { signal }))).to.be(reason);
        expect(await rejection(transaction(Model1, work, { signal, attempts: 3 }))).to.be(reason);
      } finally {
        session.knex.removeListener('query', onQuery);
      }

      expect(runs).to.equal(0);
      expect(queries).to.eql([]);
    });

    it('stops the next queries, and rolls back also when the callback handles their errors', async () => {
      const errors = [];
      const err = await rejection(
        Model1.transaction(
          async (trx) => {
            await insert(trx, 2);
            controller.abort(reason);
            errors.push(await rejection(insert(trx, 3)));
            errors.push(await rejection(Model1.bindTransaction(trx).query().resultSize()));
            errors.push(await rejection(Model1.query(trx).stream().next()));
            errors.push(await rejection(trx.transaction((nested) => insert(nested, 4))));
            return 'done';
          },
          { signal },
        ),
      );

      expect(err).to.be(reason);
      expect(errors).to.have.length(4);
      errors.forEach((it) => expect(it).to.be(reason));
      expect(await ids()).to.eql([1]);
    });

    it('rolls back after an abort that no query notices', async () => {
      const events = [];
      const err = await rejection(
        Model1.transaction(
          async (trx) => {
            trx.afterCommit(() => events.push('commit'));
            trx.afterRollback(() => events.push('rollback'));
            await insert(trx, 2);
            controller.abort(reason);
          },
          { signal },
        ),
      );

      expect(err).to.be(reason);
      expect(events).to.eql(['rollback']);
      expect(await ids()).to.eql([1]);
    });

    it('stops with the signal of a query too', async () => {
      const own = AbortSignal.abort(new Error('only this query'));

      await Model1.transaction(
        async (trx) => {
          const err = await rejection(Model1.query(trx).signal(own));
          expect(err).to.be(own.reason);
          await insert(trx, 2);
        },
        { signal },
      );

      const err = await rejection(
        Model1.transaction(
          async (trx) => {
            controller.abort(reason);
            await Model1.query(trx).signal(new AbortController().signal);
          },
          { signal },
        ),
      );

      expect(err).to.be(reason);
      expect(await ids()).to.eql([1, 2]);
    });

    it('rolls back a nested transaction, and the outer one goes on', async () => {
      await Model1.transaction(async (trx) => {
        await insert(trx, 2);
        const err = await rejection(
          Model1.transaction(
            trx,
            async (nested) => {
              await insert(nested, 3);
              controller.abort(reason);
              await insert(nested, 4);
            },
            { signal },
          ),
        );

        expect(err).to.be(reason);
        await insert(trx, 5);
      });

      expect(await ids()).to.eql([1, 2, 5]);
    });

    it('doesn`t run the callback again after an abort', async () => {
      let runs = 0;
      const err = await rejection(
        Model1.transaction(
          async () => {
            runs += 1;
            controller.abort(reason);
            throw Object.assign(new Error('conflict'), { code: 'ER_LOCK_DEADLOCK' });
          },
          { signal, attempts: 3 },
        ),
      );

      expect(err).to.be(reason);
      expect(runs).to.equal(1);
    });

    it('rejects a signal that isn`t one, and a signal without a callback', async () => {
      const notASignal = await rejection(
        Model1.transaction(async () => {}, { signal: controller }),
      );
      expect(notASignal).to.be.a(TypeError);
      expect(notASignal.message).to.contain('signal must be an AbortSignal');

      expect((await rejection(Model1.startTransaction({ signal }))).message).to.contain(
        'signal needs a callback',
      );
      expect((await rejection(transaction.start(Model1, { signal }))).message).to.contain(
        'signal needs a callback',
      );
    });

    it('stops waiting for a connection', async () => {
      const config = session.opt.knexConfig;
      const one = Knex({
        ...config,
        pool: { ...config.pool, min: 0, max: 1 },
        acquireConnectionTimeout: 4000,
      });
      let runs = 0;

      try {
        const holder = await one.transaction();

        try {
          const error = rejection(
            Model1.transaction(
              one,
              async () => {
                runs += 1;
              },
              { signal },
            ),
          );
          await sleep(20);
          const aborted = Date.now();
          controller.abort(reason);

          expect(await error).to.be(reason);
          expect(Date.now() - aborted).to.be.below(1000);
        } finally {
          await holder.rollback();
        }

        // The pool gives the connection to the next one.
        await one.raw('select 1');
        expect(runs).to.equal(0);
      } finally {
        await one.destroy();
      }
    });

    if (!session.isSqlite()) {
      it('cancels the running query on the server', async () => {
        const started = Date.now();
        const slow = raw(session.isPostgres() ? 'pg_sleep(2)' : 'sleep(2)').as('slow');
        const err = await rejection(
          Model1.transaction(
            async (trx) => {
              await insert(trx, 2);
              setTimeout(() => controller.abort(reason), 100);
              await Model1.query(trx).select('id', slow).findById(1);
            },
            { signal },
          ),
        );

        expect(err).to.be(reason);
        expect(Date.now() - started).to.be.below(1500);
        expect(await ids()).to.eql([1]);
      });
    }
  });
};
