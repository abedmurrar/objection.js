const fc = require('fast-check');
const expect = require('expect.js');
const { Model } = require('../../../');
const { KEY_LAYOUTS, tablesOf } = require('../../../testUtils/keyLayouts');

// Random rows and random relation expressions for withGraphFetched(),
// withGraphJoined() and fetchGraph(), with and without the SQL cache. The graph
// they must load is computed here from the rows, not by objection. An
// expression has up to 5 relations, on any level, some of them twice under
// another name, and some with a modifier that filters the rows. One can be
// recursive, with the others inside it. The keys are an `id`, or have two
// columns with other names than the properties.
//
// QUERY_FUZZ_RUNS sets the number of runs (30 by default), and QUERY_FUZZ_SEED
// the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.QUERY_FUZZ_SEED || 4242);
const RUNS = Number(process.env.QUERY_FUZZ_RUNS || 30);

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
    // The levels of `^`, if the related rows are of the same table.
    levels: fc.constantFrom(0, 0, 1, 2, 3, Infinity),
  }),
  { maxLength: 5 },
);

function treeOf(steps) {
  const root = { table: 'people', levels: 0, children: {} };
  const nodes = [root];

  for (const [i, step] of steps.entries()) {
    const parent = nodes[step.parent % nodes.length];
    const names = Object.keys(RELATIONS[parent.table]);
    const relation = names[step.relation % names.length];
    const table = RELATIONS[parent.table][relation].to;
    // More of them would join too many tables.
    const isRecursive = table === parent.table && nodes.every((it) => it.levels === 0);
    // The next level of a recursive relation has its name.
    const isTaken = relation in parent.children || (parent.levels > 0 && parent.name === relation);
    const node = {
      name: isTaken ? `${relation}${i}` : relation,
      relation,
      modifier: step.modifier,
      table,
      levels: isRecursive ? step.levels : 0,
      children: {},
    };

    parent.children[node.name] = node;
    nodes.push(node);
  }

  return Object.assign(root, { levelsOfTree: Math.max(...nodes.map((it) => it.levels)) });
}

// The relations of a row that the node `node` loaded.
function childrenOf(node) {
  return node.levels > 1
    ? { ...node.children, [node.name]: { ...node, levels: node.levels - 1 } }
    : node.children;
}

// The relation expression of a tree.
function expressionOf(node) {
  const expression = {};

  for (const [name, child] of Object.entries(node.children)) {
    expression[name] = {
      $relation: child.relation,
      $modify: child.modifier === null ? [] : [child.modifier],
      $recursive: child.levels === Infinity ? true : child.levels,
      ...expressionOf(child),
    };
  }

  return expression;
}

// The same expression as a string.
function textOf(node) {
  const texts = Object.values(node.children).map((child) => {
    const modifier = child.modifier === null ? '' : `(${child.modifier})`;
    const levels = child.levels === Infinity ? '.^' : child.levels > 0 ? `.^${child.levels}` : '';
    const below = Object.keys(child.children).length > 0 ? `.${textOf(child)}` : '';

    return `${child.relation}${modifier} as ${child.name}${levels}${below}`;
  });

  return `[${texts.join(', ')}]`;
}

// The row with the relations of the tree, as the models must have them.
function graphOf(data, row, node) {
  const graph = { ...row };

  for (const [name, child] of Object.entries(childrenOf(node))) {
    const { isOne, find } = RELATIONS[node.table][child.relation];
    const related = find(data, row)
      .filter(child.modifier === null ? () => true : FILTERS[child.modifier])
      .map((it) => graphOf(data, it, child));

    graph[name] = isOne ? (related[0] ?? null) : related;
  }

  return graph;
}

function withoutLoops(data) {
  const people = data.people.map((row) => ({
    ...row,
    parentId: row.parentId < row.id ? row.parentId : null,
  }));

  return { ...data, people };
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

function defineModels(knex, layout, tables, useSqlCache) {
  const refs = (table, key) => layout.refs(key, tables[table]);

  class Base extends Model {
    static idColumn = layout.refs('id');
    static columnNameMappers = layout.columnNameMappers;
    static useSqlCache = useSqlCache;
    static modifiers = {
      few: (query) => query.where('n', '<', 2),
      fewOrNone: (query) => query.whereNull('n').orWhere('n', '<', 1),
    };
  }

  const cast = (from, to) => ({
    from: refs('casts', from),
    to: refs('casts', to),
    extra: ['role'],
  });

  class Person extends Base {
    static tableName = tables.people;
    static relationMappings = () => ({
      parent: {
        relation: Model.BelongsToOneRelation,
        modelClass: Person,
        join: { from: refs('people', 'parentId'), to: refs('people', 'id') },
      },
      children: {
        relation: Model.HasManyRelation,
        modelClass: Person,
        join: { from: refs('people', 'id'), to: refs('people', 'parentId') },
      },
      pets: {
        relation: Model.HasManyRelation,
        modelClass: Pet,
        join: { from: refs('people', 'id'), to: refs('pets', 'ownerId') },
      },
      movies: {
        relation: Model.ManyToManyRelation,
        modelClass: Movie,
        join: {
          from: refs('people', 'id'),
          through: cast('personId', 'movieId'),
          to: refs('movies', 'id'),
        },
      },
    });
  }

  class Pet extends Base {
    static tableName = tables.pets;
    static relationMappings = () => ({
      owner: {
        relation: Model.BelongsToOneRelation,
        modelClass: Person,
        join: { from: refs('pets', 'ownerId'), to: refs('people', 'id') },
      },
    });
  }

  class Movie extends Base {
    static tableName = tables.movies;
    static relationMappings = () => ({
      actors: {
        relation: Model.ManyToManyRelation,
        modelClass: Person,
        join: {
          from: refs('movies', 'id'),
          through: cast('movieId', 'personId'),
          to: refs('people', 'id'),
        },
      },
    });
  }

  return Person.bindKnex(knex);
}

module.exports = (session) => {
  for (const [layoutName, layout] of Object.entries(KEY_LAYOUTS)) {
    defineTests(session, layoutName, layout);
  }
};

function defineTests(session, layoutName, layout) {
  describe(`random graphs that a query loads with ${layoutName}`, function () {
    const knex = session.knex;
    const tables = tablesOf('rf', layout);
    this.timeout(120000);

    before(async () => {
      for (const table of Object.values(tables)) {
        await knex.schema.dropTableIfExists(table);
      }

      const otherKeys = { people: ['parentId'], pets: ['ownerId'], movies: [] };

      for (const [name, keys] of Object.entries(otherKeys)) {
        await knex.schema.createTable(tables[name], (table) => {
          for (const column of layout.columnsOf('id')) {
            table.integer(column).notNullable();
          }

          table.primary(layout.columnsOf('id'));
          table.integer('n');

          for (const column of keys.flatMap((key) => layout.columnsOf(key))) {
            table.integer(column);
          }
        });
      }

      await knex.schema.createTable(tables.casts, (table) => {
        for (const column of ['personId', 'movieId'].flatMap((key) => layout.columnsOf(key))) {
          table.integer(column).notNullable();
        }

        table.string('role', 4);
      });
    });

    after(async () => {
      for (const table of Object.values(tables)) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    async function write(data) {
      for (const [name, table] of Object.entries(tables)) {
        await knex(table).delete();

        if (data[name].length > 0) {
          await knex(table).insert(data[name].map((row) => layout.toColumns(row)));
        }
      }
    }

    it('should have the related rows of the data, however they are loaded', async () => {
      const Person = defineModels(knex, layout, tables, false);
      // The same classes in every run, so later runs find SQL in the cache.
      const CachedPerson = defineModels(knex, layout, tables, true);

      // The names of the joined tables of three levels can be too long.
      const join = (query, tree) =>
        query.withGraphJoined(expressionOf(tree), { minimize: tree.levelsOfTree > 0 });

      const loads = {
        fetched: (tree) => Person.query().withGraphFetched(expressionOf(tree)),
        'fetched by a string': (tree) => Person.query().withGraphFetched(textOf(tree)),
        'fetched in batches': (tree) =>
          Person.query().withGraphFetched(expressionOf(tree), { maxBatchSize: 2 }),
        fetchGraph: async (tree) => Person.fetchGraph(await Person.query(), expressionOf(tree)),
        'fetched with the cache': (tree) =>
          CachedPerson.query().withGraphFetched(expressionOf(tree)),
      };

      // Not with a `^` without a number, which has no end in a join.
      const joins = {
        joined: (tree) => join(Person.query(), tree),
        'joined with the cache': (tree) => join(CachedPerson.query(), tree),
        'joined from the cache': (tree) => join(CachedPerson.query(), tree),
      };

      await fc.assert(
        fc.asyncProperty(dataArb, stepsArb, async (randomData, steps) => {
          const tree = treeOf(steps);
          const isEndless = tree.levelsOfTree === Infinity;
          // It loads until there are no more rows, so no person can be below itself.
          const data = isEndless ? withoutLoops(randomData) : randomData;
          const graph = sorted(data.people.map((row) => graphOf(data, row, tree)));

          await write(data);

          for (const [name, load] of Object.entries(isEndless ? loads : { ...loads, ...joins })) {
            const models = await load(tree);
            expect({
              name,
              graph: sorted(layout.fromGraph(models.map((it) => it.toJSON()))),
            }).to.eql({
              name,
              graph,
            });
          }
        }),
        { numRuns: RUNS, seed: SEED },
      );
    });
  });
}
