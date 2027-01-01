const fc = require('fast-check');
const Knex = require('knex');
const expect = require('expect.js');
const { Model, ref, raw, fn } = require('../../../');

// Random queries that are cloned at a random place, after which either the clone
// or the query it was cloned from goes on. The other one must stay as it was,
// and the one that goes on must be the query that the same calls build without a
// clone. Nothing runs: the test compares the SQL and what the query tells about
// itself.
//
// QUERY_FUZZ_RUNS sets the number of runs (1000 by default), and QUERY_FUZZ_SEED
// the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.QUERY_FUZZ_SEED || 5151);
const RUNS = Number(process.env.QUERY_FUZZ_RUNS || 1000);

const FINDS = {
  where: (q) => q.where('n', '>', 1),
  'where(function)': (q) => q.where((it) => it.where('n', 1).orWhere('n', 2)),
  'where(ref)': (q) => q.where(ref('people.n'), 3),
  orWhere: (q) => q.orWhere('n', 4),
  whereIn: (q) => q.whereIn('id', [1, 2]),
  whereExists: (q, { Person }) => q.whereExists(Person.relatedQuery('pets')),
  whereNull: (q) => q.whereNull('n'),
  findById: (q) => q.findById(1),
  findByIds: (q) => q.findByIds([1, 2]),
  findOne: (q) => q.findOne({ n: 5 }),
  select: (q) => q.select('id'),
  'select(ref)': (q) => q.select(ref('people.n').as('m')),
  'select(subquery)': (q, { Person }) =>
    q.select(Person.relatedQuery('pets').count().as('petCount')),
  'select(raw)': (q) => q.select(raw('1 + ?', [2]).as('three')),
  distinct: (q) => q.distinct('n'),
  count: (q) => q.count('id as c'),
  max: (q) => q.max('n'),
  alias: (q) => q.alias('a'),
  'other alias': (q) => q.alias('b'),
  from: (q) => q.from('others'),
  'from(as)': (q) => q.from('others as o'),
  withSchema: (q) => q.withSchema('s1'),
  'other schema': (q) => q.withSchema('s2'),
  joinRelated: (q) => q.joinRelated('pets'),
  'joinRelated(parent)': (q) => q.joinRelated('parent as p'),
  'leftJoinRelated(nested)': (q) => q.leftJoinRelated('[friends, parent.pets]'),
  innerJoin: (q) => q.innerJoin('pets', 'pets.ownerId', 'people.id'),
  groupBy: (q) => q.groupBy('n'),
  having: (q) => q.having('n', '>', 0),
  orderBy: (q) => q.orderBy('n', 'desc'),
  'orderBy(id)': (q) => q.orderBy('id'),
  limit: (q) => q.limit(3),
  offset: (q) => q.offset(2),
  page: (q) => q.page(2, 10),
  range: (q) => q.range(0, 4),
  first: (q) => q.first(),
  union: (q, { Person }) => q.union(Person.query().where('n', 9)),
  with: (q, { Person }) => q.with('w', Person.query().select('id')),
  forceIndex: (q) => q.forceIndex('idx_n'),
  forUpdate: (q) => q.forUpdate(),
  skipLocked: (q) => q.forUpdate().skipLocked(),
  clearWhere: (q) => q.clearWhere(),
  clearSelect: (q) => q.clearSelect(),
  clearOrder: (q) => q.clearOrder(),
  'clear(limit)': (q) => q.clear('limit'),
  'clear(pattern)': (q) => q.clear(/where|join/i),
  clearWithGraph: (q) => q.clearWithGraph(),
  modify: (q) => q.modify('small'),
  modifiers: (q) => q.modifiers({ small: (it) => it.where('n', '<', 1) }),
  'other modifiers': (q) => q.modifiers({ big: (it) => it.where('n', '>', 100) }),
  withGraphFetched: (q) => q.withGraphFetched('pets'),
  'withGraphFetched(nested)': (q) => q.withGraphFetched('parent(small).[pets, friends]'),
  withGraphJoined: (q) => q.withGraphJoined('pets'),
  'withGraphJoined(nested)': (q) => q.withGraphJoined('parent.friends', { minimize: true }),
  'withGraphJoined(options)': (q) => q.withGraphJoined('friends', { joinOperation: 'innerJoin' }),
  // The same relation as `withGraphJoined`, with another kind of join.
  'withGraphJoined(inner)': (q) => q.withGraphJoined('pets', { joinOperation: 'innerJoin' }),
  modifyGraph: (q) => q.modifyGraph('pets', (it) => it.where('n', 6)),
  'modifyGraph(name)': (q) => q.modifyGraph('pets', 'small'),
  allowGraph: (q) => q.allowGraph('[pets, parent.pets]'),
  'other allowGraph': (q) => q.allowGraph('friends'),
  context: (q) => q.context({ a: 1 }),
  'other context': (q) => q.context({ b: { c: 2 } }),
  onBuild: (q) => q.onBuild((it) => it.where('n', 7)),
  onBuildKnex: (q) => q.onBuildKnex((it) => it.whereNotNull('n')),
  hintComment: (q) => q.hintComment('MAX_EXECUTION_TIME(1000)'),
  comment: (q) => q.comment('a comment'),
  sqlTags: (q) => q.sqlTags({ route: '/a' }),
  'other sqlTags': (q) => q.sqlTags({ job: 'b' }),
  timeout: (q) => q.timeout(100),
  throwIfNotFound: (q) => q.throwIfNotFound(),
  castTo: (q, { Pet }) => q.castTo(Pet),
  resolve: (q) => q.resolve([{ id: 1 }]),
  reject: (q) => q.reject(new Error('rejected')),
  findOptions: (q) => q.findOptions({ callAfterFind: false }),
};

const WRITES = {
  patch: (q) => q.patch({ n: 1 }),
  'other patch': (q) => q.patch({ n: ref('n'), name: 'x' }),
  update: (q) => q.update({ n: 2 }),
  'patch(fn)': (q) => q.patch({ n: fn.coalesce(ref('n'), 0) }),
  delete: (q) => q.delete(),
  insert: (q) => q.insert({ n: 3, name: 'y' }),
  'insert(array)': (q) => q.insert([{ n: 3 }, { n: 4 }]),
  onConflict: (q) => q.onConflict('id'),
  merge: (q) => q.merge(),
  'merge(columns)': (q) => q.merge(['n']),
  ignore: (q) => q.ignore(),
  returning: (q) => q.returning('n'),
  relate: (q) => q.relate(1),
  unrelate: (q) => q.unrelate(),
};
// They are part of an insert, or of a query of a relation.
const NOT_ALONE = ['onConflict', 'merge', 'merge(columns)', 'ignore', 'relate', 'unrelate'];

const METHODS = { ...FINDS, ...WRITES };

// The methods whose SQL the other databases don't have.
const ONLY_IN = {
  forceIndex: ['mysql2'],
  skipLocked: ['mysql2', 'pg'],
};

// Methods that change the same part of a query. A clone that shares such a part only
// shows when one of them comes before it and another one after it, which hardly
// happens with 5 of all the methods, so most methods of a case are from one group.
const GROUPS = Object.fromEntries(
  Object.entries({
    joins: /join|alias|from|schema/i,
    graphs: /graph|modif/i,
    selects: /select|distinct|count|max|groupBy/i,
    wheres: /where|find|having/i,
    pages: /order|limit|offset|page|range|first|union|with$/,
    hooks: /context|onBuild|comment|sqlTags|timeout|modif/i,
    results: /castTo|resolve|reject|findOptions|throwIfNotFound|first/,
    upserts: /insert|onConflict|merge|ignore|returning/,
    writes: /patch|update|delete|relate$|returning|where/,
  }).map(([group, names]) => [group, Object.keys(METHODS).filter((name) => names.test(name))]),
);

const STARTS = {
  query: ({ Person }) => Person.query(),
  'relatedQuery(children)': ({ Person }) => Person.relatedQuery('children').for([1, 2]),
  'relatedQuery(friends)': ({ Person }) => Person.relatedQuery('friends').for(1),
  '$query()': ({ Person }) => Person.fromJson({ id: 1, n: 1 }).$query(),
  '$relatedQuery(friends)': ({ Person }) => Person.fromJson({ id: 1 }).$relatedQuery('friends'),
};

function defineModels(knex) {
  class Base extends Model {
    static modifiers = { small: (query) => query.where('n', '<', 10) };
    static tableMetadata = () => ({ columns: ['id', 'n', 'name', 'parentId', 'ownerId'] });
  }

  class Pet extends Base {
    static tableName = 'pets';
  }

  class Person extends Base {
    static tableName = 'people';
    static relationMappings = () => ({
      parent: {
        relation: Model.BelongsToOneRelation,
        modelClass: Person,
        join: { from: 'people.parentId', to: 'people.id' },
      },
      children: {
        relation: Model.HasManyRelation,
        modelClass: Person,
        join: { from: 'people.id', to: 'people.parentId' },
      },
      pets: {
        relation: Model.HasManyRelation,
        modelClass: Pet,
        join: { from: 'people.id', to: 'pets.ownerId' },
      },
      friends: {
        relation: Model.ManyToManyRelation,
        modelClass: Person,
        join: {
          from: 'people.id',
          through: { from: 'friends.personId', to: 'friends.friendId', extra: ['since'] },
          to: 'people.id',
        },
      },
    });
  }

  return { Person: Person.bindKnex(knex), Pet: Pet.bindKnex(knex) };
}

const messageOf = (get) => {
  try {
    return get();
  } catch (err) {
    return `throws ${err.message}`;
  }
};

// What there is to see of a query, without changing it.
const PARTS = {
  // `toKnexQuery()` calls the hooks of the query, so it gets a clone. Two of them,
  // as the first one must not change the query either.
  sql: (query) => query.clone().toKnexQuery().toSQL().toNative(),
  sqlAgain: (query) => query.clone().toKnexQuery().toSQL().toNative(),
  graph: (query) => query.graphExpressionObject(),
  allowedGraph: (query) => query.allowedGraphExpression()?.toString(),
  resultModel: (query) => query.resultModelClass().name,
  isResolvedOrRejected: (query) => query.isExplicitlyResolvedOrRejected(),
  findOptions: (query) => ({ ...query.findOptions() }),
  context: (query) => ({ ...query.context() }),
  isFind: (query) => query.isFind(),
  hasWheres: (query) => query.hasWheres(),
  hasSelects: (query) => query.hasSelects(),
  hasWithGraph: (query) => query.hasWithGraph(),
  has: (query) => Object.keys(METHODS).filter((name) => query.has(name)),
  tableRef: (query) => query.tableRefFor(query.modelClass()),
  tableName: (query) => query.tableNameFor(query.modelClass()),
};

const knexSqlOf = (knexQuery) => knexQuery.toSQL().toNative();

const stateOf = (query) =>
  Object.fromEntries(
    Object.entries(PARTS).map(([name, read]) => [name, messageOf(() => read(query))]),
  );

describe('random clones of a query', function () {
  this.timeout(300000);

  for (const client of ['mysql2', 'pg', 'sqlite3']) {
    describe(client, () => {
      const knex = Knex({ client, useNullAsDefault: client === 'sqlite3' });
      const models = defineModels(knex);

      // Calls the methods until one throws, which leaves the query as it is.
      const call = (query, names) => {
        for (const name of names) {
          const error = messageOf(() => {
            METHODS[name](query, models);
            return null;
          });

          if (error !== null) {
            return `${name} ${error}`;
          }
        }

        return null;
      };

      for (const name of Object.keys(METHODS).filter((name) => !NOT_ALONE.includes(name))) {
        it(`should have SQL for ${name}`, () => {
          const query = models.Person.query();

          expect(call(query, [name])).to.equal(null);

          if (!ONLY_IN[name] || ONLY_IN[name].includes(client)) {
            expect(stateOf(query).sql).to.have.property('sql');
          }
        });
      }

      // knex's own `clone()`, of the query that objection built.
      it('should have the same SQL in a clone of the knex query', () => {
        const names = fc
          .constantFrom(...Object.values(GROUPS))
          .chain((group) => fc.array(fc.constantFrom(...group), { minLength: 1, maxLength: 5 }));

        fc.assert(
          fc.property(fc.constantFrom(...Object.keys(STARTS)), names, (start, names) => {
            const query = STARTS[start](models);

            if (call(query, names) !== null) {
              return;
            }

            const sql = messageOf(() => knexSqlOf(query.clone().toKnexQuery()));
            const sqlOfClone = messageOf(() => knexSqlOf(query.clone().toKnexQuery().clone()));

            expect({ clone: sqlOfClone }).to.eql({ clone: sql });
          }),
          { numRuns: RUNS, seed: SEED },
        );
      });

      // What the fork writes itself, as knex can't.
      for (const [name, [clients, build, sql]] of Object.entries({
        'an index hint': [['mysql2'], (q) => q.forceIndex('idx_n'), 'force index (`idx_n`)'],
        'a hint comment of a patch': [
          ['mysql2'],
          (q) => q.patch({ n: 1 }).hintComment('NO_MERGE()'),
          'update /*+ NO_MERGE() */',
        ],
        'the tables of a lock': [
          ['mysql2'],
          (q) => q.joinRelated('pets').forUpdate('people'),
          'for update of `people`',
        ],
        'the conditions of a merge': [
          ['mysql2'],
          (q) => q.insert({ id: 1, n: 1 }).onConflict('id').merge().where('people.n', 2),
          'if(',
        ],
        'the returning() of a delete': [
          ['sqlite3'],
          (q) => q.delete().returning('n'),
          'returning `n`',
        ],
        'a groupBy() next to a union()': [
          ['mysql2', 'pg', 'sqlite3'],
          (q) => q.union(models.Person.query()).groupBy('n'),
          /group by .n. union/,
        ],
      })) {
        if (clients.includes(client)) {
          it(`should have ${name} in a clone of the knex query`, () => {
            const knexQuery = build(models.Person.query()).toKnexQuery();
            const before = knexQuery.toSQL().sql;

            expect(before).to[sql instanceof RegExp ? 'match' : 'contain'](sql);
            expect(knexQuery.clone().toSQL().sql).to.equal(before);
            expect(knexQuery.toSQL().sql).to.equal(before);
          });
        }
      }

      it('should take a graph after a query like it was built', () => {
        const query = models.Person.query().withGraphJoined('pets');
        const sqlOf = (query) => query.toKnexQuery().toString();

        expect(sqlOf(query)).to.not.contain('friends');
        expect(sqlOf(query.clone().withGraphJoined('friends'))).to.equal(
          sqlOf(models.Person.query().withGraphJoined('pets').withGraphJoined('friends')),
        );
        expect(sqlOf(query.clone().modifyGraph('pets', 'small'))).to.equal(
          sqlOf(models.Person.query().withGraphJoined('pets').modifyGraph('pets', 'small')),
        );
        expect(
          sqlOf(query.clone().withGraphJoined('pets', { joinOperation: 'innerJoin' })),
        ).to.contain('inner join');
        expect(sqlOf(query)).to.not.contain('inner join');
        expect(sqlOf(query.clone().alias('p'))).to.equal(
          sqlOf(models.Person.query().withGraphJoined('pets').alias('p')),
        );
        expect(sqlOf(query.withGraphJoined('friends'))).to.equal(
          sqlOf(models.Person.query().withGraphJoined('pets').withGraphJoined('friends')),
        );
      });

      it('should not change when a clone goes on, or the query it was cloned from', () => {
        const calls = fc.constantFrom(...Object.values(GROUPS)).chain((group) => {
          const names = fc.array(
            fc.oneof(
              { weight: 3, arbitrary: fc.constantFrom(...group) },
              { weight: 1, arbitrary: fc.constantFrom(...Object.keys(METHODS)) },
            ),
            { maxLength: 5 },
          );

          return fc.tuple(names, names);
        });

        fc.assert(
          fc.property(
            fc.constantFrom(...Object.keys(STARTS)),
            calls,
            fc.boolean(),
            (start, [before, after], cloneGoesOn) => {
              const query = STARTS[start](models);

              if (call(query, before) !== null) {
                return;
              }

              // Not looked at before it goes on: if building a query made it miss
              // what comes later, this one would miss it too.
              const same = STARTS[start](models);
              const sameBefore = STARTS[start](models);
              call(same, before);
              call(sameBefore, before);

              const clone = query.clone();
              const [other, stays] = cloneGoesOn ? [clone, query] : [query, clone];
              const state = stateOf(stays);

              expect({ equal: stateOf(clone) }).to.eql({ equal: stateOf(sameBefore) });
              expect(call(other, after)).to.eql(call(same, after));
              expect({ stays: stateOf(stays) }).to.eql({ stays: state });
              expect({ goesOn: stateOf(other) }).to.eql({ goesOn: stateOf(same) });
            },
          ),
          { numRuns: RUNS, seed: SEED },
        );
      });
    });
  }
});
