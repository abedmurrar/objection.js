const expect = require('expect.js');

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
};
