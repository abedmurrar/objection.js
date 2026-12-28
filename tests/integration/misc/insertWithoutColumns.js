const expect = require('expect.js');
const { Model } = require('../../../');

const ITEMS = 'iwc_items';
const LINKS = 'iwc_links';

// knex has no SQL for an insert of several rows without any column.
module.exports = (session) => {
  const { knex } = session;

  describe('insert of rows without columns', () => {
    class BaseItem extends Model {
      static tableName = ITEMS;
      static relationMappings = () => ({
        items: {
          relation: Model.ManyToManyRelation,
          modelClass: BaseItem,
          join: {
            from: `${ITEMS}.id`,
            through: { from: `${LINKS}.fromId`, to: `${LINKS}.toId`, extra: ['note'] },
            to: `${ITEMS}.id`,
          },
        },
      });
    }

    const Item = BaseItem.bindKnex(knex);

    const drop = async () => {
      await knex.schema.dropTableIfExists(LINKS);
      await knex.schema.dropTableIfExists(ITEMS);
    };

    before(async () => {
      await drop();
      await knex.schema.createTable(ITEMS, (table) => {
        table.increments('id');
        table.string('name').defaultTo('none');
      });
      await knex.schema.createTable(LINKS, (table) => {
        table.integer('fromId');
        table.integer('toId');
        table.string('note');
      });
    });

    after(drop);

    beforeEach(async () => {
      await knex(LINKS).delete();
      await knex(ITEMS).delete();
    });

    const namesById = async () =>
      new Map((await knex(ITEMS).orderBy('id')).map((row) => [row.id, row.name]));

    // Each model has the id of a row of its own.
    async function expectRows(models, names) {
      const rows = await namesById();

      expect(rows.size).to.equal(names.length);
      expect(models.map((model) => rows.get(model.id))).to.eql(names);
      expect(new Set(models.map((model) => model.id)).size).to.equal(names.length);
    }

    it('should insert one row', async () => {
      await expectRows([await Item.query().insert({})], ['none']);
    });

    it('should insert several rows', async () => {
      await expectRows(await Item.query().insert([{}, {}, {}]), ['none', 'none', 'none']);
    });

    it('should insert them with others', async () => {
      const models = await Item.query().insert([{}, { name: 'a' }, {}, { name: 'b' }]);
      await expectRows(models, ['none', 'a', 'none', 'b']);
    });

    it('should fetch them', async () => {
      const models = await Item.query().insertAndFetch([{}, {}]);

      expect(models.map((model) => model.name)).to.eql(['none', 'none']);
      await expectRows(models, ['none', 'none']);
    });

    it('should insert them in a graph', async () => {
      const [first, second] = await Item.query().insertGraph([
        { items: [{ note: 'x' }, { note: 'y' }] },
        {},
      ]);

      await expectRows([first, second, ...first.items], ['none', 'none', 'none', 'none']);

      const { items } = await Item.query().findById(first.id).withGraphFetched('items');
      expect(items.map((item) => item.note).sort()).to.eql(['x', 'y']);
    });
  });
};
