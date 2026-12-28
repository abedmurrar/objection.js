const expect = require('expect.js');
const fc = require('fast-check');
const { Model, raw } = require('../../../');

// `joinLateral(subquery)` must give each row of the find the rows that the
// subquery finds for it alone, for random finds and subqueries.
//
// LATERAL_FUZZ_RUNS sets the number of random queries (150 by default), and
// LATERAL_FUZZ_SEED the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.LATERAL_FUZZ_SEED || 2626);
const RUNS = Number(process.env.LATERAL_FUZZ_RUNS || 150);

module.exports = (session) => {
  describe('joinLateral() of random subqueries', function () {
    this.timeout(300000);

    const { knex } = session;

    class Person extends Model {
      static tableName = 'jlf_people';
    }

    class Review extends Model {
      static tableName = 'jlf_reviews';
      static relationMappings = {
        author: {
          relation: Model.BelongsToOneRelation,
          modelClass: Person,
          join: { from: 'jlf_reviews.authorId', to: 'jlf_people.id' },
        },
      };
    }

    class Movie extends Model {
      static tableName = 'jlf_movies';
      static relationMappings = {
        reviews: {
          relation: Model.HasManyRelation,
          modelClass: Review,
          join: { from: 'jlf_movies.id', to: 'jlf_reviews.movieId' },
        },
      };
    }

    const BoundReview = Review.bindKnex(knex);
    const BoundMovie = Movie.bindKnex(knex);

    const drop = async () => {
      for (const table of ['jlf_reviews', 'jlf_movies', 'jlf_people']) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async function () {
      // MariaDB and SQLite have no `LATERAL`. With mysql2, a MariaDB server is
      // known after the first query.
      await knex.raw('select 1');

      if (!session.isPostgres() && (!session.isMySql() || session.isMariaDb())) {
        this.skip();
      }

      await drop();
      await knex.schema.createTable('jlf_people', (table) => {
        table.integer('id').primary();
        table.string('name', 20);
      });
      await knex.schema.createTable('jlf_movies', (table) => {
        table.integer('id').primary();
        table.integer('year');
      });
      await knex.schema.createTable('jlf_reviews', (table) => {
        table.integer('id').primary();
        table.integer('movieId');
        table.integer('authorId');
        table.integer('stars');
      });
      await knex('jlf_people').insert([
        { id: 1, name: "it's 1?" },
        { id: 2, name: 'p2' },
        { id: 3, name: null },
      ]);
      await knex('jlf_movies').insert(
        Array.from({ length: 6 }, (_, i) => ({ id: i + 1, year: i % 4 === 3 ? null : 2000 + i })),
      );
      await knex('jlf_reviews').insert(
        Array.from({ length: 18 }, (_, i) => ({
          id: i + 1,
          movieId: ((i * i) % 7) + 1,
          authorId: i % 5 === 0 ? null : (i % 3) + 1,
          stars: i % 6 === 0 ? null : (i % 5) + 1,
        })),
      );
    });

    after(drop);

    // Each subquery selects `a` and `b`, of the reviews of one movie: the movie
    // of the outer row, or the one with an id.
    const SUBQUERIES = {
      rows: (reviews) => reviews().select('reviews.id as a', 'stars as b'),
      expressions: (reviews) =>
        reviews().select('reviews.id as a', raw('coalesce(??, ?) + ?', ['stars', 7, 1]).as('b')),
      distinct: (reviews) => reviews().distinct('authorId as a', 'stars as b'),
      count: (reviews) => reviews().count('* as a').max('stars as b'),
      groups: (reviews) =>
        reviews()
          .select('authorId as a')
          .count('* as b')
          .groupBy('authorId')
          .havingRaw('count(*) >= ?', [1]),
      joinRelated: (reviews) =>
        reviews().joinRelated('author').select('reviews.id as a', 'author.id as b'),
      leftJoinRelated: (reviews) =>
        reviews().leftJoinRelated('author').select('reviews.id as a', 'author.id as b'),
      whereExists: (reviews) =>
        reviews()
          .select('reviews.id as a', 'stars as b')
          .whereExists(BoundReview.relatedQuery('author').where('name', "it's 1?")),
      from: (reviews) =>
        BoundReview.query()
          .from(reviews().select('reviews.id', 'stars').as('found'))
          .select('id as a', 'stars as b'),
    };

    const filter = fc.record({
      method: fc.constantFrom('where', 'whereNot', 'orWhere'),
      operator: fc.constantFrom('<', '>=', '='),
      value: fc.integer({ min: 1, max: 5 }),
    });

    const query = fc.record({
      shape: fc.constantFrom(...Object.keys(SUBQUERIES)),
      reviewFilters: fc.array(filter, { maxLength: 2 }),
      movieFilters: fc.array(filter, { maxLength: 2 }),
      limit: fc.option(fc.integer({ min: 1, max: 3 }), { nil: undefined }),
      offset: fc.option(fc.integer({ min: 1, max: 2 }), { nil: undefined }),
      left: fc.boolean(),
      minA: fc.option(fc.integer({ min: 1, max: 9 }), { nil: undefined }),
      related: fc.boolean(),
    });

    const addFilters = (builder, column, filters) =>
      builder.where((group) => {
        for (const { method, operator, value } of filters) {
          group[method](column, operator, value);
        }
      });

    // The subquery, for the movie of the outer row or for the one with an id. The
    // table has the name of the relation, as in a relation query.
    const subquery = ({ shape, reviewFilters, limit, offset, related }, movieId) => {
      const reviews = () => {
        const found =
          movieId !== undefined
            ? BoundReview.query().alias('reviews').where('reviews.movieId', movieId)
            : related
              ? BoundMovie.relatedQuery('reviews')
              : BoundReview.query()
                  .alias('reviews')
                  .whereColumn('reviews.movieId', 'jlf_movies.id');

        return addFilters(found, 'reviews.stars', reviewFilters);
      };
      const found = SUBQUERIES[shape](reviews);

      if (limit !== undefined) {
        // By both columns, so rows that tie are equal.
        found.orderBy(['a', 'b']);
        found.limit(limit);

        if (offset !== undefined) {
          found.offset(offset);
        }
      }

      return found;
    };

    const movies = ({ movieFilters }) =>
      addFilters(BoundMovie.query(), 'jlf_movies.id', movieFilters);

    const number = (value) => (value === null ? null : Number(value));
    const sorted = (rows) => rows.map((row) => JSON.stringify(row)).sort();

    const joined = async (it) => {
      const { left, minA } = it;
      const found = movies(it).select('jlf_movies.id', 'found.a', 'found.b');
      const on =
        minA === undefined ? undefined : (join) => join.on('found.a', '>=', raw('?', [minA]));

      found[left ? 'leftJoinLateral' : 'joinLateral'](subquery(it).as('found'), on);
      return (await found).map(({ id, a, b }) => [id, number(a), number(b)]);
    };

    const oneByOne = async (it) => {
      const rows = [];

      for (const { id } of await movies(it)) {
        const found = (await subquery(it, id))
          .map(({ a, b }) => [id, number(a), number(b)])
          .filter(([, a]) => it.minA === undefined || (a !== null && a >= it.minA));

        rows.push(...(found.length === 0 && it.left ? [[id, null, null]] : found));
      }

      return rows;
    };

    it('should join the rows that the subquery finds for each row', async () => {
      await fc.assert(
        fc.asyncProperty(query, async (it) => {
          expect(sorted(await joined(it))).to.eql(sorted(await oneByOne(it)));
        }),
        { seed: SEED, numRuns: RUNS },
      );
    });
  });
};
