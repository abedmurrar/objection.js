const expect = require('expect.js');
const fc = require('fast-check');
const { Model, fn, raw } = require('../../../');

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
    const BoundPerson = Person.bindKnex(knex);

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
      // Subqueries that the find selects too, which a count can leave out.
      subqueries: fc.subarray(['count', 'exists', 'coalesce', 'newest']),
      inHook: fc.boolean(),
    });

    const roles = () => BoundMovie.relatedQuery('actors');
    const subqueries = {
      count: () => roles().count().as('actorCount'),
      exists: () => fn.exists(roles().where('actors.id', 2)).as('hasSecond'),
      coalesce: () => fn.coalesce(roles().max('actors.id'), 0).as('lastActor'),
      // The same for every row, so that a query with groups can select it.
      newest: () => BoundPerson.query().max('id').as('newestPerson'),
    };

    // A union needs the same number of columns on both sides.
    const addSubqueries = (query, { shape, subqueries: names, inHook }) => {
      const selected = shape.startsWith('groups') ? names.filter((it) => it === 'newest') : names;

      if (selected.length === 0 || shape.startsWith('union')) {
        return query;
      }

      const add = (it) => it.select(selected.map((name) => subqueries[name]()));
      return inHook ? query.onBuild((it) => void add(it)) : add(query);
    };

    const addWheres = (query, wheres) => {
      for (const { method, column, operator, value } of wheres) {
        const name = `pof_movies.${column}`;
        query[method](...(operator === undefined ? [name] : [name, operator, value]));
      }

      return query;
    };

    const build = (it) => addSubqueries(buildShape(it), it);

    const buildShape = ({ wheres, shape, column, direction }) => {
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
            .whereExists(BoundMovie.relatedQuery('actors').where('actors.id', 2))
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

    // The statement of the count, whose number must be the one of the rows.
    async function countOf(query) {
      const statements = [];
      const onQuery = ({ sql }) => statements.push(sql);
      const rows = await query.clone();
      knex.on('query', onQuery);

      try {
        expect(await query.resultSize()).to.equal(rows.length);
      } finally {
        knex.off('query', onQuery);
      }

      expect(statements).to.have.length(1);
      return statements[0].replace(/["`]/g, '');
    }

    describe('the count of withGraphJoined()', () => {
      const joined = (graph = '[director, actors]', opt) =>
        BoundMovie.query().withGraphJoined(graph, opt);

      it('should leave out the joins that nothing else needs', async () => {
        const queries = [
          joined(),
          joined('actors').where('pof_movies.year', '>', 2000),
          joined('actors(named)').modifiers({ named: (query) => query.whereNotNull('name') }),
          joined('director', { joinOperation: 'leftOuterJoin' }).whereNull('pof_movies.title'),
          // Only the movies have these columns.
          joined().whereIn('title', ['t1', 't2']).orWhere('directorId', 2),
          joined().where((query) => query.where('year', 2001).orWhereNot('year', '<', 2002)),
          joined('director').whereExists(roles().where('actors.id', 2)),
          joined('director').onBuild((query) => void query.where('pof_movies.id', '<', 9)),
          joined('director').orderBy('director.name').select('pof_movies.id'),
          joined('director').alias('m').where('m.id', '<', 5),
        ];

        for (const query of queries) {
          const sql = await countOf(query);
          expect(sql).to.not.contain('left ');
          expect(sql).to.contain('select distinct');
        }
      });

      it('should keep the joins that the query needs', async () => {
        const queries = [
          joined().where('director.name', 'p1'),
          joined().where('actors.id', 2),
          joined().where('actors_join.personId', 2),
          joined().where('pof_movies.id', '<', BoundPerson.ref('id').from('director')),
          joined().whereRaw('director.name = ?', ['p1']),
          joined().whereRaw('coalesce(actors.name, ?) = ?', ['p1', 'p1']),
          // Only the people have a name.
          joined('director').where('name', 'p1'),
          joined('director').onBuild((query) => void query.where('director.id', 2)),
          joined('director').whereExists(
            BoundMovie.query().alias('other').whereColumn('other.id', 'director.id'),
          ),
          joined('actors').whereExists(roles().where('actors.id', 2)),
          joined('director', { aliases: { director: 'boss' } }).where('boss.id', 2),
        ];

        for (const query of queries) {
          expect(await countOf(query)).to.contain('left ');
        }
      });

      it('should keep the inner joins', async () => {
        for (const graph of ['director', 'actors', '[director, actors]']) {
          const query = joined(graph, { joinOperation: 'innerJoin' });
          expect(await countOf(query)).to.contain('inner join');
        }
      });

      it('should give the number of models of random queries', async () => {
        const joinedFind = fc.record({
          wheres: fc.array(where, { maxLength: 3 }),
          graph: fc.constantFrom('director', 'actors', '[director, actors]'),
          joinOperation: fc.constantFrom('leftJoin', 'innerJoin'),
          related: fc.option(
            fc.record({
              method: fc.constantFrom('where', 'orWhere', 'whereNot'),
              column: fc.constantFrom('id', 'name'),
              value: fc.constantFrom(1, 2),
            }),
          ),
        });

        await fc.assert(
          fc.asyncProperty(joinedFind, async ({ wheres, graph, joinOperation, related }) => {
            const query = addWheres(joined(graph, { joinOperation }), wheres);

            if (related !== null) {
              const { method, column, value } = related;
              const table = graph === 'actors' ? 'actors' : 'director';
              query[method](`${table}.${column}`, column === 'name' ? `p${value}` : value);
            }

            const needsJoins = related !== null || joinOperation === 'innerJoin';
            expect((await countOf(query)).includes(' join ')).to.equal(needsJoins);
          }),
          { seed: SEED, numRuns: RUNS },
        );
      });
    });

    describe('the count of a query that selects subqueries', () => {
      const actorCount = () => subqueries.count();

      it('should leave them out on MySQL, which would run them for every row', async () => {
        const isLeftOut = session.isMySql() && !session.isMariaDb();
        const queries = {
          'select pof_movies.id from': BoundMovie.query().select('pof_movies.id', actorCount()),
          'select id, title from': BoundMovie.query()
            .select('id', actorCount())
            .select(subqueries.exists(), 'title', subqueries.coalesce()),
          'select 1 from pof_movies inner join': BoundMovie.query()
            .joinRelated('director')
            .select(actorCount()),
          'select 1 from': BoundMovie.query().onBuild((it) => void it.select(actorCount())),
          'select title from': BoundMovie.query().select(
            'title',
            knex('pof_people').max('id').as('newest'),
          ),
        };

        for (const [start, query] of Object.entries(queries)) {
          const sql = await countOf(query);
          expect(/pof_roles|max\(id\)/.test(sql)).to.equal(!isLeftOut);
          expect(sql.includes(`from (${start} `)).to.equal(isLeftOut);
        }
      });

      it('should keep them where they can change the number of rows', async () => {
        const queries = [
          BoundMovie.query().distinct('year', actorCount()),
          BoundMovie.query().distinct('year').select(actorCount()),
          BoundMovie.query().select(actorCount()).union(BoundMovie.query().select(actorCount())),
          BoundMovie.query()
            .select('id', actorCount())
            .onBuild((it) => void it.distinct()),
          BoundMovie.query().select('id', actorCount()).groupBy('id'),
        ];

        // MySQL can name a selected column in a having() without a groupBy().
        if (session.isMySql()) {
          queries.push(BoundMovie.query().select('id', actorCount()).having('actorCount', '>', 1));
        }

        for (const query of queries) {
          expect(await countOf(query)).to.contain('pof_roles');
        }
      });

      it('should keep the ones that aggregate the rows of the query itself', async () => {
        const ofPeople = () => BoundPerson.query().limit(1);
        // The outer query has a single row with each of them.
        const queries = [
          BoundMovie.query().select(ofPeople().max('pof_movies.id').as('last')),
          BoundMovie.query().select(ofPeople().countDistinct('pof_movies.year').as('years')),
          BoundMovie.query().select(ofPeople().select(raw('max(pof_movies.id)')).as('last')),
          BoundMovie.query().select(ofPeople().select(raw('sum(pof_movies.id + 1)')).as('sum')),
          BoundMovie.query().select(fn.exists(ofPeople().max('pof_movies.id')).as('some')),
          // The subquery reads the same table under another name.
          BoundMovie.query().select(
            BoundMovie.query().alias('other').max('pof_movies.id').limit(1).as('last'),
          ),
          BoundMovie.query().select(knex('pof_people').max('pof_movies.id').limit(1).as('last')),
        ];

        for (const query of queries) {
          expect(await query.clone()).to.have.length(1);
          expect(await countOf(query)).to.match(/(max|sum|count)\((distinct )?pof_movies/);
        }
      });

      it('should keep an aggregate of one', async () => {
        const query = BoundMovie.query().select(raw('max(id)'), subqueries.newest());
        expect(await countOf(query)).to.contain('max(id)');
        expect(await query.resultSize()).to.equal(1);
      });

      it('should not change the rows of the query', async () => {
        const { results, total } = await BoundMovie.query()
          .select('id', actorCount())
          .orderBy('id')
          .page(0, 3);

        expect(total).to.equal(14);
        expect(results.map((it) => Number(it.actorCount))).to.eql([2, 1, 0]);
      });
    });
  });
};
