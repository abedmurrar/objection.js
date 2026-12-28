const expect = require('expect.js');
const fc = require('fast-check');
const { Model } = require('../../../');

// A find can be read in pages, in ranges, as a stream, or as its first row,
// and `resultSize()` counts its rows. Random finds with an order that has no
// ties are read in each of these ways, and must give the rows of the plain
// query.
//
// PAGES_FUZZ_RUNS sets the number of random finds (150 by default), and
// PAGES_FUZZ_SEED the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.PAGES_FUZZ_SEED || 2121);
const RUNS = Number(process.env.PAGES_FUZZ_RUNS || 150);

module.exports = (session) => {
  describe('random finds in pages, as a stream and as a count', function () {
    this.timeout(300000);

    const { knex } = session;

    class Person extends Model {
      static tableName = 'pof_people';
    }

    class Movie extends Model {
      static tableName = 'pof_movies';
      static relationMappings = {
        director: {
          relation: Model.BelongsToOneRelation,
          modelClass: Person,
          join: { from: 'pof_movies.directorId', to: 'pof_people.id' },
        },
        actors: {
          relation: Model.ManyToManyRelation,
          modelClass: Person,
          join: {
            from: 'pof_movies.id',
            through: { from: 'pof_roles.movieId', to: 'pof_roles.personId' },
            to: 'pof_people.id',
          },
        },
      };
    }

    const BoundMovie = Movie.bindKnex(knex);

    const drop = async () => {
      for (const table of ['pof_roles', 'pof_movies', 'pof_people']) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async () => {
      await drop();
      await knex.schema.createTable('pof_people', (table) => {
        table.integer('id').primary();
        table.string('name', 20);
      });
      await knex.schema.createTable('pof_movies', (table) => {
        table.integer('id').primary();
        table.string('title', 20);
        table.integer('year');
        table.integer('directorId');
      });
      await knex.schema.createTable('pof_roles', (table) => {
        table.integer('movieId');
        table.integer('personId');
        table.primary(['movieId', 'personId']);
      });
      await knex('pof_people').insert(
        [1, 2, 3, 4].map((id) => ({ id, name: id === 4 ? null : `p${id % 3}` })),
      );
      await knex('pof_movies').insert(
        Array.from({ length: 14 }, (_, i) => ({
          id: i + 1,
          title: i % 5 === 0 ? null : `t${i % 3}`,
          year: i % 4 === 0 ? null : 2000 + (i % 3),
          directorId: i % 6 === 0 ? null : (i % 4) + 1,
        })),
      );
      await knex('pof_roles').insert(
        Array.from({ length: 14 }, (_, i) => i + 1).flatMap((movieId) =>
          [1, 2, 3, 4]
            .filter((personId) => (movieId * personId) % 3 === 1)
            .map((personId) => ({ movieId, personId })),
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

    const find = fc.record({
      wheres: fc.array(where, { maxLength: 3 }),
      shape: fc.constantFrom(
        'rows',
        'distinct',
        'groups',
        'groups with having',
        'union',
        'union all',
        'joinRelated',
        'distinct of a join',
        'whereExists',
        'withGraphFetched',
        'withGraphJoined',
        'modify',
      ),
      column: fc.constantFrom('title', 'year', 'directorId'),
      direction: fc.constantFrom('asc', 'desc'),
      size: fc.integer({ min: 1, max: 6 }),
    });

    const addWheres = (query, wheres) => {
      for (const { method, column, operator, value } of wheres) {
        const name = `pof_movies.${column}`;
        query[method](...(operator === undefined ? [name] : [name, operator, value]));
      }

      return query;
    };

    const build = ({ wheres, shape, column, direction }) => {
      const movies = () => addWheres(BoundMovie.query(), wheres);
      const name = `pof_movies.${column}`;

      switch (shape) {
        case 'distinct':
          return movies().distinct(name).orderBy(name, direction);
        case 'groups':
          return movies().select(name).count('* as movies').groupBy(name).orderBy(name, direction);
        case 'groups with having':
          return movies()
            .select(name)
            .max('pof_movies.id as newest')
            .groupBy(name)
            .havingRaw('count(*) > ?', [2])
            .orderBy(name, direction);
        case 'union':
          return movies()
            .select('id', column)
            .union(BoundMovie.query().select('id', column).where('id', '<', 5))
            .orderBy('id', direction);
        case 'union all':
          return movies()
            .select('id')
            .unionAll(BoundMovie.query().select('id').where('id', '<', 5))
            .orderBy('id', direction);
        case 'joinRelated':
          return movies()
            .joinRelated('actors')
            .select('pof_movies.*', 'actors.name as actor', 'actors.id as actorId')
            .orderBy(name, direction)
            .orderBy('pof_movies.id')
            .orderBy('actors.id');
        case 'distinct of a join':
          return movies()
            .joinRelated('actors')
            .distinct('pof_movies.id', name)
            .orderBy(name, direction)
            .orderBy('pof_movies.id');
        case 'whereExists':
          return movies()
            .whereExists(BoundMovie.relatedQuery('actors').where('pof_people.id', 2))
            .orderBy(name, direction)
            .orderBy('pof_movies.id');
        case 'withGraphFetched':
          return movies()
            .withGraphFetched('[director, actors(byId)]')
            .modifiers({ byId: (query) => query.orderBy('pof_people.id') })
            .orderBy(name, direction)
            .orderBy('pof_movies.id');
        case 'withGraphJoined':
          // To-one, as a page of a to-many relation has the rows of the join.
          return movies()
            .withGraphJoined('director')
            .orderBy(name, direction)
            .orderBy('pof_movies.id');
        case 'modify':
          return movies()
            .modify((query) => query.select('pof_movies.id').orderBy(name, direction))
            .orderBy('pof_movies.id', 'desc');
        default:
          return movies().orderBy(name, direction).orderBy('pof_movies.id');
      }
    };

    const plain = (rows) => JSON.parse(JSON.stringify(rows));

    it('should give the rows of the plain query', async () => {
      await fc.assert(
        fc.asyncProperty(find, async (it) => {
          const all = plain(await build(it));
          expect(await build(it).resultSize()).to.equal(all.length);

          const pages = [];
          const ranges = [];
          const numPages = Math.ceil(all.length / it.size) + 1;

          for (let i = 0; i < numPages; ++i) {
            const page = await build(it).page(i, it.size);
            expect(page.total).to.equal(all.length);
            pages.push(...page.results);

            const range = await build(it).range(i * it.size, (i + 1) * it.size - 1);
            expect(range.total).to.equal(all.length);
            ranges.push(...range.results);
          }

          expect(plain(pages)).to.eql(all);
          expect(plain(ranges)).to.eql(all);

          const limited = await build(it).limit(it.size).offset(1);
          expect(plain(limited)).to.eql(all.slice(1, 1 + it.size));

          const first = await build(it).first();
          expect(first === undefined ? [] : plain([first])).to.eql(all.slice(0, 1));

          if (!it.shape.startsWith('withGraph')) {
            const streamed = [];

            for await (const row of build(it).stream()) {
              streamed.push(row);
            }

            expect(plain(streamed)).to.eql(all);
          }
        }),
        { seed: SEED, numRuns: RUNS },
      );
    });
  });
};
