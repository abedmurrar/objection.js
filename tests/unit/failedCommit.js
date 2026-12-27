const Knex = require('knex');
const expect = require('expect.js');
const { Model, transaction } = require('../../');

// A deferred foreign key is checked by the commit, so the commit fails.
describe('a commit that fails', () => {
  let knex;
  let Movie;

  beforeEach(async () => {
    knex = Knex({
      client: 'sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
      // A query that waits for the connection of an open transaction fails soon.
      acquireConnectionTimeout: 2000,
    });

    await knex.raw('pragma foreign_keys = on');
    await knex.raw('create table studios (id integer primary key)');
    await knex.raw(
      'create table movies (id integer primary key, studioId integer references studios (id) deferrable initially deferred)',
    );

    class BoundMovie extends Model {
      static tableName = 'movies';
    }

    BoundMovie.knex(knex);
    Movie = BoundMovie;
  });

  afterEach(() => knex.destroy());

  const starts = {
    'Model.startTransaction()': () => Movie.startTransaction(),
    'transaction.start()': () => transaction.start(knex),
    'startTransaction({ immediate: true })': () => Movie.startTransaction({ immediate: true }),
  };

  async function rejection(promise) {
    try {
      await promise;
    } catch (err) {
      return err;
    }

    throw new Error('should have rejected');
  }

  // The connection has no open transaction left.
  async function expectUsable() {
    await Movie.query().insert({ id: 2 });
    await Movie.transaction((trx) => Movie.query(trx).insert({ id: 3 }));
    // Ends an open transaction, which would take the rows with it.
    await knex.raw('rollback').catch(() => {});
    expect(await Movie.query().orderBy('id').select('id')).to.eql([{ id: 2 }, { id: 3 }]);
  }

  for (const [title, start] of Object.entries(starts)) {
    it(`rejects the promise of commit() of ${title}`, async () => {
      const trx = await start();
      await Movie.query(trx).insert({ id: 1, studioId: 7 });

      const err = await rejection(trx.commit());

      expect(err.message).to.match(/FOREIGN KEY constraint failed/);
      expect(trx.isCompleted()).to.equal(true);
      // What a `catch` does after a commit that rejects.
      await trx.rollback();
      await expectUsable();
    });
  }

  it('rejects after the afterRollback() callbacks have run', async () => {
    const events = [];
    const trx = await Movie.startTransaction();
    trx.afterCommit(() => events.push('commit'));
    trx.afterRollback(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      events.push('rollback');
    });
    await Movie.query(trx).insert({ id: 1, studioId: 7 });

    const err = await rejection(trx.commit());

    expect(err.message).to.match(/FOREIGN KEY constraint failed/);
    expect(events).to.eql(['rollback']);
    await expectUsable();
  });

  it('rejects the promise of transaction(), and leaves no transaction open', async () => {
    const err = await rejection(
      Movie.transaction((trx) => Movie.query(trx).insert({ id: 1, studioId: 7 })),
    );

    expect(err.message).to.match(/FOREIGN KEY constraint failed/);
    await expectUsable();
  });

  it('a second commit() after a failed one leaves the connection alone', async () => {
    const trx = await Movie.startTransaction();
    await Movie.query(trx).insert({ id: 1, studioId: 7 });
    await rejection(trx.commit());

    const next = await Movie.startTransaction();
    await Movie.query(next).insert({ id: 2 });
    await rejection(trx.commit());
    await next.commit();

    expect(await Movie.query().select('id')).to.eql([{ id: 2 }]);
  });

  it('a commit() that succeeds resolves, also in a nested transaction', async () => {
    const trx = await Movie.startTransaction();
    const nested = await trx.transaction();
    await Movie.query(nested).insert({ id: 1 });
    await nested.commit();
    await trx.commit();

    // `rollback()` without an error doesn't reject.
    const other = await Movie.startTransaction();
    await Movie.query(other).insert({ id: 2 });
    await other.rollback();

    expect(await Movie.query().select('id')).to.eql([{ id: 1 }]);
  });
});
