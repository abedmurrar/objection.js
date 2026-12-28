const expect = require('expect.js');
const { Model, raw } = require('../../../');

const OWNERS = 'dg_owners';
const ROWS = 'dg_rows';

// A deadlock rolls back the whole transaction on MySQL and MariaDB, and a query that
// was sent behind the one that failed then runs outside of it: on MySQL and on newer
// versions of MariaDB, the `ROLLBACK` after it doesn't undo it. So a graph write
// must not have several queries on the way in a transaction.
module.exports = (session) => {
  const { knex } = session;

  if (!session.isMySql()) {
    return;
  }

  describe('a graph write that deadlocks', () => {
    class Row extends Model {
      static tableName = ROWS;
    }

    class Owner extends Model {
      static tableName = OWNERS;
      static relationMappings = {
        rows: {
          relation: Model.HasManyRelation,
          modelClass: Row,
          join: { from: `${OWNERS}.id`, to: `${ROWS}.ownerId` },
        },
      };
    }

    const drop = async () => {
      await knex.schema.dropTableIfExists(ROWS);
      await knex.schema.dropTableIfExists(OWNERS);
    };

    beforeEach(async () => {
      await drop();
      await knex.schema.createTable(OWNERS, (table) => {
        table.increments('id');
      });
      await knex.schema.createTable(ROWS, (table) => {
        table.increments('id');
        table.integer('ownerId');
        table.integer('n');
      });
      await knex(OWNERS).insert({ id: 1 });
      await knex(ROWS).insert([1, 2, 3, 4, 5, 6].map((id) => ({ id, ownerId: 1, n: 0 })));
      // Rows 100 and up are for the weight of the other transaction, see below.
      await knex(ROWS).insert(Array.from({ length: 200 }, (_, i) => ({ id: 100 + i, n: 0 })));
    });

    after(drop);

    it('should save nothing of the attempt that failed', async () => {
      const BoundOwner = Owner.bindKnex(knex);
      const other = await knex.transaction();
      let attempts = 0;
      let otherUpdate;

      try {
        // The database fails the transaction that changed fewer rows.
        await other(ROWS).where('id', '>=', 100).update({ n: 1 });
        await other(ROWS).where('id', 1).update({ ownerId: 1, n: 0 });

        await BoundOwner.transaction(
          async (trx) => {
            attempts += 1;

            if (attempts === 1) {
              // Each transaction has a row that the other one wants.
              await trx(ROWS).where('id', 6).update({ n: 5 });
              otherUpdate = other(ROWS).where('id', 6).update({ n: 0 }).then();
              await new Promise((resolve) => setTimeout(resolve, 200));
            } else {
              await otherUpdate;
              await other.commit();
            }

            await BoundOwner.query(trx).upsertGraph(
              { id: 1, rows: [1, 2, 3, 4, 5].map((id) => ({ id, n: raw('n + 1') })) },
              { noDelete: true },
            );
          },
          { attempts: 2 },
        );
      } finally {
        if (!other.isCompleted()) {
          await other.rollback();
        }
      }

      expect(attempts).to.equal(2);
      expect(await knex(ROWS).where('id', '<', 100).orderBy('id').pluck('n')).to.eql([
        1, 1, 1, 1, 1, 0,
      ]);
    });
  });
};
