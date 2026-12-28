const expect = require('expect.js');
const { Model, ref } = require('../../../');

// `Model.useSqlCache` with the joins of relations: `withGraphJoined()` and
// `joinRelated()`. The key of a query has the tables and columns of its joins,
// so each query is compared with the same one of classes without a cache.
module.exports = (session) => {
  describe('Model.useSqlCache with joined relations', () => {
    const knex = session.knex;
    const TABLES = ['scjCast', 'scjReview', 'scjMovie', 'scjPerson', 'scjNote'];
    // MySQL returns the columns of a table in any order. These have one order for
    // the classes with the cache and those without, and aren't looked up.
    const COLUMNS = {
      scjPerson: ['id', 'name'],
      scjMovie: ['id', 'title', 'directorId'],
      scjReview: ['id', 'movieId', 'authorId', 'stars'],
    };
    let compiles;
    let queries;
    let restoreCompiler;

    function defineModels(useSqlCache) {
      class Base extends Model {
        static useSqlCache = useSqlCache;
        static modifiers = {
          good: (query) => query.where('stars', '>', 3),
        };

        static tableMetadata() {
          return { columns: COLUMNS[this.tableName] };
        }

        static async fetchTableMetadata() {
          return this.tableMetadata();
        }
      }

      class Person extends Base {
        static tableName = 'scjPerson';
      }

      class Review extends Base {
        static tableName = 'scjReview';
        static relationMappings = {
          author: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'scjReview.authorId', to: 'scjPerson.id' },
          },
        };
      }

      class Movie extends Base {
        static tableName = 'scjMovie';
        static relationMappings = {
          director: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'scjMovie.directorId', to: 'scjPerson.id' },
          },
          reviews: {
            relation: Model.HasManyRelation,
            modelClass: Review,
            join: { from: 'scjMovie.id', to: 'scjReview.movieId' },
          },
          goodReviews: {
            relation: Model.HasManyRelation,
            modelClass: Review,
            modify: 'good',
            join: { from: 'scjMovie.id', to: 'scjReview.movieId' },
          },
          actors: {
            relation: Model.ManyToManyRelation,
            modelClass: Person,
            join: {
              from: 'scjMovie.id',
              through: { from: 'scjCast.movieId', to: 'scjCast.personId', extra: ['role'] },
              to: 'scjPerson.id',
            },
          },
        };
      }

      return Movie;
    }

    const Uncached = defineModels(false);

    before(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('scjPerson', (table) => {
        table.integer('id').primary();
        table.string('name');
      });
      await knex.schema.createTable('scjMovie', (table) => {
        table.integer('id').primary();
        table.string('title');
        table.integer('directorId');
      });
      await knex.schema.createTable('scjReview', (table) => {
        table.integer('id').primary();
        table.integer('movieId');
        table.integer('authorId');
        table.integer('stars');
      });
      await knex.schema.createTable('scjCast', (table) => {
        table.integer('movieId');
        table.integer('personId');
        table.string('role');
      });
      await knex.schema.createTable('scjNote', (table) => {
        table.integer('id').primary();
        // In a key, it must not look like `ref('id')`.
        table.integer('ref:id');
      });

      const ids = [1, 2, 3, 4];
      await knex('scjPerson').insert(ids.map((id) => ({ id, name: `p${id}` })));
      await knex('scjMovie').insert(
        ids.map((id) => ({
          id,
          title: `m${id}`,
          directorId: id === 4 ? null : id,
        })),
      );
      await knex('scjNote').insert(ids.map((id) => ({ id, 'ref:id': id * 10 })));
      await knex('scjReview').insert(
        Array.from({ length: 9 }, (_, i) => ({
          id: i + 1,
          movieId: (i % 3) + 1,
          authorId: (i % 4) + 1,
          stars: (i % 5) + 1,
        })),
      );
      await knex('scjCast').insert(
        ids.flatMap((movieId) =>
          ids
            .filter((personId) => personId < movieId)
            .map((personId) => ({ movieId, personId, role: `r${personId}` })),
        ),
      );
    });

    after(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    beforeEach(() => {
      compiles = 0;
      queries = [];
      const client = knex.client;
      const queryCompiler = client.queryCompiler;
      client.queryCompiler = function (...args) {
        compiles++;
        return queryCompiler.apply(this, args);
      };
      restoreCompiler = () => {
        client.queryCompiler = queryCompiler;
      };
      knex.on('query', onQuery);
    });

    afterEach(() => {
      restoreCompiler();
      knex.off('query', onQuery);
    });

    function onQuery({ sql, bindings }) {
      queries.push({ sql, bindings });
    }

    // Runs the query with each of the values, and returns how many times knex
    // compiled SQL after the first one, with the cache. Each finds the rows, with
    // the SQL and the bindings, that it has without the cache.
    async function compilesOf(build, values) {
      const Movie = defineModels(true);
      const expected = [];

      for (const value of values) {
        queries = [];
        const rows = JSON.stringify(await build(Uncached.query(knex), value));
        expected.push({ rows, queries });
      }

      expect(expected.some(({ rows }) => rows !== '[]')).to.be(true);
      queries = [];
      await build(Movie.query(knex), values[0]);
      compiles = 0;

      for (const [i, value] of values.entries()) {
        queries = [];
        const rows = JSON.stringify(await build(Movie.query(knex), value));
        expect({ rows, queries }).to.eql(expected[i]);
      }

      return compiles;
    }

    const ids = [1, 2, 3, 4];

    it('caches withGraphJoined() of each kind of relation', async () => {
      for (const relation of ['director', 'reviews', 'actors']) {
        const compiled = await compilesOf(
          (query, id) => query.findById(id).withGraphJoined(relation).orderBy(`${relation}.id`),
          ids,
        );
        expect(compiled).to.be(0);
      }
    });

    it('caches a nested graph, filtered and sorted by the columns of its relations', async () => {
      const compiled = await compilesOf(
        (query, name) =>
          query
            .withGraphJoined('[director, reviews.author]')
            .where('reviews:author.name', name)
            .where('director.id', '<', 4)
            .orderBy(['scjMovie.id', 'reviews.id']),
        ['p1', 'p2', 'p3'],
      );
      // An order of several columns isn't cached.
      expect(compiled).to.be.greaterThan(0);

      expect(
        await compilesOf(
          (query, name) =>
            query
              .withGraphJoined('[director, reviews.author]')
              .where('reviews:author.name', name)
              .where('director.id', '<', 4)
              .orderBy('scjMovie.id')
              .orderBy('reviews.id'),
          ['p1', 'p2', 'p3'],
        ),
      ).to.be(0);
    });

    it('has a shape for each join operation, alias and option', async () => {
      const Movie = defineModels(true);
      const builds = [
        (query) => query.withGraphJoined('reviews'),
        (query) => query.withGraphJoined('reviews', { joinOperation: 'innerJoin' }),
        (query) => query.withGraphJoined('reviews', { aliases: { reviews: 'r' } }),
        (query) => query.withGraphJoined('reviews', { minimize: true }),
        (query) => query.withGraphJoined('reviews', { separator: '_' }),
        (query) => query.withGraphJoined('reviews as notes'),
        (query) => query.withGraphJoined('[reviews.author, director]'),
        (query) => query.withGraphJoined('[director, reviews.author]'),
        (query) => query.withGraphJoined('goodReviews'),
        (query) => query.withGraphJoined('reviews(good)'),
        (query) => query.select('title').withGraphJoined('reviews'),
        (query) => query.joinRelated('reviews'),
        (query) => query.leftJoinRelated('reviews'),
        (query) => query.joinRelated('actors').select('actors.name'),
      ];
      const sqls = new Set();

      for (let run = 0; run < 3; ++run) {
        for (const build of builds) {
          const sorted = async (models) =>
            (await build(models.query(knex))).map((it) => JSON.stringify(it)).sort();
          queries = [];
          const expected = await sorted(Uncached);
          const { sql } = queries.at(-1);
          expect(await sorted(Movie)).to.eql(expected);
          expect(queries.at(-1).sql).to.be(sql);
          sqls.add(sql);
        }
      }

      expect(sqls.size).to.be(builds.length);
    });

    it('caches joinRelated(), not one with conditions of its own', async () => {
      const joined = (query, stars) =>
        query.joinRelated('reviews').where('reviews.stars', stars).orderBy('scjMovie.id');
      expect(await compilesOf(joined, [1, 2, 3])).to.be(0);

      const withCondition = (query, stars) =>
        query
          .joinRelated('reviews', { on: { reviews: (join) => join.onVal('reviews.stars', stars) } })
          .orderBy('scjMovie.id');
      expect(await compilesOf(withCondition, [1, 2, 3])).to.be.greaterThan(0);
    });

    it('caches the count of a joined graph', async () => {
      const count = (query, id) =>
        query.withGraphJoined('reviews').where('scjMovie.id', '<', id).resultSize();
      expect(await compilesOf(count, [2, 3, 4])).to.be(0);
    });

    it('builds the relations with a modifier as usual', async () => {
      for (const relation of ['goodReviews', 'reviews(good)']) {
        const alias = relation.replace(/\(.*/, '');
        const compiled = await compilesOf(
          (query, id) => query.findById(id).withGraphJoined(relation).orderBy(`${alias}.id`),
          ids,
        );
        expect(compiled).to.be.greaterThan(0);
      }
    });

    it('does not take a column for a reference', async () => {
      class Note extends Model {
        static tableName = 'scjNote';
        static useSqlCache = true;
      }

      for (let run = 0; run < 2; ++run) {
        const find = () => Note.query(knex).where('id', 2);
        const [column] = await find().select('ref:id as x');
        const [reference] = await find().select(ref('id').as('x'));
        const byColumn = await Note.query(knex).select('id').whereComposite('ref:id', 20);

        expect([column.x, reference.x, byColumn[0].id]).to.eql([20, 2, 2]);
      }
    });
  });
};
