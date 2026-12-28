const fc = require('fast-check');
const expect = require('expect.js');
const { Model } = require('../../../');

// Random rows and random relation expressions for withGraphFetched(),
// withGraphJoined() and fetchGraph(), with and without the SQL cache. The graph
// they must load is computed here from the rows, not by objection. An
// expression has up to 5 relations, on any level, some of them twice under
// another name, and some with a modifier that filters the rows.
//
// QUERY_FUZZ_RUNS sets the number of runs (30 by default), and QUERY_FUZZ_SEED
// the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.QUERY_FUZZ_SEED || 4242);
const RUNS = Number(process.env.QUERY_FUZZ_RUNS || 30);

const TABLES = ['rfCasts', 'rfPets', 'rfMovies', 'rfPeople'];

// The rows that each modifier keeps.
const FILTERS = {
  few: (row) => row.n !== null && row.n < 2,
  fewOrNone: (row) => row.n === null || row.n < 1,
};

const byId = (rows, id) => rows.filter((row) => row.id === id);

// The related rows of a row, by the relations of its table.
const RELATIONS = {
  people: {
    parent: { to: 'people', isOne: true, find: (data, row) => byId(data.people, row.parentId) },
    children: {
      to: 'people',
      find: (data, row) => data.people.filter((it) => it.parentId === row.id),
    },
    pets: { to: 'pets', find: (data, row) => data.pets.filter((it) => it.ownerId === row.id) },
    movies: {
      to: 'movies',
      find: (data, row) =>
        data.casts
          .filter((it) => it.personId === row.id)
          .flatMap((it) =>
            byId(data.movies, it.movieId).map((movie) => ({ ...movie, role: it.role })),
          ),
    },
  },
  pets: {
    owner: { to: 'people', isOne: true, find: (data, row) => byId(data.people, row.ownerId) },
  },
  movies: {
    actors: {
      to: 'people',
      find: (data, row) =>
        data.casts
          .filter((it) => it.movieId === row.id)
          .flatMap((it) =>
            byId(data.people, it.personId).map((person) => ({ ...person, role: it.role })),
          ),
    },
  },
};

const n = fc.option(fc.integer({ min: 0, max: 3 }), { freq: 4 });
const id = fc.integer({ min: 1, max: 5 });
// Some keys are of no row.
const key = fc.option(fc.integer({ min: 1, max: 6 }), { freq: 4 });

const rowsOf = (record) =>
  fc.uniqueArray(fc.record({ id, n, ...record }), { maxLength: 5, selector: (it) => it.id });

const dataArb = fc.record({
  people: rowsOf({ parentId: key }),
  pets: rowsOf({ ownerId: key }),
  movies: rowsOf({}),
  casts: fc.uniqueArray(fc.record({ personId: id, movieId: id, role: fc.constantFrom('a', 'b') }), {
    maxLength: 7,
    selector: (it) => `${it.personId},${it.movieId}`,
  }),
});

// Each step adds a relation to the root or to one of the steps before it.
const stepsArb = fc.array(
  fc.record({
    parent: fc.nat(5),
    relation: fc.nat(3),
    modifier: fc.constantFrom(null, null, 'few', 'fewOrNone'),
  }),
  { maxLength: 5 },
);

function treeOf(steps) {
  const root = { table: 'people', children: {} };
  const nodes = [root];

  for (const [i, step] of steps.entries()) {
    const parent = nodes[step.parent % nodes.length];
    const names = Object.keys(RELATIONS[parent.table]);
    const relation = names[step.relation % names.length];
    const node = {
      relation,
      modifier: step.modifier,
      table: RELATIONS[parent.table][relation].to,
      children: {},
    };

    parent.children[relation in parent.children ? `${relation}${i}` : relation] = node;
    nodes.push(node);
  }

  return root;
}

// The relation expression of a tree.
function expressionOf(node) {
  const expression = {};

  for (const [name, child] of Object.entries(node.children)) {
    expression[name] = {
      $relation: child.relation,
      $modify: child.modifier === null ? [] : [child.modifier],
      ...expressionOf(child),
    };
  }

  return expression;
}

// The row with the relations of the tree, as the models must have them.
function graphOf(data, row, node) {
  const graph = { ...row };

  for (const [name, child] of Object.entries(node.children)) {
    const { isOne, find } = RELATIONS[node.table][child.relation];
    const related = find(data, row)
      .filter(child.modifier === null ? () => true : FILTERS[child.modifier])
      .map((it) => graphOf(data, it, child));

    graph[name] = isOne ? (related[0] ?? null) : related;
  }

  return graph;
}

// The related rows have no order.
function sorted(value) {
  if (Array.isArray(value)) {
    return value.map(sorted).sort((a, b) => a.id - b.id);
  }

  if (value === null || typeof value !== 'object') {
    return value;
  }

  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((name) => [name, sorted(value[name])]),
  );
}

function defineModels(knex, useSqlCache) {
  class Base extends Model {
    static useSqlCache = useSqlCache;
    static modifiers = {
      few: (query) => query.where('n', '<', 2),
      fewOrNone: (query) => query.whereNull('n').orWhere('n', '<', 1),
    };
  }

  const cast = (from, to) => ({
    from: `rfCasts.${from}`,
    to: `rfCasts.${to}`,
    extra: ['role'],
  });

  class Person extends Base {
    static tableName = 'rfPeople';
    static relationMappings = () => ({
      parent: {
        relation: Model.BelongsToOneRelation,
        modelClass: Person,
        join: { from: 'rfPeople.parentId', to: 'rfPeople.id' },
      },
      children: {
        relation: Model.HasManyRelation,
        modelClass: Person,
        join: { from: 'rfPeople.id', to: 'rfPeople.parentId' },
      },
      pets: {
        relation: Model.HasManyRelation,
        modelClass: Pet,
        join: { from: 'rfPeople.id', to: 'rfPets.ownerId' },
      },
      movies: {
        relation: Model.ManyToManyRelation,
        modelClass: Movie,
        join: { from: 'rfPeople.id', through: cast('personId', 'movieId'), to: 'rfMovies.id' },
      },
    });
  }

  class Pet extends Base {
    static tableName = 'rfPets';
    static relationMappings = () => ({
      owner: {
        relation: Model.BelongsToOneRelation,
        modelClass: Person,
        join: { from: 'rfPets.ownerId', to: 'rfPeople.id' },
      },
    });
  }

  class Movie extends Base {
    static tableName = 'rfMovies';
    static relationMappings = () => ({
      actors: {
        relation: Model.ManyToManyRelation,
        modelClass: Person,
        join: { from: 'rfMovies.id', through: cast('movieId', 'personId'), to: 'rfPeople.id' },
      },
    });
  }

  return Person.bindKnex(knex);
}

module.exports = (session) => {
  describe('random graphs that a query loads', function () {
    const knex = session.knex;
    this.timeout(120000);

    before(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('rfPeople', (table) => {
        table.integer('id').primary();
        table.integer('n');
        table.integer('parentId');
      });
      await knex.schema.createTable('rfPets', (table) => {
        table.integer('id').primary();
        table.integer('n');
        table.integer('ownerId');
      });
      await knex.schema.createTable('rfMovies', (table) => {
        table.integer('id').primary();
        table.integer('n');
      });
      await knex.schema.createTable('rfCasts', (table) => {
        table.integer('personId').notNullable();
        table.integer('movieId').notNullable();
        table.string('role', 4);
      });
    });

    after(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    async function write({ people, pets, movies, casts }) {
      for (const [table, rows] of Object.entries({
        rfPeople: people,
        rfPets: pets,
        rfMovies: movies,
        rfCasts: casts,
      })) {
        await knex(table).delete();

        if (rows.length > 0) {
          await knex(table).insert(rows);
        }
      }
    }

    it('should have the related rows of the data, however they are loaded', async () => {
      const Person = defineModels(knex, false);
      // The same classes in every run, so later runs find SQL in the cache.
      const CachedPerson = defineModels(knex, true);

      const loads = {
        fetched: (expression) => Person.query().withGraphFetched(expression),
        'fetched in batches': (expression) =>
          Person.query().withGraphFetched(expression, { maxBatchSize: 2 }),
        joined: (expression) => Person.query().withGraphJoined(expression),
        fetchGraph: async (expression) => Person.fetchGraph(await Person.query(), expression),
        'fetched with the cache': (expression) => CachedPerson.query().withGraphFetched(expression),
        'joined with the cache': (expression) => CachedPerson.query().withGraphJoined(expression),
        'joined from the cache': (expression) => CachedPerson.query().withGraphJoined(expression),
      };

      await fc.assert(
        fc.asyncProperty(dataArb, stepsArb, async (data, steps) => {
          await write(data);
          const tree = treeOf(steps);
          const graph = sorted(data.people.map((row) => graphOf(data, row, tree)));

          for (const [name, load] of Object.entries(loads)) {
            const models = await load(expressionOf(tree));
            expect({ name, graph: sorted(models.map((it) => it.toJSON())) }).to.eql({
              name,
              graph,
            });
          }
        }),
        { numRuns: RUNS, seed: SEED },
      );
    });
  });
};
