const expect = require('expect.js');
const { Model } = require('../../../');

// Eager loading matches the related rows to their owners by the values of the
// join columns as strings, so an owner id `1` and a foreign key `'1'` match, as
// when the foreign key column has another type than the id. The keys are
// numbers when they can be, which must not change which rows match.
module.exports = (session) => {
  describe('eager loading with join columns of different types', () => {
    let knex = null;

    class Owner extends Model {
      static get tableName() {
        return 'keyTypeOwner';
      }

      static get relationMappings() {
        return {
          items: {
            relation: Model.HasManyRelation,
            modelClass: Item,
            join: { from: 'keyTypeOwner.id', to: 'keyTypeItem.ownerCode' },
          },

          tags: {
            relation: Model.ManyToManyRelation,
            modelClass: Tag,
            join: {
              from: 'keyTypeOwner.id',
              through: { from: 'keyTypeOwnerTag.ownerCode', to: 'keyTypeOwnerTag.tagId' },
              to: 'keyTypeTag.id',
            },
          },
        };
      }
    }

    class Item extends Model {
      static get tableName() {
        return 'keyTypeItem';
      }

      static get relationMappings() {
        return {
          owner: {
            relation: Model.BelongsToOneRelation,
            modelClass: Owner,
            join: { from: 'keyTypeItem.ownerCode', to: 'keyTypeOwner.id' },
          },
        };
      }
    }

    class Tag extends Model {
      static get tableName() {
        return 'keyTypeTag';
      }
    }

    before(async function () {
      knex = session.knex;

      if (session.isBetterSqlite()) {
        // It binds the id 1 as 1.0, which isn't equal to the text '1'. See
        // doc/recipes/database-settings.md.
        this.skip();
      }

      for (const table of ['keyTypeOwnerTag', 'keyTypeTag', 'keyTypeItem', 'keyTypeOwner']) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('keyTypeOwner', (table) => {
        table.integer('id').primary();
      });

      await knex.schema.createTable('keyTypeItem', (table) => {
        table.integer('id').primary();
        table.string('ownerCode');
      });

      await knex.schema.createTable('keyTypeTag', (table) => {
        table.integer('id').primary();
      });

      await knex.schema.createTable('keyTypeOwnerTag', (table) => {
        table.string('ownerCode');
        table.integer('tagId');
      });
    });

    after(async () => {
      for (const table of ['keyTypeOwnerTag', 'keyTypeTag', 'keyTypeItem', 'keyTypeOwner']) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    beforeEach(async () => {
      for (const table of ['keyTypeOwnerTag', 'keyTypeTag', 'keyTypeItem', 'keyTypeOwner']) {
        await knex(table).delete();
      }

      await knex('keyTypeOwner').insert([{ id: 1 }, { id: 7 }, { id: 10 }]);

      // '007' and '+1' are other strings than '7' and '1', so they belong to
      // no owner, and ' 10' isn't '10'.
      await knex('keyTypeItem').insert([
        { id: 1, ownerCode: '1' },
        { id: 2, ownerCode: '1' },
        { id: 3, ownerCode: '007' },
        { id: 4, ownerCode: '+1' },
        { id: 5, ownerCode: '7' },
        { id: 6, ownerCode: ' 10' },
      ]);

      await knex('keyTypeTag').insert([{ id: 1 }, { id: 2 }, { id: 3 }]);

      await knex('keyTypeOwnerTag').insert([
        { ownerCode: '1', tagId: 1 },
        { ownerCode: '1', tagId: 2 },
        { ownerCode: '07', tagId: 3 },
        { ownerCode: '7', tagId: 2 },
      ]);
    });

    const ids = (models) => models.map((model) => model.id).sort((a, b) => a - b);

    it('should match a number id to the same string, and to no other string', async () => {
      const owners = await Owner.query(knex).withGraphFetched('items').orderBy('id');

      expect(owners.map((owner) => [owner.id, ids(owner.items)])).to.eql([
        [1, [1, 2]],
        [7, [5]],
        [10, []],
      ]);
    });

    it('should match a string foreign key to the same number id', async () => {
      const items = await Item.query(knex).withGraphFetched('owner').orderBy('id');

      expect(items.map((item) => [item.id, item.owner && item.owner.id])).to.eql([
        [1, 1],
        [2, 1],
        [3, null],
        [4, null],
        [5, 7],
        [6, null],
      ]);
    });

    it('should match the join rows of a many-to-many relation the same way', async () => {
      const owners = await Owner.query(knex).withGraphFetched('tags').orderBy('id');

      expect(owners.map((owner) => [owner.id, ids(owner.tags)])).to.eql([
        [1, [1, 2]],
        [7, [2]],
        [10, []],
      ]);
    });

    it('should match the related rows of owners loaded with fetchGraph()', async () => {
      const owners = [Owner.fromJson({ id: 7 }), Owner.fromJson({ id: 1 })];

      await Owner.fetchGraph(owners, '[items, tags]', { transaction: knex });

      expect(owners.map((owner) => [owner.id, ids(owner.items), ids(owner.tags)])).to.eql([
        [7, [5], [2]],
        [1, [1, 2], [1, 2]],
      ]);
    });
  });
};
