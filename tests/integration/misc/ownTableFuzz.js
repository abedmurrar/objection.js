const fc = require('fast-check');
const expect = require('expect.js');
const { Model, raw, ref } = require('../../../');

// Random writes whose conditions and values have subqueries, of the table that they
// write and of another one. A find with the same clauses reads the rows and the values
// right before each write: the write must change these rows to these values, and no
// others. Databases that read rows which the write had changed already fail.
//
// Writes that only read other tables have cases of their own, as MySQL and MariaDB get
// another SQL for them.
//
// QUERY_FUZZ_RUNS sets the number of runs (200 by default), and QUERY_FUZZ_SEED
// the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.QUERY_FUZZ_SEED || 4242);
const RUNS = Number(process.env.QUERY_FUZZ_RUNS || 200);

const n = fc.integer({ min: 0, max: 4 });
const id = fc.integer({ min: 1, max: 7 });
// `freq: 2` gives `null` half of the time, and `freq: 1` would always give it.
const maybe = (arb) => fc.option(arb, { freq: 2 });

const dataArb = fc.record({
  people: fc.uniqueArray(fc.record({ id, parentId: fc.option(id, { freq: 4 }), n }), {
    minLength: 3,
    maxLength: 7,
    selector: (it) => it.id,
  }),
  friends: fc.uniqueArray(fc.record({ personId: id, friendId: id }), {
    maxLength: 9,
    selector: (it) => `${it.personId},${it.friendId}`,
  }),
  tags: fc.array(fc.record({ personId: id, m: n }), { maxLength: 7 }),
});

// A subquery of the people related to a person, or of those with a smaller `n`.
const subqueryArb = fc.record({
  of: fc.constantFrom('children', 'parent', 'friends', 'smaller'),
  maxN: maybe(n),
  // Another relation, inside the subquery: `children` inside `children` would
  // have the same alias.
  having: maybe(fc.constantFrom('tags', 'mentees')),
  aggregate: fc.constantFrom('max', 'min', 'sum', 'count'),
});

const OWN_TABLE_KINDS = ['exists', 'notExists', 'aggregate', 'isParent', 'notParent'];
const TAG_KINDS = ['hasTag', 'hasNoTag', 'isTagged', 'isNotTagged', 'maxTag'];

const conditionsArb = (kinds) =>
  fc.array(
    fc.record({
      kind: fc.constantFrom(...kinds, 'n'),
      or: fc.boolean(),
      subquery: subqueryArb,
      op: fc.constantFrom('=', '<', '>='),
      n,
    }),
    { maxLength: 3 },
  );

const valueArb = fc.oneof(
  fc.record({ kind: fc.constant('plain'), n }),
  fc.record({ kind: fc.constantFrom('aggregate', 'sum'), subquery: subqueryArb }),
  // Of the joined parent, or of the row itself without that join.
  fc.record({ kind: fc.constantFrom('joined', 'joinedSum'), n }),
);

const patchArb = fc.record({ n: valueArb, parentId: fc.constantFrom('keep', 'null', 'parent') });

const writeArb = fc.oneof(
  fc.record({ kind: fc.constant('delete') }),
  { arbitrary: fc.record({ kind: fc.constant('patch'), patch: patchArb }), weight: 3 },
  fc.record({
    kind: fc.constant('patchMany'),
    patches: fc.uniqueArray(fc.record({ id, n: valueArb }), {
      minLength: 1,
      maxLength: 7,
      selector: (it) => it.id,
    }),
  }),
);

const caseArb = fc.record({
  data: dataArb,
  write: writeArb,
  conditions: fc.oneof(conditionsArb([...OWN_TABLE_KINDS, ...TAG_KINDS]), conditionsArb(TAG_KINDS)),
  // One owner, or the ones that a query finds.
  owner: maybe(fc.record({ id, relation: fc.constantFrom('children', 'friends'), maxN: maybe(n) })),
  alias: fc.constantFrom(null, null, 'p'),
  join: fc.constantFrom(null, null, 'tags', 'parent', 'parent'),
  range: maybe(
    fc.record({
      limit: fc.integer({ min: 1, max: 8 }),
      offset: fc.constantFrom(0, 0, 1),
      direction: fc.constantFrom('asc', 'desc'),
    }),
  ),
});

module.exports = (session) => {
  describe('random writes with subqueries', function () {
    this.timeout(120000);

    const { knex } = session;

    class BasePerson extends Model {
      static tableName = 'ofPeople';
      static relationMappings = () => ({
        parent: {
          relation: Model.BelongsToOneRelation,
          modelClass: BasePerson,
          join: { from: 'ofPeople.parentId', to: 'ofPeople.id' },
        },
        children: {
          relation: Model.HasManyRelation,
          modelClass: BasePerson,
          join: { from: 'ofPeople.id', to: 'ofPeople.parentId' },
        },
        // The same as `children`, with an alias of its own.
        mentees: {
          relation: Model.HasManyRelation,
          modelClass: BasePerson,
          join: { from: 'ofPeople.id', to: 'ofPeople.parentId' },
        },
        friends: {
          relation: Model.ManyToManyRelation,
          modelClass: BasePerson,
          join: {
            from: 'ofPeople.id',
            through: { from: 'ofFriends.personId', to: 'ofFriends.friendId' },
            to: 'ofPeople.id',
          },
        },
        tags: {
          relation: Model.HasManyRelation,
          modelClass: BaseTag,
          join: { from: 'ofPeople.id', to: 'ofTags.personId' },
        },
      });
    }

    class BaseTag extends Model {
      static tableName = 'ofTags';
    }

    const Person = BasePerson.bindKnex(knex);
    const Tag = BaseTag.bindKnex(knex);

    before(async () => {
      await dropTables();
      await knex.schema.createTable('ofPeople', (table) => {
        table.integer('id').primary();
        table.integer('parentId');
        table.integer('n');
      });
      await knex.schema.createTable('ofFriends', (table) => {
        table.integer('personId');
        table.integer('friendId');
      });
      await knex.schema.createTable('ofTags', (table) => {
        table.increments('id');
        table.integer('personId');
        table.integer('m');
      });
    });

    after(dropTables);

    async function dropTables() {
      for (const table of ['ofPeople', 'ofFriends', 'ofTags']) {
        await knex.schema.dropTableIfExists(table);
      }
    }

    async function writeTables({ people, friends, tags }) {
      for (const [table, rows] of [
        ['ofPeople', people],
        ['ofFriends', friends],
        ['ofTags', tags],
      ]) {
        await knex(table).delete();

        if (rows.length > 0) {
          await knex(table).insert(rows);
        }
      }
    }

    const readPeople = () => knex('ofPeople').select('id', 'parentId', 'n').orderBy('id');

    // `table` is the name of the written table in the query.
    function subqueryOf({ of, maxN, having }, table) {
      const query =
        of === 'smaller'
          ? Person.query().alias(of).whereColumn(`${of}.n`, '<', `${table}.n`)
          : Person.relatedQuery(of);

      if (maxN !== null) {
        query.where(`${of}.n`, '<=', maxN);
      }

      return having === null ? query : query.whereExists(Person.relatedQuery(having));
    }

    const aggregateOf = (subquery, table) =>
      subqueryOf(subquery, table)[subquery.aggregate](`${subquery.of}.n`);

    const parentIds = () => Person.query().select('parentId').whereNotNull('parentId');
    const tagsOf = (it) => Person.relatedQuery('tags').where('tags.m', it.op, it.n);
    const taggedIds = (it) => Tag.query().select('personId').where('m', it.op, it.n);

    const CONDITIONS = {
      exists: (query, it, table) => query.whereExists(subqueryOf(it.subquery, table)),
      notExists: (query, it, table) => query.whereNotExists(subqueryOf(it.subquery, table)),
      aggregate: (query, it, table) => query.where(aggregateOf(it.subquery, table), it.op, it.n),
      isParent: (query, _, table) => query.whereIn(`${table}.id`, parentIds()),
      notParent: (query, _, table) => query.whereNotIn(`${table}.id`, parentIds()),
      hasTag: (query, it) => query.whereExists(tagsOf(it)),
      hasNoTag: (query, it) => query.whereNotExists(tagsOf(it)),
      isTagged: (query, it, table) => query.whereIn(`${table}.id`, taggedIds(it)),
      isNotTagged: (query, it, table) => query.whereNotIn(`${table}.id`, taggedIds(it)),
      maxTag: (query, it) => query.where(Person.relatedQuery('tags').max('tags.m'), it.op, it.n),
      n: (query, it, table) => query.where(`${table}.n`, it.op, it.n),
    };

    const VALUES = {
      plain: (value) => value.n,
      aggregate: (value, table) => aggregateOf(value.subquery, table),
      sum: (value, table) =>
        raw('?? + coalesce(?, 0)', [`${table}.n`, aggregateOf(value.subquery, table)]),
      joined: (_, table, joined) => ref(`${joined}.n`),
      joinedSum: (value, table, joined) =>
        raw('?? + ?? + ?', [`${table}.n`, `${joined}.n`, value.n]),
    };

    const valueOf = (value, table, joined) => VALUES[value.kind](value, table, joined);

    const patchOf = (patch, table, joined) => ({
      n: valueOf(patch.n, table, joined),
      ...(patch.parentId === 'null' && { parentId: null }),
      ...(patch.parentId === 'parent' && {
        parentId: Person.relatedQuery('parent').select('parent.parentId'),
      }),
    });

    // The values of `patch` for the row `id`, read by a find.
    async function readPatch(patch, id, joinsParent) {
      const row = {};
      const joined = joinsParent ? 'parent' : 'ofPeople';

      for (const [column, value] of Object.entries(patchOf(patch, 'ofPeople', joined))) {
        if (value === null || typeof value === 'number') {
          row[column] = value;
        } else {
          const query = Person.query().findById(id).select(value.as('value'));
          const found = await (joinsParent ? query.joinRelated('parent') : query);
          row[column] = found.value === null ? null : Number(found.value);
        }
      }

      return row;
    }

    it('should change the rows that a find with the same clauses returns', async () => {
      await fc.assert(
        fc.asyncProperty(caseArb, async ({ data, write, conditions, ...options }) => {
          const isMany = write.kind === 'patchMany';
          const isDelete = write.kind === 'delete';
          // `patchMany()` throws in a query of a relation.
          const owner = isMany ? null : options.owner;
          // MariaDB 10.6 has no alias in a delete, and rejects a joined one
          // whose conditions read its table.
          const isMariaDbDelete = session.isMariaDb() && isDelete;
          const alias = owner !== null || isMariaDbDelete ? null : options.alias;
          const join = isMany || isMariaDbDelete ? null : options.join;
          const range = isMany ? null : options.range;
          const table = alias ?? 'ofPeople';
          // A many-to-many patch joins in the subquery that finds its rows, so its values
          // can't read the joined table.
          const readsParent = join === 'parent' && owner?.relation !== 'friends';
          const joined = readsParent ? 'parent' : table;

          await writeTables(data);

          const ownerRow = data.people.find((it) => it.id === owner?.id);
          const hasOwnersQuery = owner !== null && owner.maxN !== null;
          const start = () => {
            if (hasOwnersQuery) {
              const owners = Person.query().select('id').where('n', '<=', owner.maxN);
              return Person.relatedQuery(owner.relation).for(owners);
            }

            return ownerRow === undefined
              ? Person.query()
              : Person.fromJson(ownerRow).$relatedQuery(owner.relation);
          };

          const withClauses = (query) => {
            if (alias !== null) {
              query.alias(alias);
            }

            if (join !== null) {
              query.joinRelated(join);
            }

            query.where((group) => {
              for (const it of conditions) {
                const condition = (query) => CONDITIONS[it.kind](query, it, table);
                it.or ? group.orWhere((inner) => void condition(inner)) : condition(group);
              }
            });

            if (range !== null) {
              query.orderBy(`${table}.id`, range.direction).limit(range.limit).offset(range.offset);
            }

            return query;
          };

          // The find of a `relatedQuery()` has the name of the relation as its alias.
          const find = hasOwnersQuery ? start().alias(table) : start();
          const found = await withClauses(find).select(`${table}.id`);
          const patches = isMany ? new Map(write.patches.map((it) => [it.id, it])) : null;
          const ids = [...new Set(found.map((it) => it.id))].filter(
            (id) => !isMany || patches.has(id),
          );
          const wanted = new Map(data.people.map((it) => [it.id, it]));

          for (const id of ids) {
            if (isDelete) {
              wanted.delete(id);
            } else {
              const patch = isMany ? { n: patches.get(id).n } : write.patch;
              wanted.set(id, {
                ...wanted.get(id),
                ...(await readPatch(patch, id, readsParent)),
              });
            }
          }

          const query = start();

          if (isDelete) {
            query.delete();
          } else if (isMany) {
            query.patchMany(
              write.patches.map(({ id, n }) => ({ id, n: valueOf(n, table, table) })),
            );
          } else {
            query.patch(patchOf(write.patch, table, joined));
          }

          const count = await withClauses(query);

          expect(await readPeople()).to.eql([...wanted.values()].sort((a, b) => a.id - b.id));
          expect(count).to.equal(ids.length);
        }),
        { numRuns: RUNS, seed: SEED },
      );
    });
  });
};
