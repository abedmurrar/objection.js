const expect = require('expect.js');
const { Model } = require('../../../');

// The value of an id can be an object: a `Buffer` of a `BINARY(16)` column, or a
// `Date`. `for()` and `relate()` took it for an object with the id in its
// properties, like `{ id: 1 }`, and threw an error.
module.exports = (session) => {
  const { knex } = session;
  const id = (number) => Buffer.from(String(number).padStart(32, '0'), 'hex');

  class Item extends Model {
    static tableName = 'binaryIdItems';

    static relationMappings = () => ({
      group: {
        relation: Model.BelongsToOneRelation,
        modelClass: Group,
        join: {
          from: ['binaryIdItems.groupId', 'binaryIdItems.number'],
          to: ['binaryIdGroups.id', 'binaryIdGroups.number'],
        },
      },
    });
  }

  class Tag extends Model {
    static tableName = 'binaryIdTags';
  }

  // Its id is a `Buffer` and a number.
  class Group extends Model {
    static tableName = 'binaryIdGroups';
    static idColumn = ['id', 'number'];

    static relationMappings = () => ({
      items: {
        relation: Model.HasManyRelation,
        modelClass: Item,
        join: {
          from: ['binaryIdGroups.id', 'binaryIdGroups.number'],
          to: ['binaryIdItems.groupId', 'binaryIdItems.number'],
        },
      },
    });
  }

  class Owner extends Model {
    static tableName = 'binaryIdOwners';

    static relationMappings = () => ({
      items: {
        relation: Model.HasManyRelation,
        modelClass: Item,
        join: { from: 'binaryIdOwners.id', to: 'binaryIdItems.ownerId' },
      },
      tags: {
        relation: Model.ManyToManyRelation,
        modelClass: Tag,
        join: {
          from: 'binaryIdOwners.id',
          through: { from: 'binaryIdJoins.ownerId', to: 'binaryIdJoins.tagId' },
          to: 'binaryIdTags.id',
        },
      },
    });
  }

  // Its id is a date.
  class Day extends Model {
    static tableName = 'binaryIdDays';
    static idColumn = 'day';

    static relationMappings = () => ({
      items: {
        relation: Model.HasManyRelation,
        modelClass: Item,
        join: { from: 'binaryIdDays.day', to: 'binaryIdItems.day' },
      },
    });
  }

  const tables = [
    'binaryIdJoins',
    'binaryIdItems',
    'binaryIdTags',
    'binaryIdOwners',
    'binaryIdGroups',
    'binaryIdDays',
  ];

  async function dropTables() {
    for (const table of tables) {
      await knex.schema.dropTableIfExists(table);
    }
  }

  describe('ids whose values are objects', () => {
    const day = new Date(2026, 0, 2);

    before(async () => {
      await dropTables();
      await knex.schema
        .createTable('binaryIdOwners', (table) => {
          table.binary('id', 16).primary();
        })
        .createTable('binaryIdDays', (table) => {
          table.date('day').primary();
        })
        .createTable('binaryIdGroups', (table) => {
          table.binary('id', 16);
          table.integer('number');
          table.primary(['id', 'number']);
        })
        .createTable('binaryIdTags', (table) => {
          table.binary('id', 16).primary();
        })
        .createTable('binaryIdItems', (table) => {
          table.binary('id', 16).primary();
          table.binary('ownerId', 16);
          table.binary('groupId', 16);
          table.integer('number');
          table.date('day');
          table.string('name');
        })
        .createTable('binaryIdJoins', (table) => {
          table.binary('ownerId', 16);
          table.binary('tagId', 16);
        });
    });

    after(dropTables);

    beforeEach(async () => {
      for (const table of tables) {
        await knex(table).delete();
      }

      await knex('binaryIdOwners').insert([{ id: id(1) }, { id: id(2) }]);
      await knex('binaryIdDays').insert({ day });
      await knex('binaryIdGroups').insert([
        { id: id(1), number: 1 },
        { id: id(1), number: 2 },
      ]);
      await knex('binaryIdTags').insert([{ id: id(1) }, { id: id(2) }]);
      await knex('binaryIdItems').insert([
        { id: id(1), ownerId: id(1), groupId: id(1), number: 1, day, name: 'a' },
        { id: id(2), ownerId: id(2), groupId: id(1), number: 2, name: 'b' },
        { id: id(3), name: 'c' },
      ]);
    });

    const namesOf = (query) => query.orderBy('name').then((rows) => rows.map(({ name }) => name));

    it('upsertGraph() should name one that it did not find', async () => {
      const messageOf = async (query) => {
        try {
          await query;
        } catch (err) {
          return err.message;
        }
      };

      expect(await messageOf(Owner.query(knex).upsertGraph({ id: id(99) }))).to.contain(
        'root model (id=0x00000000000000000000000000000099) does not exist',
      );
      expect(await messageOf(Group.query(knex).upsertGraph({ id: id(99), number: 2 }))).to.contain(
        'root model (id=0x00000000000000000000000000000099,2) does not exist',
      );
      expect(
        await messageOf(Owner.query(knex).upsertGraph({ id: id(1), items: [{ id: 99 }] })),
      ).to.contain('model (id=99) is not a child of model (id=0x00000000000000000000000000000001)');
    });

    it('for() should take one, and a list of them', async () => {
      expect(await namesOf(Owner.relatedQuery('items', knex).for(id(1)))).to.eql(['a']);
      expect(await namesOf(Owner.relatedQuery('items', knex).for([id(1), id(2)]))).to.eql([
        'a',
        'b',
      ]);
      expect(await namesOf(Owner.relatedQuery('items', knex).for({ id: id(1) }))).to.eql(['a']);
    });

    it('for() should take composite ids that start with one', async () => {
      expect(await namesOf(Group.relatedQuery('items', knex).for([id(1), 1]))).to.eql(['a']);
      expect(
        await namesOf(
          Group.relatedQuery('items', knex).for([
            [id(1), 1],
            [id(1), 2],
          ]),
        ),
      ).to.eql(['a', 'b']);
      expect(
        await namesOf(Group.relatedQuery('items', knex).for([{ id: id(1), number: 2 }])),
      ).to.eql(['b']);
    });

    it('for() and relate() should take a date', async () => {
      expect(await namesOf(Day.relatedQuery('items', knex).for(day))).to.eql(['a']);
      expect(await namesOf(Day.relatedQuery('items', knex).for([day]))).to.eql(['a']);

      await Day.relatedQuery('items', knex).for(day).relate(id(3));
      expect(await namesOf(Day.relatedQuery('items', knex).for(day))).to.eql(['a', 'c']);
    });

    it('relate() of a has-many relation should take one, and a list of them', async () => {
      await Owner.relatedQuery('items', knex).for(id(1)).relate(id(3));
      expect(await namesOf(Owner.relatedQuery('items', knex).for(id(1)))).to.eql(['a', 'c']);

      await Owner.relatedQuery('items', knex)
        .for(id(1))
        .relate([id(2), id(3)]);
      expect(await namesOf(Owner.relatedQuery('items', knex).for(id(1)))).to.eql(['a', 'b', 'c']);
    });

    it('relate() of a many-to-many relation should take one, and #dbRef too', async () => {
      const tagsOf = async (owner) => {
        const tags = await Owner.relatedQuery('tags', knex).for(owner).orderBy('binaryIdTags.id');
        return tags.map((tag) => tag.id.toString('hex'));
      };

      await Owner.relatedQuery('tags', knex).for(id(1)).relate(id(1));
      expect(await tagsOf(id(1))).to.eql([id(1).toString('hex')]);

      await Owner.query(knex).insertGraph(
        { id: id(3), tags: [{ '#dbRef': id(1) }, { '#dbRef': id(2) }] },
        { allowRefs: true },
      );
      expect(await tagsOf(id(3))).to.eql([id(1).toString('hex'), id(2).toString('hex')]);
    });

    it('relate() of a belongs-to-one relation should take a composite id with one', async () => {
      const item = await Item.query(knex).findById(id(3));
      await item.$relatedQuery('group', knex).relate([id(1), 2]);

      const { group } = await Item.query(knex).findById(id(3)).withGraphFetched('group');
      expect(group.id.equals(id(1))).to.equal(true);
      expect(group.number).to.equal(2);
    });
  });
};
