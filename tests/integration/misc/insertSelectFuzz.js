const expect = require('expect.js');
const fc = require('fast-check');
const { Model, raw, val } = require('../../../');

// `insertSelect(columns, query)` must insert the rows that the query finds, in
// its order, and resolve to their number, for random queries.
//
// INSERT_SELECT_FUZZ_RUNS sets the number of random queries (200 by default),
// and INSERT_SELECT_FUZZ_SEED the seed. A failure prints the seed and the
// smallest case.
const SEED = Number(process.env.INSERT_SELECT_FUZZ_SEED || 2424);
const RUNS = Number(process.env.INSERT_SELECT_FUZZ_RUNS || 200);

module.exports = (session) => {
  describe('insertSelect() of random queries', function () {
    this.timeout(300000);

    const { knex } = session;

    class Copy extends Model {
      static tableName = 'isf_copies';
    }

    class Person extends Model {
      static tableName = 'isf_people';
    }

    class Movie extends Model {
      static tableName = 'isf_movies';
      static relationMappings = {
        director: {
          relation: Model.BelongsToOneRelation,
          modelClass: Person,
          join: { from: 'isf_movies.directorId', to: 'isf_people.id' },
        },
        actors: {
          relation: Model.ManyToManyRelation,
          modelClass: Person,
          join: {
            from: 'isf_movies.id',
            through: { from: 'isf_roles.movieId', to: 'isf_roles.personId', extra: ['part'] },
            to: 'isf_people.id',
          },
        },
      };
    }

    const BoundCopy = Copy.bindKnex(knex);
    const BoundMovie = Movie.bindKnex(knex);

    const drop = async () => {
      for (const table of ['isf_copies', 'isf_roles', 'isf_movies', 'isf_people']) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async () => {
      await drop();
      await knex.schema.createTable('isf_copies', (table) => {
        table.increments('id');
        table.string('text', 40);
        table.integer('a');
        table.integer('b');
      });
      await knex.schema.createTable('isf_people', (table) => {
        table.integer('id').primary();
        table.string('name', 20);
      });
      await knex.schema.createTable('isf_movies', (table) => {
        table.integer('id').primary();
        table.string('title', 20);
        table.integer('year');
        table.integer('directorId');
      });
      await knex.schema.createTable('isf_roles', (table) => {
        table.integer('movieId');
        table.integer('personId');
        table.integer('part');
        table.primary(['movieId', 'personId', 'part']);
      });
      await knex('isf_people').insert(
        [1, 2, 3, 4].map((id) => ({ id, name: id === 4 ? null : `it's ${id % 3}?` })),
      );
      await knex('isf_movies').insert(
        Array.from({ length: 14 }, (_, i) => ({
          id: i + 1,
          title: i % 5 === 0 ? null : `t${i % 3}`,
          year: i % 4 === 0 ? null : 2000 + (i % 3),
          directorId: i % 6 === 0 ? null : (i % 4) + 1,
        })),
      );
      await knex('isf_roles').insert(
        Array.from({ length: 14 }, (_, i) => i + 1).flatMap((movieId) =>
          [1, 2, 3, 4]
            .filter((personId) => (movieId * personId) % 3 === 1)
            .flatMap((personId) =>
              (movieId % 2 ? [1, 2] : [1]).map((part) => ({ movieId, personId, part })),
            ),
        ),
      );
    });

    after(drop);

    const where = fc.oneof(
      fc.record({
        method: fc.constantFrom('where', 'orWhere', 'whereNot'),
        column: fc.constantFrom('id', 'year', 'directorId'),
        operator: fc.constantFrom('<', '>=', '='),
        value: fc.constantFrom(1, 3, 8, 2001),
      }),
      fc.record({
        method: fc.constantFrom('whereNull', 'whereNotNull', 'orWhereNull'),
        column: fc.constantFrom('title', 'year', 'directorId'),
      }),
    );

    const addWheres = (query, wheres) => {
      for (const { method, column, operator, value } of wheres) {
        const name = `isf_movies.${column}`;
        query[method](...(operator === undefined ? [name] : [name, operator, value]));
      }

      return query;
    };

    // Each query selects a text and two numbers, in an order without ties.
    const SHAPES = {
      rows: (movies) => movies().select('title as text', 'year as a', 'id as b').orderBy('id'),
      expressions: (movies) =>
        movies()
          .select(
            raw('coalesce(??, ?)', ['title', 'none?']).as('text'),
            raw('?? + ?', ['year', 5]).as('a'),
            val(7).castInt().as('b'),
          )
          .orderBy('id', 'desc'),
      distinct: (movies) =>
        movies()
          .distinct('title as text', 'year as a', 'directorId as b')
          .orderBy(['text', 'a', 'b']),
      groups: (movies) =>
        movies()
          .select(raw('max(??)', ['title']).as('text'))
          .max('id as a')
          .count('* as b')
          .groupBy('year')
          .havingRaw('count(*) > ?', [1])
          .orderBy('a'),
      union: (movies) =>
        movies()
          .select('title as text', 'year as a', 'id as b')
          .union(BoundMovie.query().select('title', 'year', 'id').where('id', '<', 5))
          .orderBy('b'),
      joinRelated: (movies) =>
        movies()
          .joinRelated('actors')
          .select('actors.name as text', 'part as a', 'isf_movies.id as b')
          .orderBy(['isf_movies.id', 'actors.id', 'part']),
      leftJoinRelated: (movies) =>
        movies()
          .leftJoinRelated('director')
          .select('director.name as text', 'director.id as a', 'isf_movies.id as b')
          .orderBy('isf_movies.id'),
      subqueries: (movies) =>
        movies()
          .select(
            BoundMovie.relatedQuery('director').select('name').as('text'),
            BoundMovie.relatedQuery('actors').where('part', 1).count().as('a'),
            'isf_movies.id as b',
          )
          .orderBy('isf_movies.id'),
      with: (movies) =>
        BoundMovie.query()
          .with('found', movies().select('title', 'year', 'id'))
          .from('found')
          .select('title as text', 'year as a', 'id as b')
          .orderBy('id', 'desc'),
      from: (movies) =>
        BoundMovie.query()
          .from(movies().select('title', 'year', 'id').as('found'))
          .select('title as text', 'year as a', 'id as b')
          .orderBy('id'),
      relatedQuery: (movies) =>
        BoundMovie.relatedQuery('actors')
          .for(movies().select('isf_movies.id'))
          .select('name as text', 'part as a', 'isf_roles.movieId as b')
          .orderBy(['isf_roles.movieId', 'isf_people.id', 'part']),
      limitPerParent: (movies) =>
        BoundMovie.relatedQuery('actors')
          .for(movies().select('isf_movies.id'))
          .select('name as text', 'part as a', 'isf_roles.movieId as b')
          .orderBy(['isf_roles.movieId', 'isf_people.id', 'part'])
          .limitPerParent(1),
    };

    const query = fc.record({
      shape: fc.constantFrom(...Object.keys(SHAPES)),
      wheres: fc.array(where, { maxLength: 3 }),
      limit: fc.option(fc.integer({ min: 1, max: 6 }), { nil: undefined }),
      offset: fc.option(fc.integer({ min: 1, max: 4 }), { nil: undefined }),
    });

    const build = ({ shape, wheres, limit, offset }) => {
      const found = SHAPES[shape](() => addWheres(BoundMovie.query(), wheres));

      if (limit !== undefined) {
        found.limit(limit);

        if (offset !== undefined) {
          found.offset(offset);
        }
      }

      return found;
    };

    // Postgres returns a count as a string.
    const number = (value) => (value === null ? null : Number(value));
    const values = (rows) => rows.map(({ text, a, b }) => [text, number(a), number(b)]);

    it('should insert the rows that the query finds', async () => {
      await fc.assert(
        fc.asyncProperty(query, async (it) => {
          const found = values(await build(it));
          await BoundCopy.query().delete();
          const count = await BoundCopy.query().insertSelect(['text', 'a', 'b'], build(it));

          expect(values(await BoundCopy.query().orderBy('id'))).to.eql(found);
          expect(count).to.equal(found.length);
        }),
        { seed: SEED, numRuns: RUNS },
      );
    });
  });
};
