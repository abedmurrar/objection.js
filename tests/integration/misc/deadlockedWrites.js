const { setTimeout: sleep } = require('node:timers/promises');
const expect = require('expect.js');
const Knex = require('knex');
const { Model, raw } = require('../../../');

const OWNERS = 'dw_owners';
const ROWS = 'dw_rows';

// A deadlock rolls back the whole transaction on MySQL and MariaDB, and the server
// runs the queries that were sent behind the one that failed outside of it. MySQL
// 8.4 and MariaDB 13 keep what those write, even after the `ROLLBACK`.
module.exports = (session) => {
  const { knex } = session;

  if (!session.isMySql()) {
    return;
  }

  describe('writes of a transaction at the same time', () => {
    class Row extends Model {
      static tableName = ROWS;

      async $beforeInsert({ transaction }) {
        if (this.$adds) {
          await add(transaction, this.$adds);
        }
      }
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

    const BoundOwner = Owner.bindKnex(knex);
    const IDS = [1, 2, 3, 4, 5];

    // Adds one to the `n` of a row.
    const add = (trx, id) =>
      Row.query(trx)
        .findById(id)
        .patch({ n: raw('n + 1') });

    // Without objection, which takes a moment longer to send a query.
    const addWithKnex = (trx, id) => trx(ROWS).where('id', id).increment('n');

    const valuesOf = (db) => db(ROWS).where('id', '<', 100).orderBy('id').pluck('n');

    const drop = async () => {
      await knex.schema.dropTableIfExists(ROWS);
      await knex.schema.dropTableIfExists(OWNERS);
    };

    before(async () => {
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
    });

    after(drop);

    beforeEach(async () => {
      await knex(ROWS).delete();
      await knex(ROWS).insert([...IDS, 6].map((id) => ({ id, ownerId: 1, n: 0 })));
      // For the weight of the other transaction, see below.
      await knex(ROWS).insert(Array.from({ length: 200 }, (_, i) => ({ id: 100 + i, n: 0 })));
    });

    // Runs `write(trx)` in a transaction in which the row 1 deadlocks the first time.
    async function deadlock(start, write) {
      const other = await knex.transaction();
      let attempts = 0;
      let otherUpdate;

      try {
        // The database fails the transaction that changed fewer rows.
        await other(ROWS).where('id', '>=', 100).update({ n: 1 });
        await other(ROWS).where('id', 1).update({ ownerId: 2 });

        await start(async (trx) => {
          attempts += 1;

          if (attempts === 1) {
            // Each transaction has a row that the other one wants.
            await trx(ROWS).where('id', 6).update({ n: 5 });
            otherUpdate = other(ROWS).where('id', 6).update({ ownerId: 2 }).then();
            await sleep(200);
          } else {
            await otherUpdate;
            await other.rollback();
          }

          await write(trx);
        });
      } finally {
        if (!other.isCompleted()) {
          await other.rollback();
        }
      }

      return attempts;
    }

    const withObjection = (work) => BoundOwner.transaction(work, { attempts: 2 });

    const withKnex = async (work) => {
      try {
        await knex.transaction(work);
      } catch (err) {
        expect(err.nativeError.code).to.equal('ER_LOCK_DEADLOCK');
        await knex.transaction(work);
      }
    };

    const upsert = (trx) =>
      Owner.query(trx).upsertGraph({
        id: 1,
        rows: [...IDS.map((id) => ({ id, n: raw('n + 1') })), { id: 6 }],
      });

    const CASES = {
      'an upsertGraph()': [withObjection, upsert],
      'an upsertGraph() in a transaction of knex': [withKnex, upsert],
      'a Promise.all()': [withObjection, (trx) => Promise.all(IDS.map((id) => add(trx, id)))],
      'a Promise.all() in a transaction of knex': [
        withKnex,
        (trx) => Promise.all(IDS.map((id) => add(trx, id))),
      ],
      'a Promise.all() with raw queries': [
        withObjection,
        (trx) =>
          Promise.all(IDS.map((id) => trx.raw('update ?? set n = n + 1 where id = ?', [ROWS, id]))),
      ],
      'the hooks of the models of an insert()': [
        withObjection,
        (trx) =>
          Row.query(trx).insert(
            IDS.map((id) => Object.assign(Row.fromJson({ id: 1000 + id }), { $adds: id })),
          ),
      ],
    };

    for (const [name, [start, write]] of Object.entries(CASES)) {
      it(`should save nothing of the attempt that failed with a deadlock, of ${name}`, async () => {
        expect(await deadlock(start, write)).to.equal(2);
        expect(await valuesOf(knex)).to.eql([1, 1, 1, 1, 1, 0]);
      });
    }

    it('should fail the queries behind a deadlock with its error', async () => {
      let results;

      await deadlock(withObjection, async (trx) => {
        const settled = await Promise.allSettled(IDS.map((id) => add(trx, id)));
        results ??= settled;

        const failed = settled.find((result) => result.status === 'rejected');

        if (failed) {
          throw failed.reason;
        }
      });

      const [first, ...others] = results.map(({ reason }) => reason.nativeError ?? reason);

      expect(first.code).to.equal('ER_LOCK_DEADLOCK');

      for (const error of others) {
        expect(error.message).to.contain("The query didn't run");
        expect(error.code).to.equal('ER_LOCK_DEADLOCK');
        expect(error.cause).to.equal(first);
      }
    });

    it('should keep their order', async () => {
      await BoundOwner.transaction(async (trx) => {
        const results = await Promise.all([
          valuesOf(trx),
          addWithKnex(trx, 1),
          valuesOf(trx),
          addWithKnex(trx, 1),
          addWithKnex(trx, 2),
          valuesOf(trx),
          valuesOf(trx),
        ]);

        expect([results[0], results[2], results[5], results[6]]).to.eql([
          [0, 0, 0, 0, 0, 0],
          [1, 0, 0, 0, 0, 0],
          [2, 1, 0, 0, 0, 0],
          [2, 1, 0, 0, 0, 0],
        ]);
      });
    });

    // Starts a slow write and one that waits for it.
    const startWrites = async (trx) => {
      const writes = [
        trx.raw('update ?? set n = n + 1 where id = 1 and sleep(0.1) = 0', [ROWS]).then(),
        addWithKnex(trx, 2).then(),
      ];

      await sleep(20);
      return writes;
    };

    it('should run before a transaction in it that starts later', async () => {
      await BoundOwner.transaction(async (trx) => {
        const writes = await startWrites(trx);
        const error = await trx
          .transaction(async (nested) => {
            await add(nested, 1);
            throw new Error('stop');
          })
          .catch((err) => err);

        expect(error.message).to.equal('stop');
        await Promise.all(writes);
      });

      expect(await valuesOf(knex)).to.eql([1, 1, 0, 0, 0, 0]);
    });

    it('should run before a stream that starts later', async () => {
      await BoundOwner.transaction(async (trx) => {
        const writes = await startWrites(trx);
        const values = [];

        for await (const row of Row.query(trx).findByIds([1, 2]).orderBy('id').stream()) {
          values.push(row.n);
        }

        expect(values).to.eql([1, 1]);
        await Promise.all(writes);
      });
    });

    it('should go on after another error', async () => {
      await BoundOwner.transaction(async (trx) => {
        const results = await Promise.allSettled([
          add(trx, 1),
          Row.query(trx).insert({ id: 1 }),
          add(trx, 2),
          add(trx, 3),
        ]);

        expect(results.map((result) => result.status)).to.eql([
          'fulfilled',
          'rejected',
          'fulfilled',
          'fulfilled',
        ]);
      });

      expect(await valuesOf(knex)).to.eql([1, 1, 1, 0, 0, 0]);
    });

    it('should run before the commit of their transaction', async () => {
      await BoundOwner.transaction(async (trx) => {
        // Nobody waits for them.
        await startWrites(trx);
      });

      expect(await valuesOf(knex)).to.eql([1, 1, 0, 0, 0, 0]);
    });

    it('should not run after the rollback of their transaction', async () => {
      let results;

      const error = await BoundOwner.transaction(async (trx) => {
        results = Promise.allSettled(await startWrites(trx));
        throw new Error('stop');
      }).catch((err) => err);

      expect(error.message).to.equal('stop');

      const [first, second] = await results;
      expect(first.status).to.equal('fulfilled');
      expect(second.reason.message).to.contain('the transaction was rolled back before it');
      expect(await valuesOf(knex)).to.eql([0, 0, 0, 0, 0, 0]);
    });

    // knex waits 5 seconds for the answer to `ROLLBACK`, and then gives the connection
    // back to the pool, although it may still run a query of the transaction.
    it('should not reach the next transaction of their connection', async function () {
      this.timeout(30000);
      const oneConnection = Knex({ ...session.opt.knexConfig, pool: { min: 0, max: 1 } });
      const Bound = Owner.bindKnex(oneConnection);

      try {
        let results;

        const error = await Bound.transaction(async (trx) => {
          results = Promise.allSettled([
            trx.raw('update ?? set n = n + 1 where id = 1 and sleep(6) = 0', [ROWS]),
            addWithKnex(trx, 2),
          ]);
          await sleep(50);
          throw new Error('stop');
        }).catch((err) => err);

        expect(error.message).to.equal('stop');

        await Bound.transaction(async (trx) => {
          await addWithKnex(trx, 3);
          await sleep(100);
          await addWithKnex(trx, 4);
        });

        await results;
        expect(await valuesOf(knex)).to.eql([0, 0, 1, 1, 0, 0]);
      } finally {
        await oneConnection.destroy();
      }
    });

    it('should run in and next to a nested transaction', async () => {
      await BoundOwner.transaction(async (trx) => {
        await Promise.all(IDS.map((id) => add(trx, id)));

        const error = await trx
          .transaction(async (nested) => {
            await Promise.all(IDS.map((id) => add(nested, id)));
            throw new Error('stop');
          })
          .catch((err) => err);

        expect(error.message).to.equal('stop');
        await trx.transaction((nested) => Promise.all([1, 2].map((id) => add(nested, id))));
        await Promise.all([1, 3].map((id) => add(trx, id)));
      });

      expect(await valuesOf(knex)).to.eql([3, 2, 2, 1, 1, 0]);
    });

    describe('after a deadlock that the code caught', () => {
      const NOT_RUN = "The query didn't run";
      const NOT_COMMITTED = 'The transaction was rolled back instead of committed';

      const once = (work) => BoundOwner.transaction(work);

      const errorOf = (query) =>
        query.then(
          () => null,
          (err) => err.nativeError ?? err,
        );

      const expectEnded = (error, message, code = 'ER_LOCK_DEADLOCK') => {
        expect(error.message).to.contain(message);
        expect(error.code).to.equal(code);
        expect(error.cause.code).to.equal(code);
      };

      const readStream = async (trx) => {
        for await (const row of Row.query(trx).stream()) {
          expect(row).to.equal(undefined);
        }
      };

      it('should fail every query and the commit', async () => {
        const events = [];
        const errors = [];

        const error = await errorOf(
          deadlock(once, async (trx) => {
            trx.afterCommit(() => events.push('commit'));
            trx.afterRollback(() => events.push('rollback'));
            await add(trx, 2);
            await errorOf(add(trx, 1));

            errors.push(
              await errorOf(add(trx, 3)),
              await errorOf(addWithKnex(trx, 3)),
              await errorOf(valuesOf(trx)),
              await errorOf(readStream(trx)),
              await errorOf(trx.transaction((nested) => add(nested, 3))),
            );
          }),
        );

        expect(errors).to.have.length(5);
        errors.forEach((it) => expectEnded(it, NOT_RUN));
        expectEnded(error, NOT_COMMITTED);
        expect(events).to.eql(['rollback']);
        expect(await valuesOf(knex)).to.eql([0, 0, 0, 0, 0, 0]);
      });

      it('should run again with attempts', async () => {
        const attempts = await deadlock(withObjection, async (trx) => {
          await add(trx, 2);
          await errorOf(add(trx, 1));
        });

        expect(attempts).to.equal(2);
        expect(await valuesOf(knex)).to.eql([1, 1, 0, 0, 0, 0]);
      });

      it('should fail the commit() of startTransaction()', async () => {
        let error;

        await deadlock(
          async (work) => {
            const trx = await BoundOwner.startTransaction();
            await work(trx);
            error = await errorOf(trx.commit());
          },
          async (trx) => {
            await add(trx, 2);
            await errorOf(add(trx, 1));
          },
        );

        expectEnded(error, NOT_COMMITTED);
        expect(await valuesOf(knex)).to.eql([0, 0, 0, 0, 0, 0]);
      });

      it('should fail the commit of a transaction of knex', async () => {
        let next;

        const error = await errorOf(
          deadlock(
            (work) => knex.transaction(work),
            async (trx) => {
              await add(trx, 2);
              await errorOf(add(trx, 1));
              next = await errorOf(addWithKnex(trx, 3));
            },
          ),
        );

        expectEnded(next, NOT_RUN);
        expectEnded(error, NOT_COMMITTED);
        expect(await valuesOf(knex)).to.eql([0, 0, 0, 0, 0, 0]);
      });

      it('should let rollback() succeed', async () => {
        await deadlock(
          async (work) => {
            const trx = await BoundOwner.startTransaction();
            await work(trx);
            await trx.rollback();
            expect(trx.isCompleted()).to.equal(true);
          },
          (trx) => errorOf(add(trx, 1)),
        );

        expect(await valuesOf(knex)).to.eql([0, 0, 0, 0, 0, 0]);
      });

      it('should fail the transaction around a nested one', async () => {
        let inner;

        const error = await errorOf(
          deadlock(once, async (trx) => {
            await add(trx, 2);
            inner = await errorOf(trx.transaction((nested) => add(nested, 1)));
          }),
        );

        expect(inner.code).to.equal('ER_LOCK_DEADLOCK');
        expect(inner.cause).to.equal(undefined);
        expectEnded(error, NOT_COMMITTED);
        expect(await valuesOf(knex)).to.eql([0, 0, 0, 0, 0, 0]);
      });

      it('should fail a nested transaction that caught it', async () => {
        let inner;

        const error = await errorOf(
          deadlock(once, async (trx) => {
            await add(trx, 2);
            inner = await errorOf(trx.transaction((nested) => errorOf(add(nested, 1))));
          }),
        );

        expectEnded(inner, NOT_COMMITTED);
        expectEnded(error, NOT_COMMITTED);
        expect(await valuesOf(knex)).to.eql([0, 0, 0, 0, 0, 0]);
      });

      // MariaDB 11.6.2 and newer end the transaction for this too.
      it('should do the same after the error for a row that has changed', async () => {
        let changed;

        const error = await errorOf(
          BoundOwner.transaction(async (trx) => {
            await valuesOf(trx);
            await add(trx, 2);
            await add(knex, 1);
            changed = await errorOf(add(trx, 1));
          }),
        );

        if (changed === null) {
          expect(error).to.equal(null);
          expect(await valuesOf(knex)).to.eql([2, 1, 0, 0, 0, 0]);
        } else {
          expect(changed.code).to.equal('ER_CHECKREAD');
          expectEnded(error, NOT_COMMITTED, 'ER_CHECKREAD');
          expect(await valuesOf(knex)).to.eql([1, 0, 0, 0, 0, 0]);
        }
      });
    });
  });
};
