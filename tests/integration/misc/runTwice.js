const expect = require('expect.js');
const { Model, raw, ref } = require('../../../');

const ITEMS = 'rt_items';
const TAGS = 'rt_tags';
const ITEM_TAGS = 'rt_item_tags';

// A query that runs again, or whose clone runs, must do what the same calls do a
// second time. The runs share the models of the write, which the first run gives
// ids and which the hooks of the models change.
module.exports = (session) => {
  const { knex } = session;

  class Base extends Model {
    static jsonAttributes = ['data'];

    // Twice on one model gives another value.
    $beforeInsert() {
      if (typeof this.n === 'number') {
        this.n = this.n * 2 + 1;
      }
    }

    $beforeUpdate() {
      this.$beforeInsert();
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
  const first = () => Item.fromJson({ id: 1 });

  const WRITES = {
    'insert()': () => items().insert({ n: 5, name: 'new' }),
    'insert() of several': () => items().insert([{ n: 5 }, { n: 6, name: 'new' }]),
    'insert() with returning()': () => items().insert({ n: 5 }).returning('id'),
    'insertGraph()': () => items().insertGraph({ n: 5, children: [{ n: 6 }], tags: [{ n: 7 }] }),
    'insertGraph() with #ref': () =>
      items().insertGraph(
        [
          { '#id': 'a', n: 5 },
          { n: 6, children: [{ name: '#ref{a.n}' }] },
        ],
        { allowRefs: true },
      ),
    'upsertGraph()': () =>
      items().upsertGraph({ id: 1, n: 5, children: [{ n: 6 }], tags: [{ id: 1, n: 7 }] }),
    'upsertGraph() with relate': () =>
      items().upsertGraph({ id: 1, tags: [{ id: 2 }] }, { relate: true, unrelate: true }),
    'patch()': () => items().patch({ n: 5 }).where('id', '<', 3),
    'patch() of a JSON field': () => items().patch({ 'data:a': 5 }).findById(1),
    'patch() of a JSON field and a column': () =>
      items().patch({ 'data:a': 5, name: 'new' }).findById(1),
    'patch() with a ref()': () =>
      items()
        .patch({ n: ref('n').plus(1), name: 'new' })
        .findById(1),
    'patch() with a raw()': () =>
      items()
        .patch({ n: raw('?? + 1', ['n']) })
        .findById(1),
    'update()': () => items().update({ n: 5, name: 'new' }).findById(1),
    'patchAndFetchById()': () => items().patchAndFetchById(1, { n: 5 }),
    'patchAndFetchById() of a JSON field': () => items().patchAndFetchById(1, { 'data:a': 5 }),
    'insertAndFetch()': () => items().insertAndFetch({ n: 5 }),
    'insertGraphAndFetch()': () => items().insertGraphAndFetch({ n: 5, children: [{ n: 6 }] }),
    'upsertGraphAndFetch()': () =>
      items().upsertGraphAndFetch({ id: 1, n: 5, children: [{ n: 6 }] }),
    'patchMany()': () =>
      items().patchMany([
        { id: 1, n: 5 },
        { id: 2, name: 'new' },
      ]),
    'patchMany() of a JSON field': () => items().patchMany([{ id: 1, 'data:a': 5 }]),
    'delete()': () => items().delete().where('id', 2),
    '$query().patch()': () => first().$query(knex).patch({ n: 5 }),
    '$query().patch() of a JSON field': () => first().$query(knex).patch({ 'data:a': 5 }),
    'insert() of a relation': () => first().$relatedQuery('children', knex).insert({ n: 5 }),
    'insert() of a many-to-many relation': () =>
      first().$relatedQuery('tags', knex).insert({ n: 5, role: 'x' }),
    'patch() of a relation': () => first().$relatedQuery('children', knex).patch({ n: 5 }),
    'patch() of a many-to-many relation': () =>
      first().$relatedQuery('tags', knex).patch({ n: 5, role: 'y' }),
    'patch() of a JSON field of a relation': () =>
      first().$relatedQuery('tags', knex).patch({ 'data:a': 5 }),
    'unrelate()': () => first().$relatedQuery('tags', knex).unrelate().where(`${TAGS}.id`, 1),
    'onConflict().merge() of a JSON field': () =>
      items().insert({ id: 1, n: 5 }).onConflict('id').merge({ 'data:a': 5 }),
    'onConflict().merge()': () => items().insert({ id: 1, n: 5 }).onConflict('id').merge(['n']),
  };

  // The second run of a query, given the first one.
  const SECOND_RUNS = {
    'the query again': (query) => () => query,
    'a clone from before the first run': (query) => {
      const clone = query.clone();
      return () => clone;
    },
    'a clone from after the first run': (query) => () => query.clone(),
  };

  describe('a query that runs twice', () => {
    before(async () => {
      for (const table of [ITEM_TAGS, TAGS, ITEMS]) {
        await knex.schema.dropTableIfExists(table);
      }

      for (const name of [ITEMS, TAGS]) {
        await knex.schema.createTable(name, (table) => {
          table.increments('id');
          table.integer('n');
          table.string('name', 20);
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

    after(async () => {
      for (const table of [ITEM_TAGS, TAGS, ITEMS]) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    // Also starts the ids again.
    async function reset() {
      for (const table of [ITEM_TAGS, TAGS, ITEMS]) {
        await knex(table).truncate();
      }

      for (const n of [1, 2, 3]) {
        const row = { n, name: `row ${n}`, data: JSON.stringify({ a: n, b: n }) };
        await knex(ITEMS).insert({ ...row, parentId: n === 1 ? null : 1 });
        await knex(TAGS).insert(row);
      }

      await knex(ITEM_TAGS).insert({ itemId: 1, tagId: 1, role: 'a' });
    }

    const rows = async () => ({
      items: await Item.query(knex).orderBy('id'),
      tags: await Tag.query(knex).orderBy('id'),
      itemTags: await knex(ITEM_TAGS).orderBy(['itemId', 'tagId', 'role']),
    });

    const plain = (value) => JSON.parse(JSON.stringify(value));

    // Between the runs, the JSON of each row changes, so a second run that writes
    // nothing shows.
    async function runTwice(runFirst, runSecond) {
      await reset();
      const results = [plain((await runFirst()) ?? null)];

      for (const table of [ITEMS, TAGS]) {
        await knex(table).update({ data: JSON.stringify({ a: 0, b: 0 }) });
      }

      const outcome = await runSecond().then(
        (result) => plain(result ?? null),
        (err) => `throws ${err.message}`,
      );

      results.push(outcome);
      return { results, rows: plain(await rows()) };
    }

    for (const [write, build] of Object.entries(WRITES)) {
      for (const [name, secondRunOf] of Object.entries(SECOND_RUNS)) {
        it(`should do the same as a new one: ${write}, ${name}`, async () => {
          const wanted = await runTwice(build, build);
          const query = build();
          const second = secondRunOf(query);

          expect(
            await runTwice(
              () => query,
              async () => second(),
            ),
          ).to.eql(wanted);
        });
      }
    }

    it('should not change what the first run returned', async () => {
      await reset();
      const query = items().insert({ n: 5 });
      const inserted = await query;
      const before = plain(inserted);

      await query;
      expect(plain(inserted)).to.eql(before);
    });

    it('should run the hooks of the models once in each try', async () => {
      await reset();
      const query = items().insert({ id: 1, n: 5 });

      await query.then(
        () => expect().fail('should fail on the id'),
        () => undefined,
      );
      await knex(ITEMS).delete().where('id', 1);
      await query;

      expect((await items().findById(1)).n).to.equal(11);
    });
  });
};
