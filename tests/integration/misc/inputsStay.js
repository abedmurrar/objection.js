const expect = require('expect.js');
const { Model, raw } = require('../../../');

const ITEMS = 'is_items';
const TAGS = 'is_tags';
const ITEM_TAGS = 'is_item_tags';

// No write changes the objects it is given: a callback that `attempts` runs again
// after a deadlock, or a loop that inserts one object many times, uses them again.
// The inputs are frozen, so a write that changes one throws, and compared
// afterwards, for a change that a frozen object doesn't stop.
module.exports = (session) => {
  const { knex } = session;

  class Base extends Model {
    static jsonAttributes = ['data'];
    // The defaults are added to nested objects too.
    static jsonSchema = {
      type: 'object',
      properties: {
        id: { type: 'integer' },
        n: { type: 'integer', default: 1 },
        name: { type: ['string', 'null'] },
        data: {
          type: 'object',
          properties: {
            a: { type: 'integer', default: 2 },
            deep: { type: 'object', properties: { b: { type: 'integer', default: 3 } } },
          },
        },
      },
    };

    $beforeInsert() {
      this.name = `${this.name ?? ''}!`;
    }

    $beforeUpdate() {
      this.name = `${this.name ?? ''}?`;
    }
  }

  class Tag extends Base {
    static tableName = TAGS;
  }

  class Item extends Base {
    static tableName = ITEMS;
    static relationMappings = {
      children: {
        relation: Model.HasManyRelation,
        modelClass: Item,
        join: { from: `${ITEMS}.id`, to: `${ITEMS}.parentId` },
      },
      parent: {
        relation: Model.BelongsToOneRelation,
        modelClass: Item,
        join: { from: `${ITEMS}.parentId`, to: `${ITEMS}.id` },
      },
      tags: {
        relation: Model.ManyToManyRelation,
        modelClass: Tag,
        join: {
          from: `${ITEMS}.id`,
          through: { from: `${ITEM_TAGS}.itemId`, to: `${ITEM_TAGS}.tagId`, extra: ['role'] },
          to: `${TAGS}.id`,
        },
      },
    };
  }

  const items = () => Item.query(knex);
  const related = (name) => Item.fromJson({ id: 1 }).$relatedQuery(name, knex);
  const data = () => ({ deep: {}, list: [{ x: 1 }], at: new Date(0) });
  const graph = () => ({
    name: 'root',
    data: data(),
    parent: { name: 'parent', data: data() },
    children: [{ name: 'child', data: data(), tags: [{ name: 'tag', role: 'r' }] }],
    tags: [{ name: 'tag', role: 's', data: data() }],
  });

  // The input of each write, and the write.
  const WRITES = {
    'insert()': [() => ({ data: data() }), (it) => items().insert(it)],
    'insert() of several': [() => [{ data: data() }, { n: 4 }], (it) => items().insert(it)],
    'insertAndFetch()': [() => ({ data: data() }), (it) => items().insertAndFetch(it)],
    'insert() of a relation': [() => ({ data: data() }), (it) => related('children').insert(it)],
    'insert() of a many-to-many relation': [
      () => ({ data: data(), role: 'r' }),
      (it) => related('tags').insert(it),
    ],
    'insert() of a belongs-to-one relation': [
      () => ({ data: data() }),
      (it) => related('parent').insert(it),
    ],
    'insert().onConflict().merge()': [
      () => ({ id: 1, data: data() }),
      (it) => items().insert(it).onConflict('id').merge({ data: it.data }),
    ],
    'insertGraph()': [graph, (it) => items().insertGraph(it)],
    'insertGraph() with #ref': [
      () => [
        { '#id': 'a', name: 'a' },
        { name: 'b', children: [{ name: '#ref{a.name}' }] },
      ],
      (it) => items().insertGraph(it, { allowRefs: true }),
    ],
    'insertGraph() with #dbRef': [
      () => ({ name: 'b', tags: [{ '#dbRef': 1, role: 'r' }] }),
      (it) => items().insertGraph(it, { allowRefs: true }),
    ],
    'insertGraph() with relate': [
      () => ({ name: 'b', tags: [{ id: 1 }] }),
      (it) => items().insertGraph(it, { relate: true }),
    ],
    'upsertGraph()': [
      () => ({ id: 1, ...graph(), tags: [{ id: 1, data: data(), role: 't' }, { name: 'new' }] }),
      (it) => items().upsertGraph(it),
    ],
    'upsertGraph() with relate': [
      () => ({ id: 1, tags: [{ id: 2, role: 'u' }] }),
      (it) => items().upsertGraph(it, { relate: true, unrelate: true }),
    ],
    'upsertGraphAndFetch()': [
      () => ({ id: 1, ...graph() }),
      (it) => items().upsertGraphAndFetch(it),
    ],
    'patch()': [() => ({ data: data() }), (it) => items().patch(it).findById(1)],
    'patch() of JSON fields': [
      () => ({ 'data:deep': { c: [1] }, name: 'x' }),
      (it) => items().patch(it).findById(1),
    ],
    'patch() with a raw()': [
      () => ({ n: raw('?? + 1', ['n']), data: data() }),
      (it) => items().patch(it).findById(1),
    ],
    'patch() of a relation': [() => ({ data: data() }), (it) => related('children').patch(it)],
    'patch() of a many-to-many relation': [
      () => ({ data: data(), role: 'v' }),
      (it) => related('tags').patch(it),
    ],
    'update()': [() => ({ data: data() }), (it) => items().update(it).findById(1)],
    'patchAndFetchById()': [() => ({ data: data() }), (it) => items().patchAndFetchById(1, it)],
    '$query().patchAndFetch()': [
      () => ({ data: data() }),
      (it) => Item.fromJson({ id: 1 }).$query(knex).patchAndFetch(it),
    ],
    'patchMany()': [
      () => [
        { id: 1, data: data() },
        { id: 2, 'data:deep': { c: 1 } },
      ],
      (it) => items().patchMany(it),
    ],
    'relate()': [() => ({ id: 2, role: 'w' }), (it) => related('tags').relate(it)],
    'relate() of several': [() => [{ id: 2, role: 'w' }, 3], (it) => related('tags').relate(it)],
    'findOne()': [() => ({ id: 1, name: 'row 1' }), (it) => items().findOne(it)],
    'whereIn()': [() => [1, 2], (it) => items().whereIn('id', it)],
    'whereInComposite()': [
      () => [
        [1, 1],
        [2, 2],
      ],
      (it) => items().whereInComposite(['id', 'n'], it),
    ],
  };

  function freeze(value) {
    if (value !== null && typeof value === 'object') {
      // knex writes its client into a raw().
      if (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype) {
        Object.values(value).forEach(freeze);
        Object.freeze(value);
      }
    }

    return value;
  }

  describe('the input of a write', () => {
    const drop = async () => {
      for (const table of [ITEM_TAGS, TAGS, ITEMS]) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async () => {
      await drop();

      for (const name of [ITEMS, TAGS]) {
        await knex.schema.createTable(name, (table) => {
          table.increments('id');
          table.integer('n');
          table.string('name', 40);
          table.integer('parentId');
          table.jsonb('data');
        });
      }

      await knex.schema.createTable(ITEM_TAGS, (table) => {
        table.integer('itemId');
        table.integer('tagId');
        table.string('role', 10);
      });
    });

    after(drop);

    beforeEach(async () => {
      for (const table of [ITEM_TAGS, TAGS, ITEMS]) {
        await knex(table).truncate();
      }

      for (const n of [1, 2, 3]) {
        const row = { n, name: `row ${n}`, data: JSON.stringify({ a: n }) };
        await knex(ITEMS).insert({ ...row, parentId: n === 1 ? null : 1 });
        await knex(TAGS).insert(row);
      }

      await knex(ITEM_TAGS).insert({ itemId: 1, tagId: 1, role: 'a' });
    });

    for (const [name, [createInput, write]] of Object.entries(WRITES)) {
      it(`should stay as it was: ${name}`, async () => {
        const input = freeze(createInput());
        const text = JSON.stringify(input);

        await write(input);
        // With what the first write left in the tables, except for a unique id.
        await write(input);

        expect(JSON.stringify(input)).to.equal(text);
      });
    }

    it('should not share its objects with the model of an insert', async () => {
      const input = { data: { deep: { b: 1 } } };
      const item = await items().insert(input);

      item.name = 'changed';
      expect(input).to.eql({ data: { deep: { b: 1 } } });
    });
  });
};
