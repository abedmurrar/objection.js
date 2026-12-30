const expect = require('expect.js');
const { UniqueViolationError } = require('../../');

// SQLite is in `tests/unit/failedCommit.js`, with a database of its own.
module.exports = (session) => {
  const { Model1 } = session.models;

  describe('a commit that the database fails', () => {
    beforeEach(() => session.populate([]));

    // Makes the commit of `trx` fail.
    async function breakCommit(trx) {
      if (session.isMySql()) {
        // As when the server goes away, or ends the connection.
        const [[{ id }]] = await trx.raw('select connection_id() as id');
        await session.knex.raw(`kill ${Number(id)}`);
      } else {
        // The table is gone with the transaction.
        await trx.raw(
          'create table "failedCommit" (id integer unique deferrable initially deferred)',
        );
        await trx.raw('insert into "failedCommit" (id) values (1), (1)');
      }
    }

    if (session.isMySql() || session.isPostgres()) {
      it('rejects the promise of commit()', async () => {
        const events = [];
        const trx = await Model1.startTransaction();
        trx.afterCommit(() => events.push('commit'));
        trx.afterRollback(() => events.push('rollback'));
        await Model1.query(trx).insert({ model1Prop1: 'a' });
        await breakCommit(trx);

        let error = null;

        try {
          await trx.commit();
        } catch (err) {
          error = err;
          await trx.rollback();
        }

        expect(error).to.be.an(Error);
        expect(events).to.eql(['rollback']);
        expect(await Model1.query().resultSize()).to.equal(0);
      });
    }
  });

  // PostgreSQL saves nothing of a transaction after a query in it failed, and
  // says so in its answer to the commit, which isn't an error.
  describe('a transaction with a query whose error was handled', () => {
    beforeEach(() => session.populate([]));

    const insert = (trx, id) => Model1.query(trx).insert({ id, model1Prop1: 'a' });
    const ids = async () => (await Model1.query().orderBy('id')).map((it) => it.id);

    // Inserts the row 1 twice, and goes on after the error.
    async function work(trx, insertAgain) {
      await insert(trx, 1);
      let error = null;

      try {
        await insertAgain(trx);
      } catch (err) {
        error = err;
      }

      expect(error).to.be.a(UniqueViolationError);
      return 'done';
    }

    async function outcome(promise) {
      try {
        return { value: await promise };
      } catch (error) {
        return { error };
      }
    }

    function expectOutcome({ value, error }, expected) {
      if (session.isPostgres()) {
        expect(error.message).to.match(/^The transaction was rolled back instead of committed/);
        expect(error.code).to.equal('25P02');
        expect(error.cause.code).to.equal('23505');
      } else {
        expect(error).to.equal(undefined);
        expect(value).to.equal(expected);
      }
    }

    it('only resolves when its rows are saved', async () => {
      const events = [];
      const result = await outcome(
        Model1.transaction((trx) => {
          trx.afterCommit(() => events.push('commit'));
          trx.afterRollback(() => events.push('rollback'));
          return work(trx, (it) => insert(it, 1));
        }),
      );

      expectOutcome(result, 'done');
      expect(events).to.eql([session.isPostgres() ? 'rollback' : 'commit']);
      expect(await ids()).to.eql(session.isPostgres() ? [] : [1]);
    });

    it('only resolves commit() when its rows are saved', async () => {
      const trx = await Model1.startTransaction();
      await work(trx, (it) => insert(it, 1));
      const { error } = await outcome(trx.commit());

      expectOutcome({ error });
      expect(await ids()).to.eql(session.isPostgres() ? [] : [1]);
    });

    // One that objection didn't start is watched from its first query of a model on.
    describe('in a transaction of knex', () => {
      it('only resolves when its rows are saved', async () => {
        const result = await outcome(
          session.knex.transaction((trx) => work(trx, (it) => insert(it, 1))),
        );

        expectOutcome(result, 'done');
        expect(await ids()).to.eql(session.isPostgres() ? [] : [1]);
      });

      // As when the database fails the commit: only this promise of knex rejects.
      it('rejects executionPromise after commit()', async () => {
        const trx = await session.knex.transaction();
        const execution = outcome(trx.executionPromise);
        await work(trx, (it) => insert(it, 1));
        await trx.commit();

        const { error } = await execution;
        expectOutcome({ error });
        expect(await ids()).to.eql(session.isPostgres() ? [] : [1]);
      });

      it('commits when the query failed in a nested transaction', async () => {
        await session.knex.transaction(async (trx) => {
          await work(trx, (it) => it.transaction((nested) => insert(nested, 1)));
          await insert(trx, 2);
        });

        expect(await ids()).to.eql([1, 2]);
      });

      it('rejects when the first query of a model is in a nested transaction', async () => {
        const result = await outcome(
          session.knex.transaction(async (trx) => {
            await trx.transaction((nested) => insert(nested, 1));
            const { error } = await outcome(trx('Model1').insert({ id: 1 }));
            expect(error).to.be.an(Error);
            return 'done';
          }),
        );

        expectOutcome(result, 'done');
        expect(await ids()).to.eql(session.isPostgres() ? [] : [1]);
      });

      it('commits and rolls back without an error', async () => {
        await session.knex.transaction((trx) => insert(trx, 1));
        const { error } = await outcome(
          session.knex.transaction(async (trx) => {
            await insert(trx, 2);
            throw new Error('own error');
          }),
        );

        expect(error.message).to.equal('own error');
        expect(await ids()).to.eql([1]);
      });
    });

    if (session.isPostgres()) {
      it('gives the errors of the queries after it their cause', async () => {
        const errors = [];
        const { error } = await outcome(
          Model1.transaction(async (trx) => {
            await work(trx, (it) => insert(it, 1));

            for (const query of [insert(trx, 2), trx.raw('select 1'), Model1.query(trx)]) {
              errors.push((await outcome(query)).error);
            }

            // In a transaction in it too.
            const nested = trx.transaction((it) => insert(it, 3));
            errors.push((await outcome(nested)).error);
            throw errors[0];
          }),
        );

        expect(error).to.equal(errors[0]);
        const native = errors.map((it) => it.nativeError ?? it);
        expect(native.map((it) => it.code)).to.eql(Array(4).fill('25P02'));
        expect(native.map((it) => it.cause?.code)).to.eql(Array(4).fill('23505'));
      });

      it('gives them the cause of the last failure', async () => {
        const { error } = await outcome(
          Model1.transaction(async (trx) => {
            await work(trx, (it) => it.transaction((nested) => insert(nested, 1)));
            await outcome(trx.raw('select * from no_such_table'));
            await insert(trx, 2);
          }),
        );

        expect(error.nativeError.code).to.equal('25P02');
        expect(error.nativeError.cause.code).to.equal('42P01');
      });
    }

    it('commits when the query failed in a nested transaction', async () => {
      const result = await Model1.transaction(async (trx) => {
        await work(trx, (it) => it.transaction((nested) => insert(nested, 1)));
        await insert(trx, 2);
        return 'done';
      });

      expect(result).to.equal('done');
      expect(await ids()).to.eql([1, 2]);
    });
  });
};
