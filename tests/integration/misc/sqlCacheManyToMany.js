const expect = require('expect.js');
const { Model, raw, ref } = require('../../../');

// `Model.useSqlCache` with the queries that load a many-to-many relation, which
// join the join table.
module.exports = (session) => {
  describe('Model.useSqlCache of many-to-many relations', () => {
    const knex = session.knex;
    let compiles;
    let queries;
    let restoreCompiler;

    // New classes have a cache of their own.
    function defineModels() {
      const through = (from, to, options) => ({ from, to, ...options });
      const movies = (joinTable, options = {}, relation = {}) => ({
        relation: Model.ManyToManyRelation,
        modelClass: Movie,
        join: {
          from: 'mmcPerson.id',
          through: through(`${joinTable}.personId`, `${joinTable}.movieId`, options),
          to: 'mmcMovie.id',
        },
        ...relation,
      });
      const people = (from, to) => ({
        relation: Model.ManyToManyRelation,
        modelClass: Person,
        join: { from: 'mmcPerson.id', through: through(from, to), to: 'mmcPerson.id' },
      });

      class Movie extends Model {
        static tableName = 'mmcMovie';
        static useSqlCache = true;
        static modifiers = {
          named: (query, name) => query.where('mmcMovie.name', name),
          onlyName: (query) => query.select('mmcMovie.name'),
          renamed: (query) => query.select('mmcMovie.name as title'),
          refName: (query) => query.select(ref('mmcMovie.name').as('title')),
          upper: (query) => query.select(raw('upper(??)', ['mmcMovie.name']).as('title')),
        };
      }

      class Role extends Model {
        static tableName = 'mmcRole';
        static idColumn = ['personId', 'movieId'];
        static filters = { part: (query, part) => query.where('part', part) };
      }

      class Person extends Model {
        static tableName = 'mmcPerson';
        static useSqlCache = true;

        static get relationMappings() {
          return {
            movies: movies('mmcRole'),
            moviesWithPart: movies('mmcRole', { extra: ['part'] }),
            moviesWithAlias: movies('mmcRole', { extra: { played: 'part' } }),
            leads: movies('mmcRole', { modify: (query) => query.where('part', 'lead') }),
            filteredMovies: movies('mmcRole', { modelClass: Role }),
            likedMovies: movies('mmcFan'),
            namedMovies: movies('mmcRole', {}, { modify: (query) => query.modify('named', 'm2') }),
            firstMovie: movies('mmcFan', {}, { relation: Model.HasOneThroughRelation }),
            follows: people('mmcFollow.personId', 'mmcFollow.otherId'),
            followers: people('mmcFollow.otherId', 'mmcFollow.personId'),
          };
        }
      }

      return { Person, Movie, Role };
    }

    const tables = ['mmcRole', 'mmcFan', 'mmcFollow', 'mmcMovie', 'mmcPerson'];

    async function dropTables() {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }
    }

    before(async () => {
      await dropTables();

      for (const table of ['mmcPerson', 'mmcMovie']) {
        await knex.schema.createTable(table, (t) => {
          t.integer('id').primary();
          t.string('name');
        });
      }

      for (const [table, column] of [
        ['mmcRole', 'movieId'],
        ['mmcFan', 'movieId'],
        ['mmcFollow', 'otherId'],
      ]) {
        await knex.schema.createTable(table, (t) => {
          t.integer('personId');
          t.integer(column);
          t.string('part');
          t.primary(['personId', column]);
        });
      }

      const rows = (prefix) => [1, 2, 3].map((id) => ({ id, name: `${prefix}${id}` }));
      await knex('mmcPerson').insert(rows('p'));
      await knex('mmcMovie').insert(rows('m'));
      await knex('mmcRole').insert([
        { personId: 1, movieId: 1, part: 'lead' },
        { personId: 1, movieId: 2, part: 'extra' },
        { personId: 2, movieId: 2, part: 'lead' },
      ]);
      await knex('mmcFan').insert([
        { personId: 1, movieId: 3 },
        { personId: 2, movieId: 1 },
      ]);
      await knex('mmcFollow').insert([
        { personId: 1, otherId: 2 },
        { personId: 1, otherId: 3 },
        { personId: 2, otherId: 3 },
      ]);
    });

    after(dropTables);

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

    function onQuery(query) {
      queries.push({ sql: query.sql, bindings: query.bindings });
    }

    // The related rows of the people with `ids`, in the order of their names.
    async function load(Person, ids, relation, change = (query) => query) {
      const [name] = relation.split('(');
      const people = ids.map((id) => Person.fromJson({ id }));
      await change(Person.fetchGraph(people, relation, { transaction: knex }));
      const text = (row) => JSON.stringify(row);

      return people.map((person) =>
        [person[name] ?? []]
          .flat()
          .map((row) => ({ ...row }))
          .sort((a, b) => (text(a) < text(b) ? -1 : 1)),
      );
    }

    // Loads the relation of each person after a first load, and tells whether
    // all of the loads were cached. Otherwise each one must have compiled its
    // query, and a subquery in it.
    async function loadAgain(Person, relation, change) {
      await load(Person, [3], relation, change);
      compiles = 0;
      const results = [];

      for (const id of [1, 2, 3]) {
        results.push(...(await load(Person, [id], relation, change)));
      }

      expect(compiles === 0 || compiles >= 3).to.be(true);
      return { cached: compiles === 0, results };
    }

    const m = (id, more) => ({ id, name: `m${id}`, ...more });
    const p = (id) => ({ id, name: `p${id}` });

    it('runs the cached SQL with the ids of each load', async () => {
      const { Person } = defineModels();

      expect(await loadAgain(Person, 'movies')).to.eql({
        cached: true,
        results: [[m(1), m(2)], [m(2)], []],
      });
      expect(await loadAgain(Person, 'firstMovie')).to.eql({
        cached: true,
        results: [[m(3)], [m(1)], []],
      });
      expect(await load(Person, [1, 2, 3], 'movies')).to.eql([[m(1), m(2)], [m(2)], []]);
      expect(await load(Person, [2, 3, 1], 'movies')).to.eql([[m(2)], [], [m(1), m(2)]]);
    });

    it('caches the extra columns of the join table, with their aliases', async () => {
      const { Person } = defineModels();

      expect(await loadAgain(Person, 'moviesWithPart')).to.eql({
        cached: true,
        results: [[m(1, { part: 'lead' }), m(2, { part: 'extra' })], [m(2, { part: 'lead' })], []],
      });
      expect(await loadAgain(Person, 'moviesWithAlias')).to.eql({
        cached: true,
        results: [
          [m(1, { played: 'lead' }), m(2, { played: 'extra' })],
          [m(2, { played: 'lead' })],
          [],
        ],
      });
    });

    it('keeps the two directions of one join table apart', async () => {
      const { Person } = defineModels();

      expect(await loadAgain(Person, 'follows')).to.eql({
        cached: true,
        results: [[p(2), p(3)], [p(3)], []],
      });
      expect(await loadAgain(Person, 'followers')).to.eql({
        cached: true,
        results: [[], [p(1)], [p(1), p(2)]],
      });
    });

    it('caches the modifiers that only add plain columns and values', async () => {
      const { Person } = defineModels();

      expect(await loadAgain(Person, 'namedMovies')).to.eql({
        cached: true,
        results: [[m(2)], [m(2)], []],
      });
      expect(await loadAgain(Person, 'movies(renamed)')).to.eql({
        cached: true,
        results: [[{ title: 'm1' }, { title: 'm2' }], [{ title: 'm2' }], []],
      });
      expect(await loadAgain(Person, 'movies(refName)')).to.eql({
        cached: true,
        results: [[{ title: 'm1' }, { title: 'm2' }], [{ title: 'm2' }], []],
      });
      expect(await loadAgain(Person, 'movies(upper)')).to.eql({
        cached: false,
        results: [[{ title: 'M1' }, { title: 'M2' }], [{ title: 'M2' }], []],
      });
    });

    it('does not cache a join table that is filtered', async () => {
      const { Person } = defineModels();

      expect(await loadAgain(Person, 'leads')).to.eql({
        cached: false,
        results: [[m(1)], [m(2)], []],
      });
    });

    it('applies a filter of the join table after a load without it was cached', async () => {
      const { Person } = defineModels();
      const all = [[m(1), m(2)], [m(2)], []];

      expect(await loadAgain(Person, 'filteredMovies')).to.eql({ cached: true, results: all });

      for (const [part, results] of [
        ['lead', [[m(1)], [m(2)], []]],
        ['extra', [[m(2)], [], []]],
      ]) {
        const filter = (query) => query.filters({ part });
        expect(await loadAgain(Person, 'filteredMovies', filter)).to.eql({
          cached: false,
          results,
        });
      }

      expect(await loadAgain(Person, 'filteredMovies')).to.eql({ cached: true, results: all });
    });

    it('does not cache a join that the query adds itself', async () => {
      const { Movie } = defineModels();
      const query = (part) =>
        Movie.query(knex)
          .join('mmcRole', (join) =>
            join.on('mmcRole.movieId', 'mmcMovie.id').andOnVal('mmcRole.part', part),
          )
          .select('mmcMovie.id')
          .orderBy('mmcMovie.id');

      expect((await query('lead')).map((it) => it.id)).to.eql([1, 2]);
      compiles = 0;
      expect((await query('extra')).map((it) => it.id)).to.eql([2]);
      expect((await query('lead')).map((it) => it.id)).to.eql([1, 2]);
      expect(compiles).to.be(2);
    });

    it('never gives a relation the SQL of another one', async () => {
      const loads = [
        'movies',
        'moviesWithPart',
        'moviesWithAlias',
        'leads',
        'filteredMovies',
        'likedMovies',
        'namedMovies',
        'firstMovie',
        'follows',
        'followers',
        'movies(onlyName)',
        'movies(renamed)',
        'movies(refName)',
        'movies(upper)',
        'moviesWithPart(onlyName)',
        'likedMovies(onlyName)',
      ].flatMap((relation) => [
        [[1], relation],
        [[2, 1], relation],
      ]);
      const shared = defineModels().Person;

      for (let pass = 0; pass < 2; ++pass) {
        for (const [ids, relation] of loads) {
          queries = [];
          const expected = await load(defineModels().Person, ids, relation);
          const expectedQueries = queries;

          queries = [];
          const actual = await load(shared, ids, relation);
          expect({ relation, actual, queries }).to.eql({
            relation,
            actual: expected,
            queries: expectedQueries,
          });
        }
      }
    });
  });
};
