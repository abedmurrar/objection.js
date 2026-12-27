const expect = require('expect.js');

// `await using x = ...` calls `x[Symbol.asyncDispose]()` at the end of the block.
module.exports = (session) => {
  const { Model1 } = session.models;

  describe('await using', () => {
    beforeEach(() =>
      session.populate([
        { id: 1, model1Prop1: 'a' },
        { id: 2, model1Prop1: 'b' },
      ]),
    );

    const insert = (trx, id) => Model1.query(trx).insert({ id, model1Prop1: 'new' });
    const ids = async () => (await Model1.query().orderBy('id')).map((it) => it.id);

    it('rolls back a transaction that is still open', async () => {
      const events = [];
      const trx = await Model1.startTransaction();
      trx.afterRollback(() => events.push('rollback'));
      await insert(trx, 3);
      await trx[Symbol.asyncDispose]();

      expect(trx.isCompleted()).to.equal(true);
      expect(events).to.eql(['rollback']);
      expect(await ids()).to.eql([1, 2]);
    });

    it('leaves a transaction that is over', async () => {
      const committed = await Model1.startTransaction();
      await insert(committed, 3);
      await committed.commit();
      await committed[Symbol.asyncDispose]();

      const rolledBack = await Model1.startTransaction();
      await insert(rolledBack, 4);
      await rolledBack.rollback();
      await rolledBack[Symbol.asyncDispose]();

      expect(await ids()).to.eql([1, 2, 3]);
    });

    it('rolls back a nested transaction, and the outer one goes on', async () => {
      const trx = await Model1.startTransaction();
      await insert(trx, 3);
      const nested = await trx.transaction();
      await insert(nested, 4);
      await nested[Symbol.asyncDispose]();
      await insert(trx, 5);
      await trx.commit();

      expect(await ids()).to.eql([1, 2, 3, 5]);
    });

    it('leaves the transaction of a callback alone', async () => {
      await Model1.transaction(async (trx) => {
        expect(trx[Symbol.asyncDispose]).to.equal(undefined);
      });
    });

    it('ends a stream', async () => {
      const used = session.knex.client.pool.numUsed();
      const rows = Model1.query().orderBy('id').stream();
      expect((await rows.next()).value.id).to.equal(1);
      await rows[Symbol.asyncDispose]();

      expect(await rows.next()).to.eql({ value: undefined, done: true });
      expect(session.knex.client.pool.numUsed()).to.equal(used);
    });

    it('works with the syntax of Node.js 24', async function () {
      const AsyncFunction = (async () => {}).constructor;
      let run;

      try {
        run = new AsyncFunction(
          'Model1',
          'insert',
          `await using trx = await Model1.startTransaction();
           await insert(trx, 3);
           throw new Error('before the commit');`,
        );
      } catch (err) {
        if (err instanceof SyntaxError) this.skip();
        throw err;
      }

      const error = await run(Model1, insert).catch((err) => err);
      expect(error.message).to.equal('before the commit');
      expect(await ids()).to.eql([1, 2]);
    });
  });
};
