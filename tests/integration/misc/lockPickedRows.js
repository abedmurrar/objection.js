const expect = require('expect.js');
const { Model } = require('../../../');

// A write that picks its rows in a derived table took shared locks of them on MySQL
// and MariaDB, and then exclusive ones to write them. Two such writes of the same rows
// ended in a deadlock.
module.exports = (session) => {
  if (!session.isMySql()) {
    return;
  }

  describe('locks of the rows that a write picks', () => {
    const { knex } = session;
    const N = 5000;
    const TABLES = ['lpr_roles', 'lpr_movies', 'lpr_people'];
    let schema;

    class Person extends Model {
      static tableName = 'lpr_people';

      static relationMappings = () => ({
        children: {
          relation: Model.HasManyRelation,
          modelClass: Person,
          join: { from: 'lpr_people.id', to: 'lpr_people.parentId' },
        },
      });
    }

    class Movie extends Model {
      static tableName = 'lpr_movies';

      static relationMappings = {
        director: {
          relation: Model.BelongsToOneRelation,
          modelClass: Person,
          join: { from: 'lpr_movies.directorId', to: 'lpr_people.id' },
        },
        actors: {
          relation: Model.ManyToManyRelation,
          modelClass: Person,
          join: {
            from: 'lpr_movies.id',
            through: { from: 'lpr_roles.movieId', to: 'lpr_roles.personId' },
            to: 'lpr_people.id',
          },
        },
      };
    }

    before(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('lpr_people', (table) => {
        table.increments('id');
        table.integer('parentId').index();
        table.integer('score');
      });
      await knex.schema.createTable('lpr_movies', (table) => {
        table.increments('id');
        table.integer('directorId').index();
        table.integer('score');
      });
      await knex.schema.createTable('lpr_roles', (table) => {
        table.integer('movieId');
        table.integer('personId').index();
        table.primary(['movieId', 'personId']);
      });

      const rowsOf = (row) => Array.from({ length: N }, (_, i) => row(i));
      const insert = (table, row) => knex.batchInsert(table, rowsOf(row), 500);
      await insert('lpr_people', (i) => ({ parentId: 1 + (i % 1000), score: i }));
      await insert('lpr_movies', (i) => ({ directorId: 1 + (i % 500), score: i }));

      for (const n of [0, 3]) {
        await insert('lpr_roles', (i) => ({ movieId: 1 + i, personId: 1 + ((i * 7 + n) % N) }));
      }

      const [[row]] = await knex.raw('select database() as name');
      schema = row.name;
    });

    after(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    // InnoDB counts the deletes that are rolled back too. When it thinks that the table is
    // empty, it reads it by another index, and two writes with different plans can deadlock
    // on the order of their locks, also those without a subquery.
    beforeEach(() => knex.raw('analyze table lpr_people, lpr_movies, lpr_roles'));

    async function inRolledBackTransaction(run) {
      const trx = await knex.transaction();

      try {
        return await run(trx);
      } finally {
        await trx.rollback();
      }
    }

    const actors = (trx) => Movie.relatedQuery('actors', trx).for([1, 2, 3]);

    const WRITES = {
      'a many-to-many delete()': (trx) => actors(trx).delete(),
      'a many-to-many patch()': (trx) => actors(trx).patch({ score: 1 }),
      'a many-to-many delete() with a limit': (trx) => actors(trx).delete().orderBy('id').limit(4),
      'a many-to-many patch() with a limit': (trx) =>
        actors(trx).patch({ score: 1 }).orderBy('id').limit(4),
      'a many-to-many delete() with withSchema()': (trx) => actors(trx).withSchema(schema).delete(),
      'a delete() with an order and a limit': (trx) =>
        Movie.query(trx).delete().where('directorId', '<', 9).orderBy('id').limit(10),
      'a patch() with an offset': (trx) =>
        Movie.query(trx)
          .patch({ score: 1 })
          .where('directorId', 2)
          .orderBy('id')
          .limit(4)
          .offset(1),
      'a delete() with joins and a limit': (trx) =>
        Movie.query(trx).delete().joinRelated('director').where('director.score', '<', 9).limit(9),
      'a delete() with a subquery and a limit': (trx) =>
        Movie.query(trx)
          .delete()
          .whereIn('directorId', Person.query().select('id').where('score', '<', 9))
          .limit(9),
      'a patch() with a whereExists() and a limit': (trx) =>
        Movie.query(trx)
          .patch({ score: 1 })
          .whereExists(Movie.relatedQuery('director').where('score', '<', 9))
          .orderBy('id')
          .limit(9),
      'a delete() that reads its own table': (trx) =>
        Person.query(trx)
          .delete()
          .where('id', '>', N - 10)
          .whereNotExists(Person.relatedQuery('children')),
      'a patch() with a value of its own table': (trx) =>
        Person.query(trx)
          .patch({ score: Person.relatedQuery('children').max('score') })
          .where('id', '<', 20),
    };

    for (const [name, write] of Object.entries(WRITES)) {
      it(`${name}, by several workers`, async () => {
        const expected = await inRolledBackTransaction(write);
        expect(expected).to.be.greaterThan(0);

        const results = new Set();
        const worker = async () => {
          for (let i = 0; i < 25; ++i) {
            try {
              results.add(await inRolledBackTransaction(write));
            } catch (err) {
              results.add(err.message.slice(-80));
            }
          }
        };

        await Promise.all([worker(), worker(), worker(), worker()]);
        expect([...results]).to.eql([expected]);
      });
    }

    it('locks the rows of the written table only on MySQL', () => {
      const lock = session.isMariaDb() ? 'for update)' : 'for update of `lpr_people`)';
      const { sql } = actors(knex).delete().orderBy('lpr_people.id').limit(4).toKnexQuery().toSQL();

      expect(sql).to.contain(`limit ? ${lock} as \`objection_limited_ids\``);
    });

    it('a table name with a schema', async () => {
      class SchemaPerson extends Person {
        static tableName = `${schema}.lpr_people`;
      }

      class SchemaMovie extends Movie {
        static relationMappings = {
          actors: {
            relation: Model.ManyToManyRelation,
            modelClass: SchemaPerson,
            join: {
              from: 'lpr_movies.id',
              through: { from: 'lpr_roles.movieId', to: 'lpr_roles.personId' },
              to: `${schema}.lpr_people.id`,
            },
          },
        };
      }

      await inRolledBackTransaction(async (trx) => {
        const actors = () => SchemaMovie.relatedQuery('actors', trx).for([1, 2, 3]);
        const count = await actors().resultSize();
        expect(await actors().patch({ score: 1 })).to.equal(count);
        expect(await actors().delete()).to.equal(count);
      });
    });

    describe('forUpdate() and forShare() with tables', () => {
      const joined = (trx, lock) =>
        Movie.query(trx).findById(1).joinRelated('director')[lock]('lpr_movies');

      it('compile to `of` on MySQL', async () => {
        const sqlOf = (query) => query.toKnexQuery().toSQL().sql;
        const lockOf = (query) => sqlOf(query).replace(/^.* from `lpr_movies` ?/, '');
        const query = () => Movie.query(knex);

        if (session.isMariaDb()) {
          expect(lockOf(query().forUpdate('lpr_movies'))).to.equal('for update');
          expect(lockOf(query().forShare('lpr_movies'))).to.equal('lock in share mode');
          return;
        }

        expect(lockOf(query().forUpdate())).to.equal('for update');
        expect(lockOf(query().forShare())).to.equal('lock in share mode');
        expect(lockOf(query().forUpdate('lpr_movies'))).to.equal('for update of `lpr_movies`');
        expect(lockOf(query().forUpdate(Movie))).to.equal('for update of `lpr_movies`');
        expect(lockOf(query().forShare(['lpr_movies', 'director']))).to.equal(
          'for share of `lpr_movies`, `director`',
        );
        expect(lockOf(query().forUpdate('lpr_movies').skipLocked())).to.equal(
          'for update of `lpr_movies` skip locked',
        );
        expect(lockOf(query().forUpdate('a` for share of `b'))).to.equal(
          'for update of `a`` for share of ``b`',
        );
      });

      for (const lock of ['forUpdate', 'forShare']) {
        it(`${lock}() leaves the rows of the other tables unlocked on MySQL`, async () => {
          await inRolledBackTransaction(async (trx) => {
            expect((await joined(trx, lock)).id).to.equal(1);

            const tryLock = (modelClass) =>
              inRolledBackTransaction((other) =>
                modelClass
                  .query(other)
                  .findById(1)
                  .forUpdate()
                  .noWait()
                  .then(
                    () => true,
                    () => false,
                  ),
              );

            expect(await tryLock(Movie)).to.equal(false);
            expect(await tryLock(Person)).to.equal(!session.isMariaDb());
          });
        });
      }
    });
  });
};
