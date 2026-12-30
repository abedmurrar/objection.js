const expect = require('expect.js');
const { Model } = require('../../../');

// `relatedQuery().for()` takes an id, an object with the id, a model or a query of
// the owner. Each must find and write the same rows, also when the relation starts
// from another column than the id: `for()` took the value of that column for the
// id, and wrote the rows of another owner. The codes here are the ids of others.
module.exports = (session) => {
  const { knex } = session;

  const DATA = {
    ownerFormSingles: [
      { id: 1, code: 2, name: 'first' },
      { id: 2, code: 1, name: 'second' },
      { id: 3, code: 4, name: 'third' },
    ],
    ownerFormPairs: [
      { a: 1, b: 2, code: 2 },
      { a: 2, b: 1, code: 1 },
      { a: 3, b: 4, code: 4 },
    ],
    ownerFormItems: [
      { id: 1, ownerCode: 2, a: 1, b: 2, name: 'first' },
      { id: 2, ownerCode: 1, a: 2, b: 1, name: 'second' },
      { id: 3, ownerCode: null, a: null, b: null, name: 'third' },
    ],
    ownerFormTags: [
      { id: 1, code: 2, name: 'first' },
      { id: 2, code: 1, name: 'second' },
      { id: 3, code: 5, name: 'third' },
    ],
    ownerFormJoins: [
      { ownerCode: 2, tagCode: 2 },
      { ownerCode: 1, tagCode: 1 },
    ],
  };
  const tables = Object.keys(DATA);

  class Tag extends Model {
    static tableName = 'ownerFormTags';
  }

  const relationsByCode = (table) => ({
    items: {
      relation: Model.HasManyRelation,
      modelClass: Item,
      join: { from: `${table}.code`, to: 'ownerFormItems.ownerCode' },
    },
    tags: {
      relation: Model.ManyToManyRelation,
      modelClass: Tag,
      join: {
        from: `${table}.code`,
        through: { from: 'ownerFormJoins.ownerCode', to: 'ownerFormJoins.tagCode' },
        to: 'ownerFormTags.code',
      },
    },
  });

  class Single extends Model {
    static tableName = 'ownerFormSingles';
    static relationMappings = () => relationsByCode('ownerFormSingles');
  }

  class Pair extends Model {
    static tableName = 'ownerFormPairs';
    static idColumn = ['a', 'b'];
    static relationMappings = () => ({
      ...relationsByCode('ownerFormPairs'),
      // Its columns are the id in another order.
      itemsById: {
        relation: Model.HasManyRelation,
        modelClass: Item,
        join: {
          from: ['ownerFormPairs.b', 'ownerFormPairs.a'],
          to: ['ownerFormItems.b', 'ownerFormItems.a'],
        },
      },
    });
  }

  class Item extends Model {
    static tableName = 'ownerFormItems';
    static relationMappings = () => ({
      single: {
        relation: Model.BelongsToOneRelation,
        modelClass: Single,
        join: { from: 'ownerFormItems.ownerCode', to: 'ownerFormSingles.code' },
      },
      pair: {
        relation: Model.BelongsToOneRelation,
        modelClass: Pair,
        join: {
          from: ['ownerFormItems.b', 'ownerFormItems.a'],
          to: ['ownerFormPairs.b', 'ownerFormPairs.a'],
        },
      },
    });
  }

  // The rows of a table that a write of the relation changes, as pairs of the row
  // before and after it. `undefined` is a row that isn't there.
  const [item, , freeItem] = DATA.ownerFormItems;
  const [tag, , freeTag] = DATA.ownerFormTags;
  const [single, , otherSingle] = DATA.ownerFormSingles;
  const [pair, , otherPair] = DATA.ownerFormPairs;

  const patchName = (query) => query.patch({ name: 'new' });
  const writesOfItems = (key, noKey) => ({
    insert: [
      (query) => query.insert({ id: 9, name: 'new' }),
      [undefined, { id: 9, ownerCode: null, a: null, b: null, name: 'new', ...key }],
    ],
    patch: [patchName, [item, { ...item, name: 'new' }]],
    delete: [(query) => query.delete(), [item, undefined]],
    unrelate: [(query) => query.unrelate(), [item, { ...item, ...noKey }]],
    'relate an id': [(query) => query.relate(3), [freeItem, { ...freeItem, ...key }]],
    'relate a row': [(query) => query.relate(freeItem), [freeItem, { ...freeItem, ...key }]],
  });
  const newJoin = { ownerCode: 2, tagCode: 5 };
  const writesOfTags = {
    insert: [
      (query) => query.insert({ id: 9, code: 9, name: 'new' }),
      [undefined, { id: 9, code: 9, name: 'new' }],
      [undefined, { ownerCode: 2, tagCode: 9 }],
    ],
    patch: [patchName, [tag, { ...tag, name: 'new' }]],
    delete: [(query) => query.delete(), [tag, undefined]],
    unrelate: [(query) => query.unrelate(), [DATA.ownerFormJoins[0], undefined]],
    'relate a key': [(query) => query.relate(5), [undefined, newJoin]],
    'relate a row': [(query) => query.relate(freeTag), [undefined, newJoin]],
  };

  const CASES = [
    [Single, single, 1, 'items', writesOfItems({ ownerCode: 2 }, { ownerCode: null })],
    [Single, single, 1, 'tags', writesOfTags],
    [Pair, pair, [1, 2], 'items', writesOfItems({ ownerCode: 2 }, { ownerCode: null })],
    [Pair, pair, [1, 2], 'tags', writesOfTags],
    [Pair, pair, [1, 2], 'itemsById', writesOfItems({ a: 1, b: 2 }, { a: null, b: null })],
    [
      Item,
      item,
      1,
      'single',
      {
        patch: [patchName, [single, { ...single, name: 'new' }]],
        delete: [(query) => query.delete(), [single, undefined]],
        unrelate: [(query) => query.unrelate(), [item, { ...item, ownerCode: null }]],
        'relate a key': [(query) => query.relate(4), [item, { ...item, ownerCode: 4 }]],
        'relate a row': [(query) => query.relate(otherSingle), [item, { ...item, ownerCode: 4 }]],
      },
    ],
    [
      Item,
      item,
      1,
      'pair',
      {
        patch: [(query) => query.patch({ code: 7 }), [pair, { ...pair, code: 7 }]],
        delete: [(query) => query.delete(), [pair, undefined]],
        unrelate: [(query) => query.unrelate(), [item, { ...item, a: null, b: null }]],
        'relate a row': [(query) => query.relate(otherPair), [item, { ...item, a: 3, b: 4 }]],
      },
    ],
  ];

  async function dropTables() {
    for (const table of tables) {
      await knex.schema.dropTableIfExists(table);
    }
  }

  async function resetTables() {
    for (const table of tables) {
      await knex(table).delete();
      await knex(table).insert(DATA[table]);
    }
  }

  const textsOf = (rows) => rows.map((row) => JSON.stringify(Object.entries(row).sort())).sort();

  async function changedRows() {
    const changes = { removed: [], added: [] };

    for (const table of tables) {
      const before = textsOf(DATA[table]);
      const after = textsOf(await knex(table));
      changes.removed.push(...before.filter((row) => !after.includes(row)));
      changes.added.push(...after.filter((row) => !before.includes(row)));
    }

    return { removed: changes.removed.sort(), added: changes.added.sort() };
  }

  describe('relatedQuery() with the owner in different forms', () => {
    before(async () => {
      await dropTables();

      for (const table of tables) {
        await knex.schema.createTable(table, (builder) => {
          for (const column of Object.keys(DATA[table][0])) {
            builder[column === 'name' ? 'string' : 'integer'](column);
          }
        });
      }
    });

    after(dropTables);

    for (const [Owner, row, id, relation, writes] of CASES) {
      const idProps = [Owner.idColumn].flat();
      const forms = {
        'an id': () => id,
        'an object with the id': () => Object.fromEntries(idProps.map((prop) => [prop, row[prop]])),
        'a row': () => ({ ...row }),
        'a model': () => Owner.fromJson(row),
        'a query': () => Owner.query(knex).findById(id),
      };

      it(`${Owner.name}.${relation} should write the same rows`, async () => {
        for (const [write, [run, ...changes]] of Object.entries(writes)) {
          const rowsAt = (index) => textsOf(changes.map((it) => it[index]).filter(Boolean));

          for (const [form, ownerOf] of Object.entries(forms)) {
            await resetTables();
            await run(Owner.relatedQuery(relation, knex).for(ownerOf()));

            expect({ write, form, ...(await changedRows()) }).to.eql({
              write,
              form,
              removed: rowsAt(0),
              added: rowsAt(1),
            });
          }
        }
      });
    }
  });
};
