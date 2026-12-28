const expect = require('expect.js');
const fc = require('fast-check');
const { Model } = require('../../../');

// Random finds of a relation with `limitPerParent(n)` must give the first `n`
// rows that the same find without it gives each owner.
//
// LIMIT_FUZZ_RUNS sets the number of random finds (250 by default), and
// LIMIT_FUZZ_SEED the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.LIMIT_FUZZ_SEED || 2222);
const RUNS = Number(process.env.LIMIT_FUZZ_RUNS || 250);

const OWNERS = [1, 2, 3, 4];

module.exports = (session) => {
  describe('limitPerParent() in random finds', function () {
    this.timeout(300000);

    const { knex } = session;

    class Review extends Model {
      static tableName = 'lpf_reviews';
    }

    class Person extends Model {
      static tableName = 'lpf_people';
    }

    class Movie extends Model {
      static tableName = 'lpf_movies';
      static relationMappings = {
        reviews: {
          relation: Model.HasManyRelation,
          modelClass: Review,
          join: { from: 'lpf_movies.id', to: 'lpf_reviews.movieId' },
        },
        actors: {
          relation: Model.ManyToManyRelation,
          modelClass: Person,
          join: {
            from: 'lpf_movies.id',
            through: { from: 'lpf_roles.movieId', to: 'lpf_roles.personId', extra: ['part'] },
            to: 'lpf_people.id',
          },
        },
      };
    }

    const BoundMovie = Movie.bindKnex(knex);

    // The columns to filter and to order by, and those that make an order
    // without ties, of each relation. `part` is an extra of the join table.
    const RELATIONS = {
      reviews: {
        columns: ['lpf_reviews.id', 'lpf_reviews.name', 'lpf_reviews.num'],
        ties: ['lpf_reviews.id'],
        select: ['lpf_reviews.*', 'lpf_reviews.movieId as owner'],
      },
      actors: {
        columns: ['lpf_people.id', 'lpf_people.name', 'lpf_people.num', 'lpf_roles.part'],
        ties: ['lpf_people.id', 'lpf_roles.part'],
        select: ['lpf_people.*', 'lpf_roles.part', 'lpf_roles.movieId as owner'],
      },
    };

    const plain = (rows) => JSON.parse(JSON.stringify(rows));

    const drop = async () => {
      for (const table of ['lpf_roles', 'lpf_reviews', 'lpf_people', 'lpf_movies']) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async () => {
      await drop();
      await knex.schema.createTable('lpf_movies', (table) => {
        table.integer('id').primary();
      });
      await knex.schema.createTable('lpf_reviews', (table) => {
        table.integer('id').primary();
        table.integer('movieId');
        table.string('name', 20);
        table.integer('num');
      });
      await knex.schema.createTable('lpf_people', (table) => {
        table.integer('id').primary();
        table.string('name', 20);
        table.integer('num');
      });
      await knex.schema.createTable('lpf_roles', (table) => {
        table.integer('movieId');
        table.integer('personId');
        table.integer('part');
      });
      const values = (i) => ({
        name: i % 4 === 0 ? null : `n${i % 3}`,
        num: i % 5 === 0 ? null : i % 4,
      });
      await knex('lpf_movies').insert(OWNERS.map((id) => ({ id })));
      // The last movie has no reviews and no actors.
      await knex('lpf_reviews').insert(
        Array.from({ length: 15 }, (_, i) => ({ id: i + 1, movieId: (i % 3) + 1, ...values(i) })),
      );
      await knex('lpf_people').insert([1, 2, 3, 4, 5].map((id) => ({ id, ...values(id) })));
      // Person 2 has two parts in the first two movies.
      await knex('lpf_roles').insert([
        { movieId: 1, personId: 1, part: 1 },
        { movieId: 1, personId: 2, part: 2 },
        { movieId: 1, personId: 3, part: 3 },
        { movieId: 1, personId: 2, part: 4 },
        { movieId: 2, personId: 2, part: 1 },
        { movieId: 2, personId: 2, part: 2 },
        { movieId: 2, personId: 5, part: 3 },
        { movieId: 3, personId: 4, part: 1 },
        { movieId: 3, personId: 1, part: 2 },
      ]);
    });

    after(drop);

    const find = fc.record({
      relation: fc.constantFrom('reviews', 'actors'),
      way: fc.constantFrom('withGraphFetched', 'relatedQuery', '$relatedQuery'),
      wheres: fc.array(
        fc.record({
          method: fc.constantFrom('where', 'orWhere', 'whereNot', 'whereNull', 'orWhereNotNull'),
          column: fc.nat(3),
          operator: fc.constantFrom('<', '>=', '='),
          value: fc.constantFrom(0, 1, 2, 3, 6),
        }),
        { maxLength: 3 },
      ),
      orders: fc.array(
        fc.record({
          column: fc.nat(3),
          direction: fc.constantFrom('asc', 'desc'),
          nulls: fc.constantFrom('first', 'last', null),
        }),
        { maxLength: 2 },
      ),
      // Where the call of `limitPerParent()` is: before the where clauses,
      // before the orders, or last.
      position: fc.nat(2),
      limit: fc.nat(3),
    });

    // The rows of each owner, as an array of the rows for each of `OWNERS`.
    const read = async ({ relation, way, wheres, orders, position, limit }, limited) => {
      const { columns, ties, select } = RELATIONS[relation];
      const columnOf = (index) => columns[index % columns.length];

      const modify = (query) => {
        const limitAt = (index) => limited && position === index && query.limitPerParent(limit);
        limitAt(0);

        for (const { method, column, operator, value } of wheres) {
          const name = columnOf(column);

          if (method.endsWith('Null')) {
            query[method](name);
          } else if (name.endsWith('.name')) {
            query[method](name, operator, `n${value}`);
          } else {
            query[method](name, operator, value);
          }
        }

        limitAt(1);

        for (const { column, direction, nulls } of orders) {
          query.orderBy(...[columnOf(column), direction, nulls].filter((it) => it !== null));
        }

        query.orderBy(ties);
        limitAt(2);
      };

      let rows;

      if (way === 'withGraphFetched') {
        const movies = await BoundMovie.query()
          .orderBy('id')
          .withGraphFetched(`${relation}(modify)`)
          .modifiers({ modify });
        rows = movies.map((movie) => movie[relation]);
      } else if (way === 'relatedQuery') {
        const all = await BoundMovie.relatedQuery(relation)
          .for(OWNERS)
          .select(select)
          .modify(modify);
        rows = OWNERS.map((id) => all.filter((row) => row.owner === id));
      } else {
        const movies = await BoundMovie.query().orderBy('id');
        rows = [];

        for (const movie of movies) {
          rows.push(await movie.$relatedQuery(relation).modify(modify));
        }
      }

      return plain(rows);
    };

    it('should keep the joined rows of a query with another join', async () => {
      const actors = (limit) => {
        const query = BoundMovie.relatedQuery('actors')
          .for([1, 2])
          .join('lpf_reviews', 'lpf_reviews.movieId', 'lpf_roles.movieId')
          .where('lpf_reviews.id', '<', 6)
          .select('lpf_people.id', 'lpf_roles.part', 'lpf_roles.movieId')
          .orderBy(['lpf_roles.movieId', 'lpf_roles.part', 'lpf_reviews.id']);
        return limit === undefined ? query : query.limitPerParent(limit);
      };

      const all = plain(await actors());
      // Two reviews of each movie, for 4 and 3 parts.
      expect(all).to.have.length(14);
      expect(plain(await actors(8))).to.eql(all);
      expect(plain(await actors(1))).to.eql(
        all.filter(({ movieId, id }) => id === (movieId === 1 ? 1 : 2)),
      );
    });

    it('should not select the numbers of the rows', async () => {
      for (const select of ['*', 'lpf_roles.*', 'lpf_people.*']) {
        const query = () => BoundMovie.relatedQuery('actors').for(3).select(select);
        const all = await query().orderBy('part');
        const [first, ...others] = await query().orderBy('part').limitPerParent(1);
        expect(plain(first)).to.eql(plain(all[0]));
        expect(others).to.eql([]);
      }
    });

    it('should give the first rows of each owner', async () => {
      await fc.assert(
        fc.asyncProperty(find, async (it) => {
          const all = await read(it, false);
          expect(await read(it, true)).to.eql(all.map((rows) => rows.slice(0, it.limit)));
        }),
        { seed: SEED, numRuns: RUNS },
      );
    });
  });
};
