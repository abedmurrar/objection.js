const fc = require('fast-check');
const expect = require('expect.js');
const { Model } = require('../../../');

// Random writes through relations, and random graphs, of rows whose ids have the
// tenant, like `['tenantId', 'id']`. All keys share the `tenantId` then: the ones of
// the relations with the ids, and the two of the join table with each other.
//
// Each write of one tenant also runs on tables without tenants, which have only the
// rows of that tenant. The rows, the results and the errors must be the same, and the
// rows of the other tenant must stay as they are. The writes that name rows of both
// tenants must leave the rows of the other one alone that they don't name.
//
// QUERY_FUZZ_RUNS sets the number of runs (40 by default), and QUERY_FUZZ_SEED the
// seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.QUERY_FUZZ_SEED || 3737);
const RUNS = Number(process.env.QUERY_FUZZ_RUNS || 40);

const TENANT = 1;
const OTHER = 2;
const TABLES = ['Studios', 'People', 'Movies', 'Casts'];

const id = fc.integer({ min: 1, max: 4 });
const name = fc.constantFrom('a', 'b');
const role = fc.constantFrom('x', 'y');
// Whether a row that a write names is of the other tenant.
const other = fc.boolean();

const rowsOf = (record) =>
  fc.uniqueArray(fc.record({ id, name, ...record }), { maxLength: 4, selector: (it) => it.id });

const dataArb = fc.record({
  Studios: rowsOf({}),
  People: rowsOf({}),
  Movies: rowsOf({ studioId: fc.option(id), prequelId: fc.option(id) }),
  Casts: fc.uniqueArray(fc.record({ movieId: id, personId: id, role: fc.option(role) }), {
    maxLength: 6,
    selector: (it) => `${it.movieId},${it.personId}`,
  }),
});

const RELATIONS = [
  { owners: 'Studios', relation: 'movies', related: 'Movies', kind: 'hasMany', key: 'studioId' },
  { owners: 'Movies', relation: 'studio', related: 'Studios', kind: 'belongsToOne' },
  { owners: 'Movies', relation: 'sequels', related: 'Movies', kind: 'hasMany', key: 'prequelId' },
  { owners: 'Movies', relation: 'prequel', related: 'Movies', kind: 'belongsToOne' },
  { owners: 'Movies', relation: 'actors', related: 'People', kind: 'manyToMany' },
  { owners: 'People', relation: 'actedIn', related: 'Movies', kind: 'manyToMany' },
];

const INSERTS = ['insert', 'insertAndFetch', 'insertGraph', 'insertGraphAndFetch'];

const listOf = (arb, maxLength = 2) =>
  fc.uniqueArray(arb, { minLength: 1, maxLength, selector: (it) => it.id });

const relationWriteArb = fc.record({
  type: fc.constant('relation'),
  relation: fc.constantFrom(...RELATIONS),
  ownerId: id,
  ownerForm: fc.constantFrom('ids', 'query', 'alias', 'model'),
  verb: fc.constantFrom('relate', ...INSERTS, 'unrelate', 'patch', 'delete'),
  rows: listOf(fc.record({ id: fc.integer({ min: 1, max: 6 }), name, other })),
  // Of the row of the join table, in a many-to-many relation.
  role: fc.option(role, { nil: undefined }),
});

const rowNode = { id, name: fc.option(name, { nil: undefined }), other };
const maybe = (arb) => fc.option(arb, { nil: undefined, freq: 2 });

const maybeMany = (arb) => maybe(fc.uniqueArray(arb, { maxLength: 2, selector: (it) => it.id }));

const movieNode = fc.record({
  ...rowNode,
  studio: maybe(fc.option(fc.record(rowNode), { freq: 3 })),
  prequel: maybe(fc.option(fc.record(rowNode), { freq: 3 })),
  sequels: maybeMany(fc.record(rowNode)),
  actors: maybeMany(fc.record({ ...rowNode, role: fc.option(role, { nil: undefined }) })),
});

const studioNode = fc.record({ ...rowNode, movies: maybeMany(movieNode) });

const graphWriteArb = fc.record({
  type: fc.constant('graph'),
  verb: fc.constantFrom('upsertGraph', 'insertGraph'),
  root: fc.oneof(
    fc.record({ table: fc.constant('Movies'), graph: listOf(movieNode) }),
    fc.record({ table: fc.constant('Studios'), graph: listOf(studioNode) }),
  ),
  options: fc.record({
    relate: fc.boolean(),
    unrelate: fc.boolean(),
    insertMissing: fc.boolean(),
    noDelete: fc.boolean(),
  }),
});

const writeArb = fc.oneof(relationWriteArb, graphWriteArb);

const isObject = (value) => value !== null && typeof value === 'object';

// The models of tables with or without the tenant in all keys.
function createModels(prefix, hasTenants) {
  const keyOf = (table, column) => {
    const key = `${prefix}${table}.${column}`;
    return hasTenants ? [`${prefix}${table}.tenantId`, key] : key;
  };

  class Base extends Model {
    static idColumn = hasTenants ? ['tenantId', 'id'] : 'id';
  }

  const throughCasts = (modelClass, from, fromKey, to, toKey) => ({
    relation: Model.ManyToManyRelation,
    modelClass,
    join: {
      from: keyOf(from, 'id'),
      through: { from: keyOf('Casts', fromKey), to: keyOf('Casts', toKey), extra: ['role'] },
      to: keyOf(to, 'id'),
    },
  });

  class Studios extends Base {
    static tableName = `${prefix}Studios`;
    static relationMappings = () => ({
      movies: {
        relation: Model.HasManyRelation,
        modelClass: Movies,
        join: { from: keyOf('Studios', 'id'), to: keyOf('Movies', 'studioId') },
      },
    });
  }

  class People extends Base {
    static tableName = `${prefix}People`;
    static relationMappings = () => ({
      actedIn: throughCasts(Movies, 'People', 'personId', 'Movies', 'movieId'),
    });
  }

  class Movies extends Base {
    static tableName = `${prefix}Movies`;
    static relationMappings = () => ({
      studio: {
        relation: Model.BelongsToOneRelation,
        modelClass: Studios,
        join: { from: keyOf('Movies', 'studioId'), to: keyOf('Studios', 'id') },
      },
      prequel: {
        relation: Model.BelongsToOneRelation,
        modelClass: Movies,
        join: { from: keyOf('Movies', 'prequelId'), to: keyOf('Movies', 'id') },
      },
      sequels: {
        relation: Model.HasManyRelation,
        modelClass: Movies,
        join: { from: keyOf('Movies', 'id'), to: keyOf('Movies', 'prequelId') },
      },
      actors: throughCasts(People, 'Movies', 'movieId', 'People', 'personId'),
    });
  }

  return { Studios, People, Movies };
}

module.exports = (session) => {
  const { knex } = session;

  // `idOf` and `rowOf` give a named row its key, and `other` rows the other tenant.
  const withTenants = {
    prefix: 'tenantFuzz',
    models: createModels('tenantFuzz', true),
    idOf: ({ id, other }) => [other ? OTHER : TENANT, id],
    idsOf: (rows) => rows.map(withTenants.idOf),
    rowOf: ({ other, ...row }) => ({ tenantId: other ? OTHER : TENANT, ...row }),
  };
  const withoutTenants = {
    prefix: 'plainFuzz',
    models: createModels('plainFuzz', false),
    idOf: ({ id }) => id,
    idsOf: (rows) => rows.map(withoutTenants.idOf),
    rowOf: ({ other, ...row }) => row,
  };

  async function dropTables() {
    for (const { prefix } of [withTenants, withoutTenants]) {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(prefix + table);
      }
    }
  }

  async function createTables({ prefix }, hasTenants) {
    const create = (table, columns, key) =>
      knex.schema.createTable(prefix + table, (builder) => {
        const allKeys = hasTenants ? ['tenantId', ...key] : key;
        for (const column of allKeys) {
          builder.integer(column).notNullable();
        }
        columns(builder);
        builder.primary(allKeys);
      });

    await create('Studios', (table) => table.string('name'), ['id']);
    await create('People', (table) => table.string('name'), ['id']);
    await create(
      'Movies',
      (table) => {
        table.string('name');
        table.integer('studioId');
        table.integer('prequelId');
      },
      ['id'],
    );
    await create('Casts', (table) => table.string('role'), ['movieId', 'personId']);
  }

  async function fill({ prefix }, dataByTenant) {
    for (const table of TABLES) {
      await knex(prefix + table).delete();
      const rows = dataByTenant.flatMap(({ data, tenantId }) =>
        data[table].map((row) => (tenantId === undefined ? row : { tenantId, ...row })),
      );
      if (rows.length > 0) {
        await knex(prefix + table).insert(rows);
      }
    }
  }

  const sortKey = (row) =>
    [row.tenantId, row.id, row.movieId, row.personId].map((it) => it ?? 0).join();

  // The rows of each table, of one tenant without its id.
  async function read({ prefix }, tenantId) {
    const data = {};
    for (const table of TABLES) {
      const query = knex(prefix + table);
      const rows = await (tenantId === undefined ? query : query.where({ tenantId }));
      data[table] = sortRows(rows.map(({ tenantId: _, ...row }) => row));
    }
    return data;
  }

  const sortRows = (rows) => [...rows].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));

  // A result without its tenants. Each model of it must have the tenant.
  function withoutTenant(value) {
    if (Array.isArray(value)) {
      return sortRows(value.map(withoutTenant));
    }
    if (!isObject(value)) {
      return value;
    }
    const { tenantId, ...rest } = value;
    expect(tenantId).to.equal(TENANT);
    return mapValues(rest, withoutTenant);
  }

  const sorted = (value) =>
    Array.isArray(value)
      ? sortRows(value.map(sorted))
      : isObject(value)
        ? mapValues(value, sorted)
        : value;

  const mapValues = (object, map) =>
    Object.fromEntries(Object.entries(object).map(([key, value]) => [key, map(value)]));

  const toJson = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));

  const takesOne = ({ kind }) => kind === 'belongsToOne';

  async function writeRelation(env, trx, { relation, ownerId, ownerForm, verb, rows, role }) {
    const Owner = env.models[relation.owners];
    const ownerKey = env.idOf({ id: ownerId });
    const findOwner = (alias) => {
      const query = Owner.query(trx);
      return (alias ? query.alias('o') : query).findById(ownerKey);
    };
    let owner = null;
    let query;

    if (ownerForm === 'model') {
      owner = await findOwner(false);
      if (owner === undefined) {
        return 'no owner';
      }
      query = owner.$relatedQuery(relation.relation, trx);
    } else {
      query = Owner.relatedQuery(relation.relation, trx).for(
        ownerForm === 'ids' ? [ownerKey] : findOwner(ownerForm === 'alias'),
      );
    }

    const extras = relation.kind === 'manyToMany' && role !== undefined ? { role } : {};

    if (verb === 'relate' && extras.role) {
      query.relate(rows.map(({ id, other }) => env.rowOf({ id, other, role })));
    } else if (verb === 'relate') {
      query.relate(takesOne(relation) ? env.idOf(rows[0]) : env.idsOf(rows));
    } else if (INSERTS.includes(verb)) {
      query[verb](env.rowOf({ ...rows[0], ...extras }));
    } else if (verb === 'patch') {
      query.patch({ name: 'patched', ...extras });
    } else {
      query[verb]();
    }

    const result = await query;
    return toJson(owner === null ? result : [{ ...owner.$toJson(), result }]);
  }

  function writeGraph(env, trx, { verb, root, options }) {
    const toGraph = (node) =>
      Array.isArray(node)
        ? node.map(toGraph)
        : isObject(node)
          ? env.rowOf(
              Object.fromEntries(
                Object.entries(node)
                  .filter(([, value]) => value !== undefined)
                  .map(([key, value]) => [key, toGraph(value)]),
              ),
            )
          : node;
    const query = env.models[root.table].query(trx);
    const graph = toGraph(root.graph);

    return verb === 'upsertGraph'
      ? query.upsertGraph(graph, options).then(toJson)
      : query.insertGraph(graph, { relate: options.relate }).then(toJson);
  }

  // The result of a write, or the class of its error, which rolls it back.
  async function run(env, write) {
    try {
      const result = await knex.transaction((trx) =>
        write.type === 'graph' ? writeGraph(env, trx, write) : writeRelation(env, trx, write),
      );
      return { result };
    } catch (err) {
      if (err instanceof TypeError || err instanceof ReferenceError) {
        throw err;
      }
      return { error: err.constructor.name, message: err.message };
    }
  }

  const load = (env, method, tenantId) =>
    env.models.Movies.query(knex)
      [method]('[studio.movies, prequel, sequels, actors.actedIn]')
      .modify((query) => {
        if (tenantId !== undefined) {
          query.where(`${env.prefix}Movies.tenantId`, tenantId);
        }
      })
      .then(toJson);

  // The write with all its rows of the first tenant.
  const ofOneTenant = (node) =>
    Array.isArray(node)
      ? node.map(ofOneTenant)
      : isObject(node)
        ? { ...mapValues(node, ofOneTenant), ...('other' in node ? { other: false } : {}) }
        : node;

  const getsKeyFromQuery = (write) =>
    write.type === 'relation' &&
    write.relation.kind === 'hasMany' &&
    INSERTS.includes(write.verb) &&
    ['query', 'alias'].includes(write.ownerForm);

  // The model of such an insert only has the foreign key when objection has to read it
  // for the id, or fetches the row.
  const withoutReadKey = (write, result) =>
    getsKeyFromQuery(write) && !write.verb.endsWith('AndFetch')
      ? { ...result, [write.relation.key]: undefined }
      : result;

  // An owner that the query doesn't find gives no tenant, which the id needs. Without
  // tenants, only the foreign key is null.
  const hasNoTenant = (write, data) =>
    getsKeyFromQuery(write) && !data[write.relation.owners].some((it) => it.id === write.ownerId);

  // expect.js cuts nested models out of its message.
  function expectSame(actual, expected) {
    try {
      expect(actual).to.eql(expected);
    } catch {
      throw new Error(`expected ${JSON.stringify(actual)} to equal ${JSON.stringify(expected)}`);
    }
  }

  const check = (property) => fc.assert(property, { seed: SEED, numRuns: RUNS });

  describe('random writes of rows whose ids have the tenant', () => {
    before(async () => {
      await dropTables();
      await createTables(withTenants, true);
      await createTables(withoutTenants, false);
    });

    after(dropTables);

    it('write the same as without tenants, and leave the other tenant alone', async () => {
      await check(
        fc.asyncProperty(dataArb, dataArb, writeArb, async (data, otherData, anyWrite) => {
          const write = ofOneTenant(anyWrite);
          fc.pre(!hasNoTenant(write, data));
          await fill(withoutTenants, [{ data }]);
          await fill(withTenants, [
            { data, tenantId: TENANT },
            { data: otherData, tenantId: OTHER },
          ]);
          const otherBefore = await read(withTenants, OTHER);

          const expected = await run(withoutTenants, write);
          const actual = await run(withTenants, write);

          if (actual.error !== undefined || expected.error !== undefined) {
            expect([actual.error, actual.message]).to.eql([
              expected.error,
              expected.error === actual.error ? actual.message : expected.message,
            ]);
          } else {
            expectSame(
              withoutReadKey(write, withoutTenant(actual.result)),
              withoutReadKey(write, sorted(expected.result)),
            );
          }

          expect(await read(withTenants, TENANT)).to.eql(await read(withoutTenants));
          expect(await read(withTenants, OTHER)).to.eql(otherBefore);

          for (const method of ['withGraphFetched', 'withGraphJoined']) {
            expect(withoutTenant(await load(withTenants, method, TENANT))).to.eql(
              sorted(await load(withoutTenants, method)),
            );
          }
        }),
      );
    });

    it('only change the rows of the other tenant that they name', async () => {
      await check(
        fc.asyncProperty(dataArb, dataArb, writeArb, async (data, otherData, anyWrite) => {
          // The roots and the owners are of the first tenant.
          const write = structuredClone(anyWrite);
          if (write.type === 'graph') {
            for (const node of write.root.graph) {
              node.other = false;
            }
          }
          await fill(withTenants, [
            { data, tenantId: TENANT },
            { data: otherData, tenantId: OTHER },
          ]);
          const before = await read(withTenants, OTHER);
          const outcome = await run(withTenants, write);
          const after = await read(withTenants, OTHER);

          if (outcome.error !== undefined || write.type === 'graph') {
            // Nothing in a graph moves a row to another tenant, or changes one there.
            expect(after).to.eql(before);
            return;
          }

          const { relation, ownerId, verb, rows } = write;
          const names = new Set();

          if (verb === 'relate' || INSERTS.includes(verb)) {
            const named = verb !== 'relate' || takesOne(relation) ? rows.slice(0, 1) : rows;
            for (const row of named.filter((it) => it.other)) {
              names.add(`${relation.related}:${row.id}`);
              if (takesOne(relation)) {
                // The movie moves to the tenant of its studio.
                names.add(`Movies:${ownerId}`);
              }
            }
          }

          for (const table of TABLES) {
            const unnamed = (rows) => rows.filter((row) => !names.has(`${table}:${row.id}`));
            expect(unnamed(after[table])).to.eql(unnamed(before[table]));
          }
        }),
      );
    });
  });
};
