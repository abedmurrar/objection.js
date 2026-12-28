const expect = require('expect.js');
const fc = require('fast-check');
const { Model } = require('../../../');
const { KEY_LAYOUTS } = require('../../../testUtils/keyLayouts');

// Random finds of a relation with `limitPerParent(n)` must give the first `n`
// rows that the same find without it gives each owner. The keys are an `id`, or
// have two columns with other names than the properties.
//
// LIMIT_FUZZ_RUNS sets the number of random finds (250 by default), and
// LIMIT_FUZZ_SEED the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.LIMIT_FUZZ_SEED || 2222);
const RUNS = Number(process.env.LIMIT_FUZZ_RUNS || 250);

const OWNERS = [1, 2, 3, 4];

module.exports = (session) => {
  for (const [layoutName, layout] of Object.entries(KEY_LAYOUTS)) {
    defineTests(session, layoutName, layout);
  }
};

function defineTests(session, layoutName, layout) {
  describe(`limitPerParent() in random finds with ${layoutName}`, function () {
    this.timeout(300000);

    const { knex } = session;
    const prefix = layout.isComposite ? 'lpfc' : 'lpf';
    const [moviesTable, reviewsTable, peopleTable, rolesTable] = [
      'movies',
      'reviews',
      'people',
      'roles',
    ].map((name) => `${prefix}_${name}`);
    const refsOf = (key, table) => layout.columnsOf(key).map((column) => `${table}.${column}`);
    // The columns of the key of the owner, as `owner0` and `owner1`.
    const ownerRefs = (table) => refsOf('movieId', table).map((ref, i) => `${ref} as owner${i}`);
    const owners = OWNERS.map((id) => [layout.valueOf(id)].flat());

    class Base extends Model {
      static idColumn = layout.refs('id');
      static columnNameMappers = layout.columnNameMappers;
    }

    class Review extends Base {
      static tableName = reviewsTable;
    }

    class Person extends Base {
      static tableName = peopleTable;
    }

    class Movie extends Base {
      static tableName = moviesTable;
      static relationMappings = {
        reviews: {
          relation: Model.HasManyRelation,
          modelClass: Review,
          join: { from: layout.refs('id', moviesTable), to: layout.refs('movieId', reviewsTable) },
        },
        actors: {
          relation: Model.ManyToManyRelation,
          modelClass: Person,
          join: {
            from: layout.refs('id', moviesTable),
            through: {
              from: layout.refs('movieId', rolesTable),
              to: layout.refs('personId', rolesTable),
              extra: ['part'],
            },
            to: layout.refs('id', peopleTable),
          },
        },
      };
    }

    const BoundMovie = Movie.bindKnex(knex);

    // The columns to filter and to order by, and those that make an order
    // without ties, of each relation. `part` is an extra of the join table.
    const RELATIONS = {
      reviews: {
        columns: [refsOf('id', reviewsTable).at(-1), `${reviewsTable}.name`, `${reviewsTable}.num`],
        ties: refsOf('id', reviewsTable),
        select: [`${reviewsTable}.*`, ...ownerRefs(reviewsTable)],
      },
      actors: {
        columns: [
          refsOf('id', peopleTable).at(-1),
          `${peopleTable}.name`,
          `${peopleTable}.num`,
          `${rolesTable}.part`,
        ],
        ties: [...refsOf('id', peopleTable), `${rolesTable}.part`],
        select: [`${peopleTable}.*`, `${rolesTable}.part`, ...ownerRefs(rolesTable)],
      },
    };

    const plain = (rows) => JSON.parse(JSON.stringify(rows));

    const drop = async () => {
      for (const table of [rolesTable, reviewsTable, peopleTable, moviesTable]) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async () => {
      await drop();
      const addId = (table) => {
        for (const column of layout.columnsOf('id')) {
          table.integer(column).notNullable();
        }

        table.primary(layout.columnsOf('id'));
      };
      const addKey = (table, key) => {
        for (const column of layout.columnsOf(key)) {
          table.integer(column);
        }
      };

      await knex.schema.createTable(moviesTable, addId);
      await knex.schema.createTable(reviewsTable, (table) => {
        addId(table);
        addKey(table, 'movieId');
        table.string('name', 20);
        table.integer('num');
      });
      await knex.schema.createTable(peopleTable, (table) => {
        addId(table);
        table.string('name', 20);
        table.integer('num');
      });
      await knex.schema.createTable(rolesTable, (table) => {
        addKey(table, 'movieId');
        addKey(table, 'personId');
        table.integer('part');
      });
      const insert = (table, rows) => knex(table).insert(rows.map((row) => layout.toColumns(row)));
      const values = (i) => ({
        name: i % 4 === 0 ? null : `n${i % 3}`,
        num: i % 5 === 0 ? null : i % 4,
      });
      await insert(
        moviesTable,
        OWNERS.map((id) => ({ id })),
      );
      // The last movie has no reviews and no actors.
      await insert(
        reviewsTable,
        Array.from({ length: 15 }, (_, i) => ({ id: i + 1, movieId: (i % 3) + 1, ...values(i) })),
      );
      await insert(
        peopleTable,
        [1, 2, 3, 4, 5].map((id) => ({ id, ...values(id) })),
      );
      // Person 2 has two parts in the first two movies.
      await insert(rolesTable, [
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
          .orderBy(layout.columnsOf('id'))
          .withGraphFetched(`${relation}(modify)`)
          .modifiers({ modify });
        rows = movies.map((movie) => movie[relation]);
      } else if (way === 'relatedQuery') {
        const all = await BoundMovie.relatedQuery(relation)
          .for(OWNERS.map((id) => layout.valueOf(id)))
          .select(select)
          .modify(modify);
        rows = owners.map((values) =>
          all.filter((row) => values.every((value, i) => row[`owner${i}`] === value)),
        );
      } else {
        const movies = await BoundMovie.query().orderBy(layout.columnsOf('id'));
        rows = [];

        for (const movie of movies) {
          rows.push(await movie.$relatedQuery(relation).modify(modify));
        }
      }

      return plain(rows);
    };

    // Written for the tables with an `id`.
    if (!layout.isComposite) {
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
    }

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
}
