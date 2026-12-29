const expect = require('expect.js');
const { Model, raw, ref } = require('../../../');

// MariaDB plans the subqueries of `delete from t where ...` and `update t set ...` badly:
// before 11.1 it reads and locks the whole table, and later versions still do for an
// `exists`. objection writes them as statements of several tables there.
module.exports = (session) => {
  describe('updates and deletes with subqueries', () => {
    const { knex } = session;
    const N = 5000;
    const TABLES = ['wws_roles', 'wws_reviews', 'wws_movies', 'wws_people', 'wws_$&'];
    const VIEWS = ['wws_people_view', 'wws_movies_view'];

    class Person extends Model {
      static tableName = 'wws_people';
    }

    class Review extends Model {
      static tableName = 'wws_reviews';
    }

    class Movie extends Model {
      static tableName = 'wws_movies';

      static relationMappings = {
        director: {
          relation: Model.BelongsToOneRelation,
          modelClass: Person,
          join: { from: 'wws_movies.directorId', to: 'wws_people.id' },
        },
        reviews: {
          relation: Model.HasManyRelation,
          modelClass: Review,
          join: { from: 'wws_movies.id', to: 'wws_reviews.movieId' },
        },
        actors: {
          relation: Model.ManyToManyRelation,
          modelClass: Person,
          join: {
            from: 'wws_movies.id',
            through: { from: 'wws_roles.movieId', to: 'wws_roles.personId' },
            to: 'wws_people.id',
          },
        },
      };
    }

    // Its rows can't be picked by their ids.
    class ReviewWithoutId extends Review {
      static idColumn = null;
    }

    const rowsOf = (row) => Array.from({ length: N }, (_, i) => row(i));
    const moviesOf2003 = () => Movie.query().where('year', 2003);

    async function drop() {
      for (const view of VIEWS) {
        await knex.raw('drop view if exists ??', [view]);
      }

      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }
    }

    before(async () => {
      await drop();
      await knex.schema.createTable('wws_people', (table) => {
        table.increments('id');
        table.string('name').index();
        table.integer('score');
      });
      await knex.schema.createTable('wws_movies', (table) => {
        table.increments('id');
        table.integer('directorId').index();
        table.integer('year').index();
        table.integer('score');
      });
      await knex.schema.createTable('wws_reviews', (table) => {
        table.increments('id');
        table.integer('movieId').index();
        table.integer('score');
      });
      await knex.schema.createTable('wws_roles', (table) => {
        table.integer('movieId');
        table.integer('personId').index();
        table.primary(['movieId', 'personId']);
      });
      await knex.schema.createTable('wws_$&', (table) => {
        table.increments('id');
        table.integer('movieId');
      });

      // 5 movies of a year, 10 people of a name, 10 movies of a director, 2 reviews and
      // 2 actors of a movie.
      await knex.batchInsert(
        'wws_people',
        rowsOf((i) => ({ name: `p${i % 500}`, score: 1 })),
        200,
      );
      await knex.batchInsert(
        'wws_movies',
        rowsOf((i) => ({ directorId: 1 + (i % 500), year: 2000 + (i % 1000), score: 1 })),
        200,
      );

      for (const n of [0, 1]) {
        await knex.batchInsert(
          'wws_reviews',
          rowsOf((i) => ({ movieId: 1 + ((i * 7) % N), score: 1 })),
          200,
        );
        await knex.batchInsert(
          'wws_roles',
          rowsOf((i) => ({ movieId: 1 + i, personId: 1 + ((i * 3 + n) % N) })),
          200,
        );
      }

      await knex('wws_$&').insert([{ movieId: 4 }, { movieId: 5 }]);
      await knex.raw('create view ?? as select * from ??', ['wws_people_view', 'wws_people']);
      await knex.raw('create view ?? as select * from ??', ['wws_movies_view', 'wws_movies']);

      if (session.isMySql()) {
        await knex.raw('analyze table wws_people, wws_movies, wws_reviews, wws_roles');
      }

      // Detects MariaDB, also with the mysql2 driver.
      await Movie.query(knex).findById(1);
    });

    after(drop);

    // Runs `run` in a transaction that rolls back, and returns the update or the delete
    // that it sent.
    async function sqlOfWrite(run) {
      const writes = [];
      const trx = await knex.transaction();
      trx.on('query', ({ sql, bindings }) => {
        if (/^(update|delete)/i.test(sql)) {
          writes.push({ sql, bindings });
        }
      });

      try {
        await run(trx);
      } finally {
        await trx.rollback();
      }

      expect(writes).to.have.length(1);
      return writes[0];
    }

    async function expectNoFullScan({ sql, bindings }) {
      if (!session.isMySql()) {
        return;
      }

      const [plan] = await knex.raw(`explain format=traditional ${sql}`, bindings);
      const scans = plan.filter(
        ({ type, table }) => /^(ALL|index)$/.test(type) && table && !table.startsWith('<'),
      );

      expect(scans.map(({ table }) => `${table} in ${sql}`)).to.eql([]);
    }

    const FINDS = {
      'whereIn() with a subquery': [
        Review,
        10,
        () => Review.query().whereIn('movieId', moviesOf2003().select('id')),
      ],
      'whereExists() with a relation': [
        Movie,
        10,
        () => Movie.query().whereExists(Movie.relatedQuery('director').where('name', 'p7')),
      ],
      'whereExists() in a group': [
        Movie,
        1,
        () =>
          Movie.query()
            .where('year', 2007)
            .where((query) =>
              query.where('id', 8).whereExists(Movie.relatedQuery('director').where('name', 'p7')),
            ),
      ],
      'a has-many relation of a subquery': [
        Review,
        10,
        () => Movie.relatedQuery('reviews').for(moviesOf2003()),
      ],
      'a belongs-to-one relation of a subquery': [
        Person,
        1,
        () => Movie.relatedQuery('director').for(moviesOf2003()),
      ],
      'a many-to-many relation of an id': [Person, 2, () => Movie.relatedQuery('actors').for(5)],
      'a many-to-many relation of a subquery': [
        Person,
        10,
        () => Movie.relatedQuery('actors').for(moviesOf2003()),
      ],
      'a many-to-many relation of a model': [
        Person,
        2,
        () => Movie.fromJson({ id: 5 }).$relatedQuery('actors'),
      ],
    };

    for (const [name, [modelClass, count, find]] of Object.entries(FINDS)) {
      describe(name, () => {
        const idsOf = async (query) => (await query).map(({ id }) => id).sort((a, b) => a - b);

        it('delete()', async () => {
          const write = await sqlOfWrite(async (trx) => {
            const all = await idsOf(modelClass.query(trx));
            const found = await idsOf(find().transacting(trx));
            expect(found).to.have.length(count);

            expect(await find().transacting(trx).delete()).to.equal(count);
            expect(await idsOf(modelClass.query(trx))).to.eql(
              all.filter((id) => !found.includes(id)),
            );
          });

          await expectNoFullScan(write);
        });

        it('patch()', async () => {
          const write = await sqlOfWrite(async (trx) => {
            const found = await idsOf(find().transacting(trx));

            expect(await find().transacting(trx).patch({ score: 9 })).to.equal(count);
            expect(await idsOf(modelClass.query(trx).where('score', 9))).to.eql(found);
          });

          await expectNoFullScan(write);
        });

        const limit = Math.ceil(count / 2);
        const idColumn = `${modelClass.tableName}.id`;

        it('delete() with a limit', async () => {
          const write = await sqlOfWrite(async (trx) => {
            const all = await idsOf(modelClass.query(trx));
            const found = await idsOf(find().transacting(trx));

            expect(await find().transacting(trx).delete().limit(limit)).to.equal(limit);
            const left = new Set(await idsOf(modelClass.query(trx)));
            const deleted = all.filter((id) => !left.has(id));
            expect(deleted).to.have.length(limit);
            expect(deleted.every((id) => found.includes(id))).to.be(true);
          });

          await expectNoFullScan(write);
        });

        it('patch() with an order and a limit', async () => {
          const write = await sqlOfWrite(async (trx) => {
            const found = await idsOf(find().transacting(trx));
            const query = find().transacting(trx).patch({ score: 9 });

            expect(await query.orderBy(idColumn, 'desc').limit(limit)).to.equal(limit);
            expect(await idsOf(modelClass.query(trx).where('score', 9))).to.eql(
              found.slice(-limit),
            );
          });

          await expectNoFullScan(write);
        });
      });
    }

    it('unrelate()', async () => {
      const relations = [
        ['reviews', moviesOf2003(), 10],
        ['actors', moviesOf2003(), 10],
        ['actors', 5, 2],
      ];

      for (const [relation, owner, count] of relations) {
        const related = (trx) => Movie.relatedQuery(relation, trx).for(owner);
        const write = await sqlOfWrite(async (trx) => {
          expect(await related(trx).unrelate()).to.equal(count);
          expect(await related(trx).resultSize()).to.equal(0);
        });

        await expectNoFullScan(write);
      }
    });

    it('a value that reads a column', async () => {
      await sqlOfWrite(async (trx) => {
        const reviews = () => Movie.relatedQuery('reviews', trx).for(moviesOf2003());

        expect(await reviews().patch({ score: raw('?? + 1', ['score']) })).to.equal(10);
        expect((await reviews()).every(({ score }) => score === 2)).to.be(true);
        expect(await Review.query(trx).where('score', 2).resultSize()).to.equal(10);
      });
    });

    it('a subquery that reads the table of the write', async function () {
      // Each person of a name is found by the one before, which is deleted too.
      const others = () =>
        Person.query()
          .alias('other')
          .where('other.id', '<', ref('wws_people.id'))
          .where('other.name', 'p7');

      if (session.isMySql() && !session.isMariaDb()) {
        // MySQL has no such subquery with the columns of the outer query.
        this.skip();
      }

      await sqlOfWrite(async (trx) => {
        const query = Person.query(trx).where('name', 'p7').whereExists(others());
        expect(await query.delete()).to.equal(9);
      });
    });

    it('a table with a `$` in its name', async () => {
      class Dollar extends Model {
        static tableName = 'wws_$&';
      }

      const movies = () => moviesOf2003().select('id');
      const write = await sqlOfWrite(async (trx) => {
        expect(await Dollar.query(trx).delete().whereIn('movieId', movies())).to.equal(1);
      });

      if (session.isMariaDb()) {
        expect(write.sql.startsWith('delete `wws_$&` from `wws_$&` where')).to.be(true);
      }

      await sqlOfWrite(async (trx) => {
        const patched = Dollar.query(trx).patch({ movieId: 1 }).whereIn('movieId', movies());
        expect(await patched).to.equal(1);
      });
    });

    it('picks the rows of a limit first on MySQL and MariaDB', async function () {
      if (!session.isMySql()) {
        this.skip();
      }

      const { sql } = await sqlOfWrite((trx) =>
        Movie.query(trx)
          .delete()
          .whereExists(Movie.relatedQuery('director').where('name', 'p7'))
          .limit(2),
      );

      const picked = (lock) =>
        'where `wws_movies`.`id` in (select * from (select `wws_movies`.`id` from `wws_movies` ' +
        'where exists (select `director`.* from `wws_people` as `director` ' +
        'where `director`.`id` = `wws_movies`.`directorId` and `name` = ?) ' +
        `limit ? ${lock}) as \`objection_limited_ids\`)`;

      expect(sql).to.equal(
        session.isMariaDb()
          ? `delete \`wws_movies\` from \`wws_movies\` ${picked('for update')}`
          : `delete from \`wws_movies\` ${picked('for update of `wws_movies`')}`,
      );
    });

    describe('on MariaDB', () => {
      before(function () {
        if (!session.isMariaDb()) {
          this.skip();
        }
      });

      // The subquery of a many-to-many delete reads the deleted rows first.
      for (const [name, modify] of [
        ['without a limit', () => {}],
        ['with a limit', (query) => query.orderBy('id').limit(4)],
      ]) {
        it(`many-to-many deletes of the same rows at once, ${name}`, async () => {
          const errors = [];
          const worker = async () => {
            for (let i = 0; i < 25; ++i) {
              const trx = await knex.transaction();

              try {
                const owners = [1 + (i % 2), 2 + (i % 2), 3 + (i % 2)];
                await Movie.relatedQuery('actors', trx).for(owners).delete().modify(modify);
              } catch (err) {
                errors.push(err.message);
              } finally {
                await trx.rollback();
              }
            }
          };

          await Promise.all([worker(), worker(), worker(), worker()]);
          expect(errors).to.eql([]);
        });
      }

      it('writes a statement of several tables', async () => {
        const subquery = () => moviesOf2003().select('id');
        const sqlOf = async (run) => (await sqlOfWrite(run)).sql;

        expect(
          await sqlOf((trx) => Review.query(trx).delete().whereIn('movieId', subquery())),
        ).to.equal(
          'delete `wws_reviews` from `wws_reviews` where `movieId` in (select `id` from `wws_movies` where `year` = ?)',
        );
        expect(
          await sqlOf((trx) =>
            Review.query(trx).patch({ score: 9 }).whereIn('movieId', subquery()),
          ),
        ).to.equal(
          'update `wws_reviews` inner join (select 1 as `objectiontmp`) as `objectiontmpone` set `score` = ? where `movieId` in (select `id` from `wws_movies` where `year` = ?)',
        );
      });

      it('leaves the other writes as they are', async () => {
        const subquery = () => moviesOf2003().select('id');
        const runs = [
          (trx) => Review.query(trx).delete().where('movieId', 5),
          (trx) => Review.query(trx).delete().whereIn('movieId', [5, 6]),
          (trx) => Review.query(trx).delete().where({ movieId: 5 }),
          (trx) => ReviewWithoutId.query(trx).delete().whereIn('movieId', subquery()).limit(2),
          (trx) => Review.query(trx).patch({ score: 9 }).where('movieId', 5),
          (trx) => Review.query(trx).patch({ score: 9 }).where('movieId', 5).limit(1),
          (trx) =>
            Review.query(trx)
              .patch({ score: raw('?? + 1', ['score']) })
              .whereIn('movieId', subquery()),
          (trx) =>
            Review.query(trx)
              .patch({ score: raw('?? + 1', ['score']) })
              .whereIn('movieId', subquery())
              .limit(2),
        ];

        for (const run of runs) {
          const { sql } = await sqlOfWrite(run);
          expect(/^(delete from|update `wws_reviews` set)/.test(sql)).to.be(true);
        }
      });

      // Older versions reject a delete of several tables that reads its own table.
      for (const [name, view, modelClass, signal] of [
        ['a view of the deleted table', 'wws_people_view', Person, null],
        ['a view and an AbortSignal', 'wws_movies_view', Movie, new AbortController().signal],
      ]) {
        it(name, async () => {
          class View extends Model {
            static tableName = view;
          }

          const errors = [];
          const onError = (error) => errors.push(error.errno);
          knex.on('query-error', onError);

          try {
            for (let i = 0; i < 3; ++i) {
              const trx = await knex.transaction();

              try {
                const query = modelClass
                  .query(trx)
                  .delete()
                  .whereIn('id', View.query().select('id').where('id', '<', 11));

                if (signal !== null) {
                  query.signal(signal);
                }

                expect(await query).to.equal(10);
                expect(await modelClass.query(trx).resultSize()).to.equal(N - 10);
              } finally {
                await trx.rollback();
              }
            }
          } finally {
            knex.removeListener('query-error', onError);
          }

          // Only the first delete of the table finds out.
          expect(errors.length).to.be.lessThan(2);
        });
      }
    });
  });
};
