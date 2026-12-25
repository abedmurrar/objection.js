const expect = require('expect.js');
const { Model, raw } = require('../../../');

// `signal()` stops a query, and the queries it starts, when its AbortSignal is
// aborted. On MySQL, MariaDB and PostgreSQL a running query is cancelled on the
// server; on SQLite it finishes, and then the query rejects.
module.exports = (session) => {
  describe('signal()', () => {
    const knex = session.knex;
    const canCancel = !session.isSqlite();

    // A query that takes about 2 seconds on the server.
    const slowColumn = () => {
      if (session.isPostgres()) {
        return raw('pg_sleep(2) as slow');
      } else if (session.isMySql()) {
        return raw('sleep(2) as slow');
      } else {
        // SQLite has no sleep: a count of a few million generated rows.
        return raw(
          '(with recursive c(x) as (select 1 union all select x + 1 from c where x < 3000000) select count(*) from c) as slow',
        );
      }
    };

    class Pet extends Model {
      static tableName = 'abs_pet';

      static modifiers = {
        slow(query) {
          query.select('abs_pet.*', slowColumn());
        },
      };
    }

    class Owner extends Model {
      static tableName = 'abs_owner';

      static relationMappings = () => ({
        pets: {
          relation: Model.HasManyRelation,
          modelClass: Pet,
          join: { from: 'abs_owner.id', to: 'abs_pet.ownerId' },
        },
      });
    }

    // The queries of the server that still run the slow query.
    async function runningSlowQueries() {
      if (session.isPostgres()) {
        const { rows } = await knex.raw(
          "select count(*)::int as n from pg_stat_activity where query like '%pg_sleep(2)%' and state = 'active' and pid <> pg_backend_pid()",
        );
        return rows[0].n;
      }

      const [rows] = await knex.raw(
        "select count(*) as n from information_schema.processlist where info like '%sleep(2)%' and id <> connection_id()",
      );
      return Number(rows[0].n);
    }

    function abortAfter(ms, reason) {
      const controller = new AbortController();
      setTimeout(() => controller.abort(reason), ms);
      return controller.signal;
    }

    async function rejection(promise) {
      try {
        await promise;
      } catch (err) {
        return err;
      }

      throw new Error('expected the query to reject');
    }

    before(async () => {
      Owner.knex(knex);
      Pet.knex(knex);
      await knex.schema.dropTableIfExists('abs_pet');
      await knex.schema.dropTableIfExists('abs_owner');
      await knex.schema.createTable('abs_owner', (table) => {
        table.integer('id').primary();
        table.string('name');
      });
      await knex.schema.createTable('abs_pet', (table) => {
        table.integer('id').primary();
        table.integer('ownerId');
        table.string('name');
      });
    });

    beforeEach(async () => {
      await knex('abs_pet').delete();
      await knex('abs_owner').delete();
      await knex('abs_owner').insert([
        { id: 1, name: 'Ada' },
        { id: 2, name: 'Sam' },
        { id: 3, name: 'Lia' },
      ]);
      await knex('abs_pet').insert([{ id: 1, ownerId: 1, name: 'Rex' }]);
    });

    after(async () => {
      await knex.schema.dropTableIfExists('abs_pet');
      await knex.schema.dropTableIfExists('abs_owner');
    });

    it('rejects with the reason of an aborted signal, without running a query', async () => {
      const queries = [];
      const onQuery = (query) => queries.push(query.sql);
      knex.on('query', onQuery);

      try {
        const err = await rejection(Owner.query().signal(AbortSignal.abort()));
        expect(err.name).to.equal('AbortError');

        const reason = new Error('the request was closed');
        expect(await rejection(Owner.query().findById(1).signal(AbortSignal.abort(reason)))).to.be(
          reason,
        );
        expect(await rejection(Owner.query().signal(AbortSignal.abort(reason)).resultSize())).to.be(
          reason,
        );
      } finally {
        knex.removeListener('query', onQuery);
      }

      expect(queries).to.eql([]);
    });

    it('expects an AbortSignal', () => {
      expect(() => Owner.query().signal({ aborted: false })).to.throwException((err) => {
        expect(err).to.be.a(TypeError);
        expect(err.message).to.equal('signal() expects an AbortSignal');
      });
    });

    it('resolves as usual when the signal isn`t aborted', async () => {
      const controller = new AbortController();
      const owners = await Owner.query().signal(controller.signal).orderBy('id');
      expect(owners.map((it) => it.name)).to.eql(['Ada', 'Sam', 'Lia']);

      // An abort after the query has ended changes nothing for the next ones.
      controller.abort();
      expect(await Owner.query().resultSize()).to.equal(3);
    });

    it('stops the queries that a query starts after the abort', async () => {
      const controller = new AbortController();

      class AbortingOwner extends Owner {
        static async afterInsert(args) {
          await super.afterInsert(args);
          controller.abort();
        }
      }

      const err = await rejection(
        AbortingOwner.query()
          .insertGraph({ id: 4, name: 'Omar', pets: [{ id: 2, name: 'Tom' }] })
          .signal(controller.signal),
      );

      expect(err.name).to.equal('AbortError');
      expect(await Pet.query().where('ownerId', 4)).to.eql([]);
    });

    it('rejects a stream with the reason, without the models it buffered', async () => {
      const controller = new AbortController();
      const names = [];

      const err = await rejection(
        (async () => {
          for await (const owner of Owner.query()
            .orderBy('id')
            .signal(controller.signal)
            .stream()) {
            names.push(owner.name);
            controller.abort();
          }
        })(),
      );

      expect(err.name).to.equal('AbortError');
      expect(names).to.eql(['Ada']);
    });

    if (canCancel) {
      it('cancels a running query on the server', async () => {
        const started = Date.now();
        const err = await rejection(
          Owner.query().select('*', slowColumn()).findById(1).signal(abortAfter(100)),
        );

        expect(err.name).to.equal('AbortError');
        expect(Date.now() - started).to.be.below(1500);
        expect(await runningSlowQueries()).to.equal(0);
        expect(await Owner.query().resultSize()).to.equal(3);
      });

      it('cancels a running query of withGraphFetched()', async () => {
        const started = Date.now();
        const reason = new Error('stop');
        const err = await rejection(
          Owner.query().findById(1).withGraphFetched('pets(slow)').signal(abortAfter(100, reason)),
        );

        expect(err).to.be(reason);
        expect(Date.now() - started).to.be.below(1500);
        expect(await runningSlowQueries()).to.equal(0);
      });

      it('cancels a running query of a transaction, which rolls back', async () => {
        const started = Date.now();
        const err = await rejection(
          Owner.transaction(async (trx) => {
            await Owner.query(trx).insert({ id: 5, name: 'Nina' });
            await Owner.query(trx).select('*', slowColumn()).findById(1).signal(abortAfter(100));
          }),
        );

        expect(err.name).to.equal('AbortError');
        expect(Date.now() - started).to.be.below(1500);
        expect(await Owner.query().findById(5)).to.be(undefined);
      });

      it('doesn`t lend the connection of a cancelled query again', async () => {
        const released = [];
        const releaseConnection = knex.client.releaseConnection;
        knex.client.releaseConnection = function (connection) {
          released.push(connection);
          return releaseConnection.call(this, connection);
        };

        try {
          await rejection(
            Owner.query().select('*', slowColumn()).findById(1).signal(abortAfter(100)),
          );
        } finally {
          knex.client.releaseConnection = releaseConnection;
        }

        expect(released).to.have.length(1);
        expect(released[0].__knex__disposed).to.match(/AbortSignal was aborted/);
      });
    } else {
      it('lets a running query finish, and then rejects', async () => {
        const started = Date.now();
        let finished = 0;
        const onResponse = () => {
          finished = Date.now();
        };
        knex.on('query-response', onResponse);

        try {
          const err = await rejection(
            Owner.query().select('*', slowColumn()).findById(1).signal(abortAfter(10)),
          );
          expect(err.name).to.equal('AbortError');
        } finally {
          knex.removeListener('query-response', onResponse);
        }

        expect(finished).to.be.above(started);
      });
    }
  });
};
