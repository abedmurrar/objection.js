const expect = require('expect.js');
const { Model, raw } = require('../../../');

const ROWS = 'sit_rows';

// A cancel stops the query that the connection runs, which in a transaction can be
// another one than the query whose signal was aborted.
module.exports = (session) => {
  const { knex } = session;

  if (!session.isMySql() && !session.isPostgres()) {
    // The other databases can't cancel a query.
    return;
  }

  describe('signal() of a query that waits for another one of its transaction', () => {
    class BaseRow extends Model {
      static tableName = ROWS;
    }

    const Row = BaseRow.bindKnex(knex);
    const sleep = (seconds) =>
      session.isPostgres()
        ? raw('pg_sleep(?) is not null', [seconds])
        : raw('sleep(?) = 0', [seconds]);

    // An error of the database for a query that was cancelled, the reason of the
    // signal, or null.
    const errorOf = (query) =>
      query.then(
        () => null,
        (err) => err.nativeError ?? err,
      );

    const drop = () => knex.schema.dropTableIfExists(ROWS);

    before(async () => {
      await drop();
      await knex.schema.createTable(ROWS, (table) => {
        table.integer('id').primary();
        table.integer('n');
      });
    });

    after(drop);

    beforeEach(async () => {
      await knex(ROWS).delete();
      await knex(ROWS).insert([1, 2, 3].map((id) => ({ id, n: 0 })));
    });

    const valuesOf = () => knex(ROWS).orderBy('id').pluck('n');

    const add = (trx, id) =>
      Row.query(trx)
        .findById(id)
        .patch({ n: raw('n + 1') });

    const slowAdd = (trx, id) => add(trx, id).where(sleep(0.4));
    const slowRead = (trx, id) => Row.query(trx).where({ id }).where(sleep(0.4));

    for (const [name, slow] of Object.entries({ write: slowAdd, read: slowRead })) {
      it(`should not cancel a ${name} that runs before it`, async () => {
        const reason = new Error('stop');
        const controller = new AbortController();
        const isWrite = name === 'write';

        const errors = await Row.transaction(async (trx) => {
          const queries = [
            errorOf(slow(trx, 1)),
            errorOf(add(trx, 2).signal(controller.signal)),
            errorOf(add(trx, 3)),
          ];

          setTimeout(() => controller.abort(reason), 100);
          return Promise.all(queries);
        }).catch((err) => [err]);

        expect(errors).to.eql([null, reason, null]);
        expect(await valuesOf()).to.eql([isWrite ? 1 : 0, 0, 1]);
      });
    }

    it('should cancel its own query while others wait', async () => {
      const reason = new Error('stop');
      const controller = new AbortController();

      const errors = await Row.transaction(async (trx) => {
        const queries = [errorOf(add(trx, 1)), errorOf(slowRead(trx, 2).signal(controller.signal))];

        // PostgreSQL runs nothing after a query that was cancelled.
        if (!session.isPostgres()) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          queries.push(errorOf(slowAdd(trx, 3)));
        }

        setTimeout(() => controller.abort(reason), 200);
        const result = await Promise.all(queries);

        if (session.isPostgres()) {
          throw result[1];
        }

        return result;
      }).catch((err) => [null, err, null]);

      expect(errors).to.eql([null, reason, null]);
      expect(await valuesOf()).to.eql(session.isPostgres() ? [0, 0, 0] : [1, 0, 1]);
    });
  });
};
