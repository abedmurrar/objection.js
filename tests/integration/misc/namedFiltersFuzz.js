const fc = require('fast-check');
const expect = require('expect.js');
const { Model } = require('../../../');
const softDelete = require('../../../packages/objection-soft-delete');

// Random queries with `filters({ tenant: 1 })` on the rows of two tenants, whose
// keys also point at each other's rows. Such a query must give what the same
// query without the filter gives when the tables only have the rows of tenant 1,
// and a write must leave the rows of tenant 2 as they are.
//
// The writes also run with a filter that only applies to writes, so that a query
// sees the rows of both tenants and may only change those of tenant 1. They must
// change the same rows as with that condition in an `onBuild()` of the query.
//
// And `asFindQuery()` in a static `before` hook of a write must find the rows
// that the write changes, without a filter and with each of the two, and fewer of
// them with a condition of the hook.
//
// A static `afterFind()` that filters the rows of tenant 2 out must give the same
// graphs as the tables with only the rows of tenant 1.
//
// With the soft delete plugin, and the rows of tenant 2 deleted, finds and deletes
// must do the same as in tables without those rows, and `restore()` and the writes
// of `onlyDeleted()` must change the rows that a find with `onlyDeleted()` finds.
//
// Graphs whose nodes have ids of both tenants, with random options and markers,
// must leave the rows of tenant 2 as they are with each of the two filters. One
// that only has ids of tenant 1 must write the same as without the filter.
//
// QUERY_FUZZ_RUNS sets the number of runs (40 by default), and QUERY_FUZZ_SEED
// the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.QUERY_FUZZ_SEED || 3030);
const RUNS = Number(process.env.QUERY_FUZZ_RUNS || 40);

const TABLES = { people: 'nfPeople', pets: 'nfPets', movies: 'nfMovies', casts: 'nfCasts' };

const RELATIONS = {
  people: {
    parent: { to: 'people', isOne: true },
    children: { to: 'people' },
    pets: { to: 'pets' },
    movies: { to: 'movies', isManyToMany: true },
  },
  pets: { owner: { to: 'people', isOne: true } },
  movies: { actors: { to: 'people', isManyToMany: true } },
};
const ROOTS = Object.keys(RELATIONS);
const relationNames = (table) => Object.keys(RELATIONS[table]);

const id = fc.integer({ min: 1, max: 5 });
const n = fc.integer({ min: 0, max: 3 });
const key = fc.option(id, { freq: 4 });
const tenant = fc.constantFrom(1, 2);
const rowsOf = (columns) =>
  fc.uniqueArray(fc.record({ id, tenant, n, ...columns }), {
    maxLength: 5,
    selector: (row) => row.id,
  });

const dataArb = fc.record({
  people: rowsOf({ parentId: key }),
  pets: rowsOf({ ownerId: key }),
  movies: rowsOf({}),
  casts: fc.uniqueArray(fc.record({ personId: id, movieId: id, role: n }), {
    maxLength: 8,
    selector: (it) => `${it.personId},${it.movieId}`,
  }),
});

// A condition is a list: the first one is a `where`, and the others are joined
// with `or` or `and`. It can be in a callback, like `where((group) => ...)`, or in
// one in another one.
const conditionsArb = (table, depth = 1) =>
  fc.array(
    fc.record({
      isOr: fc.boolean(),
      condition: conditionArb(table, depth),
      callbacks: fc.constantFrom(0, 0, 1, 2),
    }),
    { maxLength: 2 },
  );

const conditionArb = (table, depth) => {
  const compare = fc.record({
    kind: fc.constant('compare'),
    column: fc.constantFrom('n', 'id'),
    op: fc.constantFrom('=', '>=', '<', '<>'),
    value: n,
  });

  if (depth === 0) {
    return compare;
  }

  const ofRelation = fc.constantFrom(...relationNames(table)).chain((relation) =>
    fc.record({
      kind: fc.constantFrom('exists', 'notExists', 'count'),
      relation: fc.constant(relation),
      min: fc.integer({ min: 0, max: 2 }),
      where: conditionsArb(RELATIONS[table][relation].to, depth - 1),
    }),
  );
  const inQuery = fc.constantFrom(...ROOTS).chain((from) =>
    fc.record({
      kind: fc.constantFrom('in', 'notIn'),
      from: fc.constant(from),
      limit: fc.option(fc.integer({ min: 1, max: 2 })),
      where: conditionsArb(from, depth - 1),
    }),
  );

  return fc.oneof(compare, ofRelation, inQuery);
};

const graphArb = (table, depth) =>
  fc
    .uniqueArray(fc.constantFrom(...relationNames(table)), {
      minLength: depth === 2 ? 1 : 0,
      maxLength: 2,
    })
    .chain((names) =>
      fc.record(
        Object.fromEntries(
          names.map((name) => [
            name,
            depth === 1 ? fc.constant({}) : graphArb(RELATIONS[table][name].to, depth - 1),
          ]),
        ),
      ),
    );

// Two conditions joined with `or`, which most of the rows meet.
const eitherArb = fc
  .tuple(conditionArb(null, 0), conditionArb(null, 0))
  .map((conditions) =>
    conditions.map((condition, i) => ({ isOr: i === 1, condition, callbacks: 0 })),
  );

// The owners of a `relatedQuery()`: ids, of rows of both tenants, or a query.
const ownersArb = (table) =>
  fc.oneof(
    fc.record({ ids: fc.uniqueArray(id, { minLength: 1, maxLength: 3 }) }),
    fc.record({
      where: conditionsArb(table, 0),
      limit: fc.option(fc.integer({ min: 1, max: 2 })),
    }),
  );

const queryArb = (kinds, depth = 1) =>
  fc.constantFrom(...ROOTS).chain((table) =>
    fc.constantFrom(...relationNames(table)).chain((relation) => {
      const { to } = RELATIONS[table][relation];

      return fc.record({
        kind: fc.constantFrom(...kinds),
        table: fc.constant(table),
        relation: fc.constant(relation),
        where: conditionsArb(table, depth),
        relatedWhere: conditionsArb(to, depth),
        owners: ownersArb(table),
        graph: graphArb(table, 2),
        limit: fc.option(fc.integer({ min: 1, max: 2 })),
        page: fc.integer({ min: 0, max: 1 }),
        isLeft: fc.boolean(),
        ids: fc.uniqueArray(id, { minLength: 1, maxLength: 3 }),
      });
    }),
  );

// A graph to write. The values of `n` and `role` are not those of a stored row,
// and the ids 6 and 7 are of no row.
const MARKERS = {
  upsertGraph: [null, null, null, null, null, null, '#delete', '#unrelate', '#dbRef'],
  insertGraph: [null, null, null, '#dbRef'],
};

const nodeArb = (table, depth, markers, isRoot = false) =>
  fc
    .record({
      id: fc.integer({ min: 1, max: 7 }),
      n: fc.integer({ min: 10, max: 12 }),
      marker: fc.constantFrom(...(isRoot ? [null] : markers)),
      related: depth === 0 ? fc.constant({}) : relatedNodesArb(table, depth, markers),
    })
    .map(({ id, n, marker, related }) =>
      marker === '#dbRef'
        ? { '#dbRef': id }
        : { id, tenant: 1, n, ...(marker && { [marker]: true }), ...related },
    );

const relatedNodesArb = (table, depth, markers) =>
  fc.uniqueArray(fc.constantFrom(...relationNames(table)), { maxLength: 2 }).chain((names) =>
    fc.record(
      Object.fromEntries(
        names.map((name) => {
          const { to, isOne, isManyToMany } = RELATIONS[table][name];
          const node = nodeArb(to, depth - 1, markers);
          const role = fc.option(fc.integer({ min: 10, max: 12 }));
          const related = isManyToMany
            ? fc.tuple(node, role).map(([it, role]) => (role === null ? it : { ...it, role }))
            : node;
          return [
            name,
            isOne
              ? fc.option(node, { freq: 4 })
              : fc.uniqueArray(related, { maxLength: 3, selector: nodeId }),
          ];
        }),
      ),
    ),
  );

const nodeId = (node) => node.id ?? node['#dbRef'];

const graphWriteArb = (method) =>
  fc.constantFrom(...ROOTS).chain((table) =>
    fc.record({
      method: fc.constant(method),
      table: fc.constant(table),
      nodes: fc.uniqueArray(nodeArb(table, 2, MARKERS[method], true), {
        minLength: 1,
        maxLength: 2,
        selector: nodeId,
      }),
      options:
        method === 'insertGraph'
          ? fc.record({ relate: fc.boolean() })
          : fc.record({
              relate: fc.boolean(),
              unrelate: fc.boolean(),
              insertMissing: fc.boolean(),
              update: fc.boolean(),
              noDelete: fc.boolean(),
              noUpdate: fc.constantFrom(false, false, true),
              updateBatchSize: fc.constantFrom(1, 3),
              fetchStrategy: fc.constantFrom('OnlyNeeded', 'OnlyIdentifiers', 'Everything'),
            }),
    }),
  );

// Calls `visit(table, node)` for each node of a graph.
const visitNodes = (table, nodes, visit) => {
  for (const node of nodes) {
    visit(table, node);

    for (const name of relationNames(table)) {
      visitNodes(RELATIONS[table][name].to, [node[name] ?? []].flat(), visit);
    }
  }
};

const READS = [
  'fetched',
  'joined',
  'page',
  'resultSize',
  'counts',
  'joinRelated',
  'related',
  'fetchGraph',
];
const WRITES = [
  'patch',
  'delete',
  'patchJoined',
  'patchMany',
  'patchCount',
  'relatedPatch',
  'relatedPatchRole',
  'relatedDelete',
  'unrelate',
  'relate',
  'upsertGraph',
];
// The writes that only change the rows of one table, and join rows.
const WRITES_OF_ROOT = ['patch', 'delete', 'patchJoined', 'patchMany', 'patchCount'];
const WRITES_OF_RELATED = ['relatedPatch', 'relatedPatchRole', 'relatedDelete'];
// The writes whose changed rows can be told from the values, which are 0 to 3.
const WRITES_TO_FIND = [
  'patch',
  'delete',
  'patchJoined',
  'patchMany',
  'relatedPatch',
  'relatedPatchRole',
  'relatedDelete',
];

module.exports = (session) => {
  describe('random queries with named filters', function () {
    this.timeout(120000);

    const { knex } = session;

    const createModels = (useSqlCache, hooks = {}, plugin = (modelClass) => modelClass) => {
      class Base extends plugin(Model) {
        static useSqlCache = useSqlCache;
        static filters = {
          tenant: (query, value) => query.where(`${query.tableRef()}.tenant`, value),
          writes: (query, value) => {
            if (!query.isFind()) {
              query.where(`${query.tableRef()}.tenant`, value);
            }
          },
        };
      }

      class Person extends Base {
        static tableName = TABLES.people;
        static relationMappings = () => ({
          parent: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: `${TABLES.people}.parentId`, to: `${TABLES.people}.id` },
          },
          children: {
            relation: Model.HasManyRelation,
            modelClass: Person,
            join: { from: `${TABLES.people}.id`, to: `${TABLES.people}.parentId` },
          },
          pets: {
            relation: Model.HasManyRelation,
            modelClass: Pet,
            join: { from: `${TABLES.people}.id`, to: `${TABLES.pets}.ownerId` },
          },
          movies: {
            relation: Model.ManyToManyRelation,
            modelClass: Movie,
            join: {
              from: `${TABLES.people}.id`,
              through: {
                from: `${TABLES.casts}.personId`,
                to: `${TABLES.casts}.movieId`,
                extra: ['role'],
              },
              to: `${TABLES.movies}.id`,
            },
          },
        });
      }

      class Pet extends Base {
        static tableName = TABLES.pets;
        static relationMappings = () => ({
          owner: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: `${TABLES.pets}.ownerId`, to: `${TABLES.people}.id` },
          },
        });
      }

      class Movie extends Base {
        static tableName = TABLES.movies;
        static relationMappings = () => ({
          actors: {
            relation: Model.ManyToManyRelation,
            modelClass: Person,
            join: {
              from: `${TABLES.movies}.id`,
              through: {
                from: `${TABLES.casts}.movieId`,
                to: `${TABLES.casts}.personId`,
                extra: ['role'],
              },
              to: `${TABLES.people}.id`,
            },
          },
        });
      }

      Object.assign(Base, hooks);

      return {
        people: Person.bindKnex(knex),
        pets: Pet.bindKnex(knex),
        movies: Movie.bindKnex(knex),
      };
    };

    const drop = async () => {
      for (const table of Object.values(TABLES)) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async () => {
      await drop();

      for (const [table, column] of Object.entries({
        people: 'parentId',
        pets: 'ownerId',
        movies: null,
      })) {
        await knex.schema.createTable(TABLES[table], (builder) => {
          builder.integer('id').primary();
          builder.integer('tenant').notNullable();
          builder.integer('n');
          builder.timestamp('deletedAt').nullable();

          if (column !== null) {
            builder.integer(column);
          }
        });
      }

      await knex.schema.createTable(TABLES.casts, (builder) => {
        builder.integer('personId');
        builder.integer('movieId');
        builder.integer('role');
        builder.primary(['personId', 'movieId']);
      });
    });

    after(drop);

    const isMine = (row) => row.tenant === 1;
    const onlyMine = (data) => ({
      ...data,
      ...Object.fromEntries(ROOTS.map((table) => [table, data[table].filter(isMine)])),
    });

    const writeTables = async (data) => {
      for (const [name, table] of Object.entries(TABLES)) {
        await knex(table).delete();

        if (data[name].length > 0) {
          await knex(table).insert(data[name]);
        }
      }
    };

    // Soft-deletes the rows of tenant 2.
    const deleteTheirs = async () => {
      for (const table of ROOTS) {
        await knex(TABLES[table])
          .where('tenant', 2)
          .update({ deletedAt: new Date('2020-01-01T00:00:00Z') });
      }
    };

    const readTables = async () => {
      const data = {};

      for (const [name, table] of Object.entries(TABLES)) {
        const rows = await knex(table).orderBy(name === 'casts' ? ['personId', 'movieId'] : ['id']);
        data[name] = rows.map(({ deletedAt, ...row }) =>
          deletedAt ? { ...row, isDeleted: true } : row,
        );
      }

      return data;
    };

    // A condition at the root names the table, as a joined graph has more of
    // them. In a subquery, a column is one of the innermost table.
    const addConditions = (models, table, query, conditions, prefix) => {
      for (const { isOr, condition, callbacks } of conditions) {
        if (callbacks !== 0) {
          const inner = [{ isOr: false, condition, callbacks: callbacks - 1 }];
          query[isOr ? 'orWhere' : 'where']((group) => {
            addConditions(models, table, group, inner, prefix);
          });
          continue;
        }

        const { kind, relation, where, min } = condition;
        const and = (method) => (isOr ? `or${method[0].toUpperCase()}${method.slice(1)}` : method);
        const related = () => {
          const { to } = RELATIONS[table][relation];
          return addConditions(models, to, models[table].relatedQuery(relation), where, '');
        };

        if (kind === 'compare') {
          query[and('where')](`${prefix}${condition.column}`, condition.op, condition.value);
        } else if (kind === 'exists') {
          query[and('whereExists')](related());
        } else if (kind === 'notExists') {
          query[and('whereNotExists')](related());
        } else if (kind === 'count') {
          query[and('where')](related().count(), '>=', min);
        } else {
          const subquery = models[condition.from].query().select('id');
          addConditions(models, condition.from, subquery, where, '');

          if (condition.limit !== null) {
            subquery.orderBy('id').limit(condition.limit);
          }

          query[and(kind === 'in' ? 'whereIn' : 'whereNotIn')](`${prefix}id`, subquery);
        }
      }

      return query;
    };

    const createQuery = (models, it, data) => {
      const { kind, table, relation, limit } = it;
      const modelClass = models[table];
      const { to, isOne, isManyToMany } = RELATIONS[table][relation];
      const name = TABLES[table];
      const root = () => addConditions(models, table, modelClass.query(), it.where, `${name}.`);
      const joinRelated = (query) => query[it.isLeft ? 'leftJoinRelated' : 'joinRelated'](relation);
      const limited = (query) =>
        limit === null ? query : query.orderBy(`${TABLES[to]}.id`).limit(limit);
      const related = (hasWhere = true) => {
        // Only a belongs-to-one relation can be related for several owners.
        const takesOne = kind === 'relate' && !isOne;
        const { where } = it.owners;
        const ids = takesOne ? it.owners.ids?.slice(0, 1) : it.owners.ids;
        const ownerLimit = takesOne ? 1 : it.owners.limit;
        const owners = ids ?? addConditions(models, table, modelClass.query(), where, '');

        if (!ids && ownerLimit !== null) {
          owners.orderBy('id').limit(ownerLimit);
        }

        const query = modelClass.relatedQuery(relation).for(owners);
        return hasWhere
          ? addConditions(models, to, query, it.relatedWhere, `${TABLES[to]}.`)
          : query;
      };

      switch (kind) {
        case 'fetched':
          return limit === null
            ? root().withGraphFetched(it.graph)
            : root().withGraphFetched(it.graph).orderBy('id').limit(limit);
        case 'joined':
          return root().withGraphJoined(it.graph);
        case 'page':
          return root().orderBy('id').page(it.page, 2);
        case 'resultSize':
          return root();
        case 'counts':
          return root().select(
            'id',
            addConditions(models, to, modelClass.relatedQuery(relation), it.relatedWhere, '')
              .count()
              .as('count'),
            modelClass.relatedQuery(relation).max('n').as('max'),
          );
        case 'joinRelated':
          return joinRelated(root()).select(`${name}.id`, `${relation}.id as relatedId`);
        case 'related':
          return related();
        case 'rows':
          return limit === null ? root() : root().orderBy(`${name}.id`).limit(limit);
        case 'relatedRows':
          return limited(related());
        case 'fetchGraph': {
          const rows = data[table].filter(isMine);
          return modelClass.fetchGraph(
            rows.map((row) => modelClass.fromDatabaseJson({ ...row })),
            it.graph,
          );
        }
        case 'patch':
          return limit === null
            ? root().patch({ n: 9 })
            : root().patch({ n: 9 }).orderBy('id').limit(limit);
        case 'delete':
          return limit === null ? root().delete() : root().delete().orderBy('id').limit(limit);
        case 'patchJoined':
          return joinRelated(root()).patch({ n: 9 }).where(`${relation}.n`, '>', 0);
        case 'patchMany':
          return modelClass
            .query()
            .patchMany(it.ids.map((rowId) => ({ id: rowId, n: 10 + rowId })));
        case 'patchCount':
          // MySQL can't read the table of an update in a subquery of its values.
          return to === table
            ? null
            : root().patch({ n: modelClass.relatedQuery(relation).count() });
        case 'relatedPatch':
          return limited(related().patch({ n: 9 }));
        case 'relatedPatchRole':
          // Also a column of the join rows, for the relations that have it.
          return limited(related().patch(isManyToMany ? { n: 9, role: 8 } : { n: 9 }));
        case 'relatedDelete':
          return limited(related().delete());
        case 'unrelate':
          return related(false).unrelate();
        case 'relate':
          return related(false).relate(isOne ? it.ids[0] : it.ids);
        case 'upsertGraph': {
          // Only sees the rows of tenant 1, so the graph only has those.
          const mine = onlyMine(data);
          const [person] = mine.people;

          if (person === undefined) {
            return null;
          }

          const pick = (rows) => rows.filter((row) => it.ids.includes(row.id));
          return models.people.query().upsertGraph(
            {
              id: person.id,
              n: 7,
              pets: [
                ...pick(mine.pets).map((row) => ({ id: row.id, n: 8 })),
                { id: 20, tenant: 1, n: 0 },
              ],
              movies: pick(mine.movies).map((row) => ({ id: row.id, n: 8 })),
            },
            { relate: true, unrelate: ['movies'] },
          );
        }
        default:
          throw new Error(kind);
      }
    };

    // The rows of a result in one order, on every level.
    const sorted = (value) => {
      if (Array.isArray(value)) {
        return value.map(sorted).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
      } else if (value !== null && typeof value === 'object') {
        return Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((name) => [name, sorted(value[name])]),
        );
      }

      // Counts are strings on Postgres.
      return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    };

    const run = async (
      models,
      it,
      data,
      stored,
      filters,
      { onBuild = null, isSoftDeleted = false } = {},
    ) => {
      const query = createQuery(models, it, data);

      if (query === null) {
        return null;
      }

      await writeTables(stored);

      if (isSoftDeleted) {
        await deleteTheirs();
      }

      if (filters) {
        query.filters(filters);
      }

      if (onBuild) {
        query.onBuild(onBuild);
      }

      const outcome = await (it.kind === 'resultSize' ? query.resultSize() : query).then(
        (result) => ({ result: sorted(JSON.parse(JSON.stringify(result))) }),
        (error) => ({ error: error.message }),
      );
      return { ...outcome, tables: await readTables() };
    };

    // The rows of tenant 2, and the join rows of its related rows.
    const expectTheirsUnchanged = (it, data, tables, isOfWritesOnly = false) => {
      const byId = (rows) => [...rows].sort((a, b) => a.id - b.id);
      const { to, isManyToMany } =
        it.kind === 'upsertGraph' ? RELATIONS.people.movies : RELATIONS[it.table][it.relation];
      const theirs = new Set(data[to].filter((row) => !isMine(row)).map((row) => row.id));
      const relatedKey = to === 'movies' ? 'movieId' : 'personId';
      const theirCasts = (rows) =>
        rows
          .filter((row) => isManyToMany && theirs.has(row[relatedKey]))
          .map((row) => JSON.stringify(row))
          .sort();

      for (const table of ROOTS) {
        expect(tables[table].filter((row) => !isMine(row))).to.eql(
          byId(data[table].filter((row) => !isMine(row))),
        );
      }

      // A filter of writes only lets `relate()` find the rows of tenant 2.
      if (it.kind !== 'relate' || !isOfWritesOnly) {
        expect(theirCasts(tables.casts)).to.eql(theirCasts(data.casts));
      }
    };

    for (const useSqlCache of [false, true]) {
      const models = createModels(useSqlCache);
      const suffix = useSqlCache ? ', with the SQL cache' : '';

      for (const kind of READS) {
        it(`${kind}${suffix}`, async () => {
          await fc.assert(
            fc.asyncProperty(dataArb, queryArb([kind]), async (data, it) => {
              const mine = onlyMine(data);
              const wanted = await run(models, it, mine, mine, null);
              const found = await run(models, it, data, data, { tenant: 1 });

              expect(wanted.error).to.equal(undefined);
              expect(found.error).to.equal(undefined);
              expect(found.result).to.eql(wanted.result);
            }),
            { numRuns: RUNS, seed: SEED, endOnFailure: false },
          );
        });
      }

      if (useSqlCache) {
        continue;
      }

      for (const kind of WRITES) {
        it(`${kind}${suffix}`, async () => {
          await fc.assert(
            fc.asyncProperty(dataArb, queryArb([kind]), async (data, it) => {
              const mine = onlyMine(data);
              let own = it;

              if (kind === 'relate') {
                // Without a filter, `relate()` also writes an id that isn't there.
                const { to, isOne } = RELATIONS[it.table][it.relation];
                const ids = (isOne ? it.ids.slice(0, 1) : it.ids).filter((rowId) =>
                  mine[to].some((row) => row.id === rowId),
                );

                if (ids.length === 0) {
                  const { tables } = await run(models, it, data, data, { tenant: 1 });

                  expectTheirsUnchanged(it, data, tables);
                  expect(sorted(tables)).to.eql(sorted(data));
                  return;
                }

                own = { ...it, ids };
              }

              const wanted = await run(models, own, mine, mine, null);
              const found = await run(models, it, data, data, { tenant: 1 });

              if (wanted === null || found === null) {
                return;
              }

              expectTheirsUnchanged(it, data, found.tables);

              if (wanted.error !== undefined) {
                expect(found.error).not.to.equal(undefined);
                return;
              }

              expect(found.error).to.equal(undefined);

              // Without the filter, `unrelate()` also takes a key that points at
              // a row that isn't there.
              if (kind === 'unrelate') {
                return;
              }

              for (const table of ROOTS) {
                expect(found.tables[table].filter(isMine)).to.eql(wanted.tables[table]);
              }

              if (kind !== 'upsertGraph') {
                expect(found.result).to.eql(wanted.result);
                expect(found.tables.casts).to.eql(wanted.tables.casts);
              }
            }),
            { numRuns: RUNS, seed: SEED, endOnFailure: false },
          );
        });

        it(`${kind}, with a filter of writes only`, async () => {
          await fc.assert(
            fc.asyncProperty(dataArb, queryArb([kind]), async (data, it) => {
              const found = await run(models, it, data, data, { writes: 1 });

              if (found === null) {
                return;
              }

              expectTheirsUnchanged(it, data, found.tables, true);

              // Only the unrelate of a many-to-many relation is a write of the
              // query itself. The others update the table with the key.
              const { to, isManyToMany } = RELATIONS[it.table][it.relation];
              const isOfRelated =
                WRITES_OF_RELATED.includes(kind) || (kind === 'unrelate' && isManyToMany);
              const written = WRITES_OF_ROOT.includes(kind) ? it.table : isOfRelated && to;

              if (written) {
                const wanted = await run(models, it, data, data, null, {
                  onBuild: (query) => {
                    query.where(`${TABLES[written]}.tenant`, 1);
                  },
                });

                expect(found).to.eql(wanted);
              }
            }),
            { numRuns: RUNS, seed: SEED, endOnFailure: false },
          );
        });
      }
    }

    const writeGraph = async (models, { method, table, nodes, options }, stored, filters) => {
      await writeTables(stored);

      const query = models[table].query()[method](structuredClone(nodes), options);
      const error = await (filters ? query.filters(filters) : query).then(
        () => null,
        (error) => error.message,
      );
      return { error, tables: await readTables() };
    };

    // The join rows that a graph may not change: those of the rows of tenant 2
    // that it has as related rows of a many-to-many relation.
    const theirCastsOf = ({ table, nodes }, data) => {
      const relations = new Set();
      // Also a relation without nodes, whose related rows the graph unrelates.
      visitNodes(table, nodes, (_, node) => {
        for (const name of Object.keys(node)) {
          relations.add(name);
        }
      });
      const theirs = (name) =>
        new Set(data[name].filter((row) => !isMine(row)).map((row) => row.id));
      const [people, movies] = [theirs('people'), theirs('movies')];

      return data.casts.filter(
        (row) =>
          (!relations.has('movies') || movies.has(row.movieId)) &&
          (!relations.has('actors') || people.has(row.personId)),
      );
    };

    for (const method of ['upsertGraph', 'insertGraph']) {
      const models = createModels(false);

      for (const filters of [{ tenant: 1 }, { writes: 1 }]) {
        const [name] = Object.keys(filters);

        it(`${method}() of ids of both tenants, with the filter ${name}`, async () => {
          await fc.assert(
            fc.asyncProperty(dataArb, graphWriteArb(method), async (data, it) => {
              const { tables } = await writeGraph(models, it, data, filters);

              for (const table of ROOTS) {
                const theirs = (rows) =>
                  rows.filter((row) => !isMine(row)).sort((a, b) => a.id - b.id);
                expect(theirs(tables[table])).to.eql(theirs([...data[table]]));
              }

              for (const row of theirCastsOf(it, data)) {
                expect(tables.casts.map((it) => JSON.stringify(it))).to.contain(
                  JSON.stringify(row),
                );
              }
            }),
            { numRuns: RUNS, seed: SEED, endOnFailure: false },
          );
        });
      }

      it(`${method}() of ids of one tenant`, async () => {
        await fc.assert(
          fc.asyncProperty(dataArb, graphWriteArb(method), async (data, it) => {
            const mine = onlyMine(data);
            const rows = [];
            visitNodes(it.table, it.nodes, (table, node) => rows.push(`${table} ${nodeId(node)}`));

            // Of a row that the graph has twice, either one can be written last.
            fc.pre(new Set(rows).size === rows.length);
            fc.pre(
              !ROOTS.some((table) =>
                data[table].some((row) => !isMine(row) && rows.includes(`${table} ${row.id}`)),
              ),
            );

            const wanted = await writeGraph(models, it, mine, null);
            const found = await writeGraph(models, it, data, { tenant: 1 });
            expect(found.error === null).to.equal(wanted.error === null);

            for (const table of ROOTS) {
              expect(found.tables[table].filter(isMine)).to.eql(wanted.tables[table]);
            }

            expect(found.tables.casts).to.eql(wanted.tables.casts);
          }),
          { numRuns: RUNS, seed: SEED, endOnFailure: false },
        );
      });
    }

    const filtersToFind = {
      'without a filter': null,
      'with a filter': { tenant: 1 },
      'with a filter of writes only': { writes: 1 },
    };

    for (const kind of WRITES_TO_FIND) {
      for (const [name, filters] of Object.entries(filtersToFind)) {
        it(`asFindQuery() in a hook of ${kind}, ${name}`, async () => {
          let found;
          let foundWithN;
          const idsOf = async (query) => {
            const rows = await query.select(`${query.tableRef()}.id`);
            // A row for each joined row.
            return [...new Set(rows.map((row) => row.id))].sort();
          };
          const find = async ({ asFindQuery }) => {
            found = await idsOf(asFindQuery());
            // A condition of the hook only narrows the rows.
            const query = asFindQuery();
            foundWithN = await idsOf(query.where(`${query.tableRef()}.n`, '>=', 2));
          };
          const models = createModels(false, { beforeUpdate: find, beforeDelete: find });

          await fc.assert(
            fc.asyncProperty(
              dataArb,
              queryArb([kind]),
              fc.option(eitherArb, { freq: 2 }),
              fc.boolean(),
              async (data, query, either, all) => {
                const it = {
                  ...query,
                  ...(either && { where: either, relatedWhere: either }),
                  ...(all && { limit: null }),
                };
                const { error, tables } = await run(models, it, data, data, filters);
                expect(error).to.equal(undefined);

                const table = WRITES_OF_ROOT.includes(kind)
                  ? it.table
                  : RELATIONS[it.table][it.relation].to;
                const after = new Map(tables[table].map((row) => [row.id, row]));
                const changed = data[table].filter((row) => after.get(row.id)?.n !== row.n);
                const ids = (rows) => rows.map((row) => row.id).sort();

                expect(found).to.eql(ids(changed));

                // With a limit, the condition makes room for other rows.
                if (it.limit === null) {
                  expect(foundWithN).to.eql(ids(changed.filter((row) => row.n >= 2)));
                }
              },
            ),
            { numRuns: RUNS, seed: SEED, endOnFailure: false },
          );
        });
      }
    }

    for (const useSqlCache of [false, true]) {
      const suffix = useSqlCache ? ', with the SQL cache' : '';
      const models = createModels(useSqlCache);
      const hookedModels = {
        'a hook': createModels(useSqlCache, { afterFind: ({ result }) => result.filter(isMine) }),
        'an async hook': createModels(useSqlCache, {
          afterFind: async ({ result }) => result.filter(isMine),
        }),
      };

      for (const kind of ['fetched', 'joined', 'fetchGraph']) {
        for (const [name, hooked] of Object.entries(hookedModels)) {
          it(`${kind} with ${name} that filters the rows${suffix}`, async () => {
            await fc.assert(
              // The hook doesn't filter the rows that a subquery reads, and runs
              // after a limit.
              fc.asyncProperty(dataArb, queryArb([kind], 0), async (data, query) => {
                const it = { ...query, limit: null };
                const mine = onlyMine(data);
                const wanted = await run(models, it, mine, mine, null);
                const found = await run(hooked, it, data, data, null);

                expect(wanted.error).to.equal(undefined);
                expect(found.error).to.equal(undefined);
                expect(found.result).to.eql(wanted.result);
              }),
              { numRuns: RUNS, seed: SEED, endOnFailure: false },
            );
          });
        }
      }
    }

    const softModels = createModels(false, {}, softDelete());
    const plainModels = createModels(false);
    const softRun = (it, data) => run(softModels, it, data, data, null, { isSoftDeleted: true });
    const alive = (rows) => rows.filter((row) => !row.isDeleted);

    for (const kind of READS) {
      it(`the soft delete plugin: ${kind}`, async () => {
        await fc.assert(
          fc.asyncProperty(dataArb, queryArb([kind]), async (data, it) => {
            const mine = onlyMine(data);
            const wanted = await run(plainModels, it, mine, mine, null);
            const found = await softRun(it, data);

            expect(found.error).to.equal(undefined);
            expect(found.result).to.eql(wanted.result);
          }),
          { numRuns: RUNS, seed: SEED, endOnFailure: false },
        );
      });
    }

    for (const kind of ['delete', 'relatedDelete']) {
      it(`the soft delete plugin: ${kind}`, async () => {
        await fc.assert(
          fc.asyncProperty(dataArb, queryArb([kind]), async (data, it) => {
            const mine = onlyMine(data);
            const wanted = await run(plainModels, it, mine, mine, null);
            const found = await softRun(it, data);

            expect(found.error).to.equal(undefined);
            expect(found.result).to.eql(wanted.result);

            for (const table of ROOTS) {
              expect(alive(found.tables[table])).to.eql(wanted.tables[table]);
              // No row is gone.
              expect(found.tables[table].length).to.equal(data[table].length);
            }
          }),
          { numRuns: RUNS, seed: SEED, endOnFailure: false },
        );
      });
    }

    const writesOfDeleted = {
      'restore()': [(query) => query.restore(), ({ isDeleted, ...row }) => row],
      'onlyDeleted().hardDelete()': [(query) => query.onlyDeleted().hardDelete(), () => null],
      'onlyDeleted().patch()': [
        (query) => query.onlyDeleted().patch({ n: 9 }),
        (row) => ({ ...row, n: 9 }),
      ],
      'onlyDeleted().delete()': [(query) => query.onlyDeleted().delete(), (row) => row],
    };

    for (const kind of ['rows', 'relatedRows']) {
      for (const [name, [write, change]] of Object.entries(writesOfDeleted)) {
        it(`the soft delete plugin: ${name} of ${kind}`, async () => {
          await fc.assert(
            fc.asyncProperty(dataArb, queryArb([kind]), async (data, it) => {
              const table = kind === 'rows' ? it.table : RELATIONS[it.table][it.relation].to;

              await writeTables(data);
              await deleteTheirs();
              const before = await readTables();
              const rows = await createQuery(softModels, it, data).onlyDeleted();
              const ids = new Set(rows.map((row) => row.id));

              await write(createQuery(softModels, it, data));

              const wanted = before[table]
                .map((row) => (ids.has(row.id) ? change(row) : row))
                .filter((row) => row !== null);
              expect(await readTables()).to.eql({ ...before, [table]: wanted });
            }),
            { numRuns: RUNS, seed: SEED, endOnFailure: false },
          );
        });
      }
    }
  });
};
