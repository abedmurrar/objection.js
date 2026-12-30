const expect = require('expect.js');
const { Model } = require('../../../');

// The owner of `relatedQuery().for(query)` may not be there. A `relate()` wrote the
// result of the query, null, as the owner of the related rows then: it took them
// from the owner that they had, and returned their number.
module.exports = (session) => {
  const { knex } = session;

  class Item extends Model {
    static tableName = 'missingOwnerItems';

    static relationMappings = () => ({
      // MySQL picks the rows of an update that reads its own table first.
      children: {
        relation: Model.HasManyRelation,
        modelClass: Item,
        join: { from: 'missingOwnerItems.id', to: 'missingOwnerItems.parentId' },
      },
    });
  }

  class Tag extends Model {
    static tableName = 'missingOwnerTags';
  }

  class Owner extends Model {
    static tableName = 'missingOwners';

    static relationMappings = () => ({
      items: {
        relation: Model.HasManyRelation,
        modelClass: Item,
        join: { from: 'missingOwners.id', to: 'missingOwnerItems.ownerId' },
      },
      // Its filter has an `or`.
      someItems: {
        relation: Model.HasManyRelation,
        modelClass: Item,
        modify: (query) =>
          query.where('missingOwnerItems.id', 1).orWhere('missingOwnerItems.id', 2),
        join: { from: 'missingOwners.id', to: 'missingOwnerItems.ownerId' },
      },
      itemsByCode: {
        relation: Model.HasManyRelation,
        modelClass: Item,
        join: { from: 'missingOwners.code', to: 'missingOwnerItems.ownerCode' },
      },
      itemsByBoth: {
        relation: Model.HasManyRelation,
        modelClass: Item,
        join: {
          from: ['missingOwners.id', 'missingOwners.code'],
          to: ['missingOwnerItems.ownerId', 'missingOwnerItems.ownerCode'],
        },
      },
      tags: {
        relation: Model.ManyToManyRelation,
        modelClass: Tag,
        join: {
          from: 'missingOwners.id',
          through: { from: 'missingOwnerJoins.ownerId', to: 'missingOwnerJoins.tagId' },
          to: 'missingOwnerTags.id',
        },
      },
    });
  }

  const DATA = {
    missingOwners: [
      { id: 1, code: 11 },
      { id: 2, code: 12 },
      { id: 3, code: null },
    ],
    missingOwnerItems: [
      { id: 1, ownerId: 1, ownerCode: 11, parentId: 2, name: 'first' },
      { id: 2, ownerId: 2, ownerCode: 12, parentId: null, name: 'second' },
    ],
    missingOwnerTags: [{ id: 1, name: 'first' }],
    missingOwnerJoins: [{ ownerId: 1, tagId: 1 }],
  };
  const tables = Object.keys(DATA);

  async function dropTables() {
    for (const table of tables) {
      await knex.schema.dropTableIfExists(table);
    }
  }

  const sorted = (rows) => rows.map((row) => JSON.stringify(Object.entries(row).sort())).sort();

  async function expectNoChange() {
    for (const table of tables) {
      expect(sorted(await knex(table))).to.eql(sorted(DATA[table]));
    }
  }

  describe('relatedQuery() for an owner that is not there', () => {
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

    beforeEach(async () => {
      for (const table of tables) {
        await knex(table).delete();
        await knex(table).insert(DATA[table]);
      }
    });

    const ownersWithout = {
      items: [Owner.query().where('id', 999), Owner.query().where('id', 999).limit(1)],
      someItems: [Owner.query().where('id', 999)],
      // The owner 3 has no code.
      itemsByCode: [999, 3, { id: 3 }, Owner.query().where('id', 999), Owner.query().findById(3)],
      itemsByBoth: [Owner.query().where('id', 999), Owner.query().findById(3)],
      children: [Item.query().where('id', 999)],
    };

    for (const [relation, owners] of Object.entries(ownersWithout)) {
      it(`${relation}: relate() should leave the rows with their owner`, async () => {
        const Class = relation === 'children' ? Item : Owner;

        for (const owner of owners) {
          expect(await Class.relatedQuery(relation, knex).for(owner).relate(1)).to.equal(0);
          expect(await Class.relatedQuery(relation, knex).for(owner).relate([1, 2])).to.equal(0);
          await expectNoChange();
        }
      });
    }

    for (const relation of ['items', 'tags']) {
      it(`${relation}: the other methods should do nothing`, async () => {
        const related = () => Owner.relatedQuery(relation, knex).for(Owner.query().findById(999));

        expect(await related()).to.eql([]);
        expect(await related().patch({ name: 'new' })).to.equal(0);
        expect(await related().unrelate()).to.equal(0);
        expect(await related().delete()).to.equal(0);
        await expectNoChange();
      });
    }

    it('relate() should still relate the rows to the owner that a query finds', async () => {
      const owner = Owner.query().where('id', '>', 1).orderBy('id').limit(1);
      const item = () => Item.query(knex).findById(1);

      expect(await Owner.relatedQuery('items', knex).for(owner).relate([1, 2])).to.equal(2);
      expect((await item()).ownerId).to.equal(2);

      expect(await Owner.relatedQuery('someItems', knex).for(owner).relate(1)).to.equal(1);
      expect(await Owner.relatedQuery('itemsByCode', knex).for(2).relate(1)).to.equal(1);
      expect((await item()).ownerCode).to.equal(12);

      const first = Owner.query().where('code', 11);
      expect(await Owner.relatedQuery('itemsByBoth', knex).for(first).relate(1)).to.equal(1);
      expect(await item()).to.eql(DATA.missingOwnerItems[0]);

      const parent = Item.query().where('name', 'first');
      expect(await Item.relatedQuery('children', knex).for(parent).relate(1)).to.equal(1);
      expect((await item()).parentId).to.equal(1);
    });
  });
};
