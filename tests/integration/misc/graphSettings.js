const expect = require('expect.js');
const { Model } = require('../../../');

const ITEMS = 'gs_items';
const TAGS = 'gs_tags';
const ITEM_TAGS = 'gs_item_tags';
const OTHER_ITEM_TAGS = 'gs_other_item_tags';

// The `modify` of a relation, and of the join table of one, can change the settings
// of its query, like the context. The other queries of a graph write keep theirs.
module.exports = (session) => {
  const { knex } = session;

  describe('settings of the relations of a graph write', () => {
    let seen;

    class Tag extends Model {
      static tableName = TAGS;
    }

    const joinRows = (tableName) =>
      class extends Model {
        static tableName = tableName;
        static idColumn = ['itemId', 'tagId'];

        static beforeDelete({ context }) {
          seen.push([tableName, context.changed ?? null]);
        }
      };

    const tags = (joinTable, modify, joinModelClass) => ({
      relation: Model.ManyToManyRelation,
      modelClass: Tag,
      join: {
        from: `${ITEMS}.id`,
        through: {
          modelClass: joinModelClass,
          from: `${joinTable}.itemId`,
          to: `${joinTable}.tagId`,
          modify,
        },
        to: `${TAGS}.id`,
      },
    });

    const change = (query) => query.context({ changed: true });

    class Item extends Model {
      static tableName = ITEMS;
      static relationMappings = {
        tags: tags(ITEM_TAGS, change, joinRows(ITEM_TAGS)),
        otherTags: tags(OTHER_ITEM_TAGS, () => {}, joinRows(OTHER_ITEM_TAGS)),
      };
    }

    // Without hooks for the join rows, MySQL and MariaDB unrelate the rows of all
    // the parents in one query.
    class PlainItem extends Model {
      static tableName = ITEMS;
      static relationMappings = {
        tags: tags(ITEM_TAGS, change),
        otherTags: tags(OTHER_ITEM_TAGS, () => {}),
      };
    }

    const drop = async () => {
      for (const table of [ITEM_TAGS, OTHER_ITEM_TAGS, TAGS, ITEMS]) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async () => {
      await drop();

      for (const name of [ITEMS, TAGS]) {
        await knex.schema.createTable(name, (table) => {
          table.increments('id');
        });
      }

      for (const name of [ITEM_TAGS, OTHER_ITEM_TAGS]) {
        await knex.schema.createTable(name, (table) => {
          table.integer('itemId');
          table.integer('tagId');
          table.primary(['itemId', 'tagId']);
        });
      }

      await knex(ITEMS).insert([{ id: 1 }, { id: 2 }]);
      await knex(TAGS).insert([{ id: 1 }, { id: 2 }]);
    });

    after(drop);

    beforeEach(async () => {
      for (const table of [ITEM_TAGS, OTHER_ITEM_TAGS]) {
        await knex(table).delete();
        await knex(table).insert([
          { itemId: 1, tagId: 1 },
          { itemId: 1, tagId: 2 },
          { itemId: 2, tagId: 1 },
          { itemId: 2, tagId: 2 },
        ]);
      }

      seen = [];
    });

    it('should stay in the relation in upsertGraph()', async () => {
      let context;

      await Item.query(knex)
        .upsertGraph(
          { id: 1, tags: [{ id: 1 }], otherTags: [{ id: 1 }] },
          { relate: true, unrelate: true },
        )
        .runAfter((result, builder) => {
          context = { ...builder.context() };
          return result;
        });

      expect(context).to.eql({});
      expect(seen.sort()).to.eql([
        [ITEM_TAGS, true],
        [OTHER_ITEM_TAGS, null],
      ]);
      expect(await knex(ITEM_TAGS)).to.have.length(3);
      expect(await knex(OTHER_ITEM_TAGS)).to.have.length(3);
    });

    it('should stay in the relation in upsertGraph() of several rows', async () => {
      let context;

      await PlainItem.query(knex)
        .upsertGraph(
          [1, 2].map((id) => ({ id, tags: [{ id: 1 }], otherTags: [{ id: 1 }] })),
          { relate: true, unrelate: true },
        )
        .runAfter((result, builder) => {
          context = { ...builder.context() };
          return result;
        });

      expect(context).to.eql({});
      expect(await knex(ITEM_TAGS)).to.have.length(2);
      expect(await knex(OTHER_ITEM_TAGS)).to.have.length(2);
    });
  });
};
