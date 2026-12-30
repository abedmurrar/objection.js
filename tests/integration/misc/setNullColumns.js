const expect = require('expect.js');
const { Model } = require('../../../');

// `join.setNull` names the columns of a composite foreign key that removing the
// relation sets to null. Without it, a movie that belongs to a studio by
// `['studioId', 'tenantId']` loses its tenant too.
module.exports = (session) => {
  const { knex } = session;

  function createModels(setNull) {
    class Studio extends Model {
      static tableName = 'setNullStudios';

      static relationMappings = () => ({
        movies: {
          relation: Model.HasManyRelation,
          modelClass: Movie,
          join: {
            from: ['setNullStudios.id', 'setNullStudios.tenantId'],
            to: ['setNullMovies.studioId', 'setNullMovies.tenantId'],
            setNull,
          },
        },
        movie: {
          relation: Model.HasOneRelation,
          modelClass: Movie,
          join: {
            from: ['setNullStudios.id', 'setNullStudios.tenantId'],
            to: ['setNullMovies.studioId', 'setNullMovies.tenantId'],
            setNull,
          },
        },
      });
    }

    class Movie extends Model {
      static tableName = 'setNullMovies';

      static relationMappings = () => ({
        studio: {
          relation: Model.BelongsToOneRelation,
          modelClass: Studio,
          join: {
            from: ['setNullMovies.studioId', 'setNullMovies.tenantId'],
            to: ['setNullStudios.id', 'setNullStudios.tenantId'],
            setNull,
          },
        },
      });
    }

    return { Studio, Movie };
  }

  async function dropTables() {
    await knex.schema.dropTableIfExists('setNullMovies');
    await knex.schema.dropTableIfExists('setNullStudios');
  }

  const movies = async () =>
    (await knex('setNullMovies').orderBy('id')).map(
      (row) => `${row.id}/${row.studioId}/${row.tenantId}`,
    );

  const { Studio, Movie } = createModels('setNullMovies.studioId');

  for (const nullable of [true, false]) {
    describe(`join.setNull, the other column is ${nullable ? 'nullable' : 'required'}`, () => {
      before(async () => {
        await dropTables();
        await knex.schema.createTable('setNullStudios', (table) => {
          table.integer('id').primary();
          table.integer('tenantId').notNullable();
          table.unique(['id', 'tenantId']);
        });
        await knex.schema.createTable('setNullMovies', (table) => {
          table.integer('id').primary();
          table.integer('studioId');
          const tenantId = table.integer('tenantId');
          if (!nullable) {
            tenantId.notNullable();
          }
          table
            .foreign(['studioId', 'tenantId'])
            .references(['id', 'tenantId'])
            .inTable('setNullStudios');
        });
      });

      after(dropTables);

      beforeEach(async () => {
        await knex('setNullMovies').delete();
        await knex('setNullStudios').delete();
        await knex('setNullStudios').insert([
          { id: 1, tenantId: 7 },
          { id: 2, tenantId: 7 },
        ]);
        await knex('setNullMovies').insert([
          { id: 1, studioId: 1, tenantId: 7 },
          { id: 2, studioId: 2, tenantId: 7 },
        ]);
      });

      const CASES = {
        'has-many unrelate()': () =>
          Studio.relatedQuery('movies', knex)
            .for([[1, 7]])
            .unrelate(),
        'has-many $relatedQuery().unrelate()': async () =>
          (await Studio.query(knex).findById(1)).$relatedQuery('movies', knex).unrelate(),
        'has-one unrelate()': () =>
          Studio.relatedQuery('movie', knex)
            .for([[1, 7]])
            .unrelate(),
        'belongs-to-one unrelate()': () => Movie.relatedQuery('studio', knex).for(1).unrelate(),
        'belongs-to-one unrelate() with a filter': () =>
          Movie.relatedQuery('studio', knex).for([1, 2]).unrelate().where('studio.id', 1),
        'upsertGraph() of a has-many relation': () =>
          Studio.query(knex).upsertGraph({ id: 1, movies: [] }, { unrelate: true }),
        'upsertGraph() of a belongs-to-one relation': () =>
          Movie.query(knex).upsertGraph({ id: 1, studio: null }, { unrelate: true }),
        'upsertGraph() that deletes the studio': () =>
          Movie.query(knex).upsertGraph({ id: 1, studio: null }),
        'upsertGraph() with #unrelate': () =>
          Movie.query(knex).upsertGraph({ id: 1, studio: { id: 1, '#unrelate': true } }),
      };

      for (const [label, run] of Object.entries(CASES)) {
        it(`should clear only the named column: ${label}`, async () => {
          await run();
          expect(await movies()).to.eql(['1/null/7', '2/2/7']);
        });
      }

      it('should clear only the named column in the models', async () => {
        const movie = await Movie.query(knex).findById(1);
        await movie.$relatedQuery('studio', knex).unrelate();
        expect(movie).to.eql({ id: 1, studioId: null, tenantId: 7 });

        const other = await Movie.query(knex).upsertGraph(
          { id: 2, studio: null },
          { unrelate: true },
        );
        expect(other.studioId).to.equal(null);
        expect(other.tenantId).to.not.equal(null);
      });

      it('should relate, and swap the rows of a has-one relation', async () => {
        await Studio.query(knex).upsertGraph(
          [
            { id: 1, tenantId: 7, movie: { id: 2 } },
            { id: 2, tenantId: 7, movie: { id: 1 } },
          ],
          { relate: true, unrelate: true },
        );
        expect(await movies()).to.eql(['1/2/7', '2/1/7']);
      });
    });
  }

  describe('join.setNull in a mapping', () => {
    const errorOf = (modelClass, relation) => {
      try {
        modelClass.getRelation(relation);
      } catch (err) {
        return err.message;
      }
    };

    it('should accept several columns', () => {
      const setNull = ['setNullMovies.tenantId', 'setNullMovies.studioId'];
      expect(createModels(setNull).Movie.getRelation('studio').setNullIndexes).to.eql([1, 0]);
    });

    it('should reject a column that is not in the foreign key', () => {
      for (const column of ['setNullMovies.title', 'setNullStudios.id']) {
        expect(errorOf(createModels(column).Movie, 'studio')).to.contain(
          `join.setNull: ${column} must be one of the foreign key columns setNullMovies.studioId, setNullMovies.tenantId`,
        );
      }
    });

    it('should reject a column without a table', () => {
      expect(errorOf(createModels('studioId').Movie, 'studio')).to.contain('join.setNull');
    });

    it('should reject a column of the id', () => {
      const { Movie } = createModels('setNullMovies.studioId');
      class KeyedMovie extends Movie {
        static idColumn = ['studioId', 'id'];
      }

      expect(errorOf(KeyedMovie, 'studio')).to.contain(
        "join.setNull: setNullMovies.studioId is part of the id of KeyedMovie, so it can't be set to null",
      );
    });

    it('should reject it for a many-to-many relation', () => {
      class Person extends Model {
        static tableName = 'setNullPeople';
        static relationMappings = () => ({
          movies: {
            relation: Model.ManyToManyRelation,
            modelClass: Movie,
            join: {
              from: 'setNullPeople.id',
              through: { from: 'setNullActors.personId', to: 'setNullActors.movieId' },
              to: 'setNullMovies.id',
              setNull: 'setNullActors.personId',
            },
          },
        });
      }

      expect(errorOf(Person, 'movies')).to.contain(
        'Property join.setNull is not supported for this relation type.',
      );
    });
  });
};
