const { setTimeout: sleep } = require('node:timers/promises');
const expect = require('expect.js');
const Knex = require('knex');
const { Model } = require('../../../');

// Every way to run a query, ended in every way, with a pool of one connection.
// A query that keeps its connection takes it from every query after it, so
// each test ends with the connection back in the pool, and used once more.
module.exports = (session) => {
  describe('the connection of a query goes back to the pool', () => {
    const canBeSlow = !session.isSqlite();
    // True for no row, after 2 seconds.
    const SLOW = session.isPostgres() ? 'pg_sleep(2) is null' : 'sleep(2) = 2';

    class Movie extends Model {
      static tableName = 'pool_movie';
    }

    class Studio extends Model {
      static tableName = 'pool_studio';

      static relationMappings = () => ({
        movies: {
          relation: Model.HasManyRelation,
          modelClass: Movie,
          join: { from: 'pool_studio.id', to: 'pool_movie.studioId' },
        },
      });
    }

    // `slow`: the query with a condition that takes 2 seconds. `fails`: a query
    // that fails in the middle, instead of one of a schema that doesn't exist.
    const WAYS = {
      find: { run: () => Studio.query(), slow: () => Studio.query().whereRaw(SLOW) },
      'findById()': {
        run: () => Studio.query().findById(1),
        slow: () => Studio.query().findById(1).whereRaw(SLOW),
      },
      'page()': {
        run: () => Studio.query().page(0, 1),
        slow: () => Studio.query().page(0, 1).whereRaw(SLOW),
      },
      'cursorPage()': {
        run: () => Studio.query().cursorPage(1),
        slow: () => Studio.query().cursorPage(1).whereRaw(SLOW),
      },
      'count()': {
        run: () => Studio.query().count().first(),
        slow: () => Studio.query().count().first().whereRaw(SLOW),
      },
      'withGraphFetched()': {
        run: () => Studio.query().withGraphFetched('movies'),
        slow: () => Studio.query().withGraphFetched('movies').whereRaw(SLOW),
      },
      'withGraphJoined()': {
        run: () => Studio.query().withGraphJoined('movies'),
        slow: () => Studio.query().withGraphJoined('movies').whereRaw(SLOW),
      },
      'relatedQuery()': {
        run: () => Studio.relatedQuery('movies').for(1),
        slow: () => Studio.relatedQuery('movies').for(1).whereRaw(SLOW),
      },
      'insert()': { run: () => Movie.query().insert({ title: 'Dune' }) },
      'insertAndFetch()': { run: () => Movie.query().insertAndFetch({ title: 'Dune' }) },
      'insert() of a list': {
        run: () => Movie.query().insertGraph([{ title: 'Dune' }, { title: 'Heat' }]),
        fails: () => Movie.query().insertGraph([{ title: 'Dune' }, { noColumn: 1 }]),
      },
      'patch()': {
        run: () => Movie.query().patch({ title: 'Alien' }).where('id', 1),
        slow: () => Movie.query().patch({ title: 'Alien' }).where('id', 1).whereRaw(SLOW),
        writes: true,
      },
      'patchAndFetchById()': {
        run: () => Movie.query().patchAndFetchById(1, { title: 'Alien' }),
        slow: () => Movie.query().patchAndFetchById(1, { title: 'Alien' }).whereRaw(SLOW),
        writes: true,
      },
      'delete()': {
        run: () => Movie.query().delete().where('title', 'Dune'),
        slow: () => Movie.query().deleteById(1).whereRaw(SLOW),
        writes: true,
      },
      'insertGraph()': {
        run: () => Studio.query().insertGraph({ name: 'New', movies: [{ title: 'Dune' }] }),
        fails: () => Studio.query().insertGraph({ name: 'New', movies: [{ noColumn: 1 }] }),
      },
      'upsertGraph()': {
        run: () => Studio.query().upsertGraph({ id: 1, movies: [{ id: 1, title: 'Alien' }] }),
        fails: () =>
          Studio.query().upsertGraph({ id: 1, movies: [{ id: 1, title: 'Alien', noColumn: 1 }] }),
      },
    };

    let knex;

    before(async () => {
      const { schema } = session.knex;
      await schema.dropTableIfExists('pool_movie');
      await schema.dropTableIfExists('pool_studio');
      await schema.createTable('pool_studio', (table) => {
        table.increments('id').primary();
        table.string('name');
      });
      await schema.createTable('pool_movie', (table) => {
        table.increments('id').primary();
        table.integer('studioId');
        table.string('title');
      });
      await session.knex('pool_studio').insert([{ name: 'A24' }, { name: 'Pixar' }]);
      await session.knex('pool_movie').insert([{ studioId: 1, title: 'Alien' }]);

      const config = session.opt.knexConfig;
      knex = Knex({
        ...config,
        pool: { ...config.pool, min: 0, max: 1 },
        acquireConnectionTimeout: 3000,
      });
      Movie.knex(knex);
      Studio.knex(knex);
    });

    after(async () => {
      await knex.destroy();
      await session.knex.schema.dropTableIfExists('pool_movie');
      await session.knex.schema.dropTableIfExists('pool_studio');
    });

    afterEach(async () => {
      const { pool } = knex.client;

      // The pool gets a connection back just after the query has settled.
      for (let i = 0; i < 100 && pool.numUsed() + pool.numPendingAcquires() > 0; ++i) {
        await sleep(10);
      }

      expect([pool.numUsed(), pool.numPendingAcquires()]).to.eql([0, 0]);
      await knex.raw('select 1 as one');
    });

    async function rejection(promise) {
      try {
        await promise;
      } catch (err) {
        return err;
      }

      throw new Error('should have rejected');
    }

    for (const [title, { run, fails, slow, writes }] of Object.entries(WAYS)) {
      describe(title, () => {
        it('that succeeds', async () => {
          await run();
        });

        it('that the database rejects', async () => {
          await rejection(fails ? fails() : run().withSchema('pool_missing'));
        });

        it('that a hook rejects', async () => {
          const error = new Error('from a hook');
          const throwError = () => {
            throw error;
          };

          expect(await rejection(run().runBefore(throwError))).to.be(error);
          expect(await rejection(run().runAfter(throwError))).to.be(error);
        });

        it('that is aborted while it waits for the connection', async () => {
          const trx = await knex.transaction();
          const controller = new AbortController();
          const reason = new Error('nobody waits');
          const error = rejection(run().signal(controller.signal));
          await sleep(5);
          controller.abort(reason);

          expect(await error).to.be(reason);
          await trx.rollback();
        });

        if (slow && canBeSlow) {
          it('that is aborted while it runs', async () => {
            const controller = new AbortController();
            const reason = new Error('nobody waits');
            const error = rejection(slow().signal(controller.signal));
            await sleep(50);
            controller.abort(reason);

            expect(await error).to.be(reason);
          });

          it('that runs out of time', async () => {
            // Without `cancel`, a write keeps its row locks for the 2 seconds.
            await rejection(writes ? slow().timeout(50, { cancel: true }) : slow().timeout(50));
          });
        }
      });
    }

    describe('transaction()', () => {
      const insert = (trx) => Movie.query(trx).insert({ title: 'Dune' });
      const fail = (trx) => Movie.query(trx).insert({ noColumn: 1 });

      it('that commits', async () => {
        await Movie.transaction(insert);
        await Movie.transaction((trx) => trx.transaction(insert));
      });

      it('that rolls back', async () => {
        await rejection(Movie.transaction(fail));
        await rejection(Movie.transaction((trx) => trx.transaction(fail)));
      });

      it('that was started without a callback', async () => {
        const first = await Movie.startTransaction();
        await insert(first);
        await first.commit();

        const second = await Movie.startTransaction();
        await rejection(fail(second));
        await second.rollback();
      });

      it('that fails to start', async () => {
        await rejection(Movie.transaction(insert, { isolationLevel: 'unknown' }));
        await rejection(Movie.startTransaction({ isolationLevel: 'unknown' }));
      });
    });

    describe('stream()', () => {
      async function read(query, onModel = () => {}) {
        for await (const model of query.stream()) {
          if (onModel(model) === false) {
            break;
          }
        }
      }

      it('that is read to the end', () => read(Studio.query()));

      it('that stops early', () => read(Studio.query(), () => false));

      it('whose loop throws', async () => {
        const error = new Error('from the loop');

        expect(
          await rejection(
            read(Studio.query(), () => {
              throw error;
            }),
          ),
        ).to.be(error);
      });

      it('that the database rejects', async () => {
        await rejection(read(Studio.query().whereRaw('noColumn = 1')));
      });

      it('that is aborted while it waits for the connection', async () => {
        const trx = await knex.transaction();
        const controller = new AbortController();
        const reason = new Error('nobody waits');
        const error = rejection(read(Studio.query().signal(controller.signal)));
        await sleep(5);
        controller.abort(reason);

        expect(await error).to.be(reason);
        await trx.rollback();
      });

      if (canBeSlow) {
        it('that is aborted while it runs', async () => {
          const controller = new AbortController();
          const reason = new Error('nobody waits');
          const error = rejection(read(Studio.query().whereRaw(SLOW).signal(controller.signal)));
          await sleep(50);
          controller.abort(reason);

          expect(await error).to.be(reason);
        });
      }
    });
  });
};
