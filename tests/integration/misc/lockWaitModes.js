const expect = require('expect.js');
const { Model } = require('../../../');

// `skipLocked()` and `noWait()` after `forShare()` and `forUpdate()`. knex 3.3
// compiles `forShare().skipLocked()` to `lock in share mode skip locked` on
// MySQL, which MySQL rejects: it takes them only after `for share`. MariaDB
// takes them only after `lock in share mode`. SQLite has no locks.
module.exports = (session) => {
  if (session.isSqlite()) {
    return;
  }

  describe('skipLocked() and noWait()', () => {
    const knex = session.knex;

    class Job extends Model {
      static tableName = 'lwm_job';
    }

    before(async () => {
      await knex.schema.dropTableIfExists('lwm_job');
      await knex.schema.createTable('lwm_job', (table) => {
        table.integer('id').primary();
        table.string('state');
      });
    });

    after(async () => {
      await knex.schema.dropTableIfExists('lwm_job');
    });

    beforeEach(async () => {
      await knex('lwm_job').delete();
      await knex('lwm_job').insert([
        { id: 1, state: 'new' },
        { id: 2, state: 'new' },
        { id: 3, state: 'new' },
      ]);
    });

    // Runs `fn(trx)` while another transaction holds an exclusive lock on the
    // row with id 2.
    async function whileRowTwoIsLocked(fn) {
      const holder = await knex.transaction();

      try {
        await Job.query(holder).findById(2).forUpdate();
        return await Model.transaction(knex, fn);
      } finally {
        await holder.rollback();
      }
    }

    for (const lock of ['forShare', 'forUpdate']) {
      it(`${lock}().skipLocked() skips the locked row`, async () => {
        const jobs = await whileRowTwoIsLocked((trx) =>
          Job.query(trx)[lock]().skipLocked().orderBy('id'),
        );

        expect(jobs.map((job) => job.id)).to.eql([1, 3]);
      });

      it(`${lock}().noWait() fails right away on the locked row`, async () => {
        let error = null;

        try {
          await whileRowTwoIsLocked((trx) => Job.query(trx)[lock]().noWait().orderBy('id'));
        } catch (err) {
          error = err;
        }

        expect(error).to.be.ok();
        expect(error.message).to.match(/nowait|lock/i);
      });

      it(`${lock}() takes the unlocked rows with noWait()`, async () => {
        const jobs = await whileRowTwoIsLocked((trx) =>
          Job.query(trx)[lock]().noWait().whereIn('id', [1, 3]).orderBy('id'),
        );

        expect(jobs.map((job) => job.id)).to.eql([1, 3]);
      });
    }

    it('forShare().skipLocked() in a subquery', async () => {
      const jobs = await whileRowTwoIsLocked((trx) => {
        const free = Job.query().select('id').forShare().skipLocked().as('free');
        return Job.query(trx).select('free.id').from(free).orderBy('free.id');
      });

      expect(jobs.map((job) => job.id)).to.eql([1, 3]);
    });

    it('forShare() without a wait mode is unchanged', async () => {
      const sql = Job.query(knex).forShare().toKnexQuery().toString();

      expect(sql).to.match(session.isPostgres() ? /for share$/ : /lock in share mode$/);
    });
  });
};
