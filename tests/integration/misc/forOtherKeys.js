const expect = require('expect.js');
const { Model } = require('../../../');

// `for()` takes the ids of the owners, also when the relation starts from other
// columns. It read `{ id: 1, code: 2 }` by the columns of the relation, and took
// the code for the id: the rows of the owner 2 came back, or were deleted. With
// a composite id it threw an error.
module.exports = (session) => {
  const { knex } = session;

  class Item extends Model {
    static tableName = 'forKeysItems';

    static relationMappings = () => ({
      owner: {
        relation: Model.BelongsToOneRelation,
        modelClass: Single,
        join: { from: 'forKeysItems.ownerId', to: 'forKeysSingles.id' },
      },
    });
  }

  const items = (from, to) => ({
    relation: Model.HasManyRelation,
    modelClass: Item,
    join: { from, to },
  });

  class Single extends Model {
    static tableName = 'forKeysSingles';

    static relationMappings = () => ({
      byCode: items('forKeysSingles.code', 'forKeysItems.code'),
      byCodeAndNum: items(
        ['forKeysSingles.code', 'forKeysSingles.num'],
        ['forKeysItems.code', 'forKeysItems.num'],
      ),
      // Starts from the id and another column, like that of a tenant.
      byIdAndNum: items(
        ['forKeysSingles.id', 'forKeysSingles.num'],
        ['forKeysItems.ownerId', 'forKeysItems.num'],
      ),
    });
  }

  class Pair extends Model {
    static tableName = 'forKeysPairs';
    static idColumn = ['a', 'b'];

    static relationMappings = () => ({
      byCode: items('forKeysPairs.code', 'forKeysItems.code'),
      byA: items('forKeysPairs.a', 'forKeysItems.ownerId'),
      byBAndA: items(
        ['forKeysPairs.b', 'forKeysPairs.a'],
        ['forKeysItems.b', 'forKeysItems.ownerId'],
      ),
    });
  }

  const tables = ['forKeysItems', 'forKeysSingles', 'forKeysPairs'];

  async function dropTables() {
    for (const table of tables) {
      await knex.schema.dropTableIfExists(table);
    }
  }

  describe('for() with relations that start from other columns than the id', () => {
    before(async () => {
      await dropTables();
      await knex.schema
        .createTable('forKeysSingles', (table) => {
          table.integer('id').primary();
          table.integer('code');
          table.integer('num');
        })
        .createTable('forKeysPairs', (table) => {
          table.integer('a');
          table.integer('b');
          table.integer('code');
          table.primary(['a', 'b']);
        })
        .createTable('forKeysItems', (table) => {
          table.integer('id').primary();
          table.integer('ownerId');
          table.integer('b');
          table.integer('code');
          table.integer('num');
        });
    });

    after(dropTables);

    beforeEach(async () => {
      for (const table of tables) {
        await knex(table).delete();
      }

      // The codes are the ids the other way round.
      await knex('forKeysSingles').insert([
        { id: 1, code: 2, num: 20 },
        { id: 2, code: 1, num: 10 },
      ]);
      await knex('forKeysPairs').insert([
        { a: 1, b: 2, code: 2 },
        { a: 2, b: 1, code: 1 },
      ]);
      // The item 100 belongs to the first owners, and 200 to the second ones.
      await knex('forKeysItems').insert([
        { id: 100, ownerId: 1, b: 2, code: 2, num: 20 },
        { id: 200, ownerId: 2, b: 1, code: 1, num: 10 },
      ]);
    });

    const idsOf = async (query) => (await query.orderBy('forKeysItems.id')).map(({ id }) => id);

    for (const relation of ['byCode', 'byCodeAndNum']) {
      it(`should find the owners by an id: ${relation}`, async () => {
        const find = (owner) => idsOf(Single.relatedQuery(relation, knex).for(owner));

        expect(await find(1)).to.eql([100]);
        expect(await find([2])).to.eql([200]);
        expect(await find([1, 2])).to.eql([100, 200]);
        expect(await find({ id: 1 })).to.eql([100]);
        expect(await find([{ id: 1 }, { id: 2 }])).to.eql([100, 200]);
        expect(await find({ id: 1, code: 2, num: 20 })).to.eql([100]);
        expect(await find(await Single.query(knex).findById(1))).to.eql([100]);
      });
    }

    for (const relation of ['byCode', 'byA', 'byBAndA']) {
      it(`should find the owners by a composite id: ${relation}`, async () => {
        const find = (owner) => idsOf(Pair.relatedQuery(relation, knex).for(owner));

        expect(await find([1, 2])).to.eql([100]);
        expect(await find([[2, 1]])).to.eql([200]);
        expect(
          await find([
            [1, 2],
            [2, 1],
          ]),
        ).to.eql([100, 200]);
        expect(await find({ a: 1, b: 2 })).to.eql([100]);
        expect(await find([{ a: 2, b: 1 }])).to.eql([200]);
        expect(await find({ a: 1, b: 2, code: 2 })).to.eql([100]);
        expect(await find(await Pair.query(knex).findById([1, 2]))).to.eql([100]);
      });
    }

    it('should find the owners of a belongs-to-one relation by an id', async () => {
      // Its `ownerId` is the id of another item.
      await knex('forKeysItems').insert({ id: 1, ownerId: 2 });

      const find = async (owner) =>
        (await Item.relatedQuery('owner', knex).for(owner)).map(({ id }) => id);

      expect(await find(100)).to.eql([1]);
      expect(await find({ id: 100 })).to.eql([1]);
      expect(await find({ id: 100, ownerId: 1 })).to.eql([1]);
    });

    it('should only write the rows of the owner', async () => {
      const deleted = await Single.relatedQuery('byCode', knex).for({ id: 1, code: 2 }).delete();

      expect(deleted).to.equal(1);
      expect(await knex('forKeysItems').pluck('id')).to.eql([200]);

      await Pair.relatedQuery('byBAndA', knex).for({ a: 2, b: 1 }).patch({ num: 5 });
      expect(await knex('forKeysItems').where('num', 5).pluck('id')).to.eql([200]);
    });

    it('should not take the key of the relation for an id', async () => {
      let error;

      try {
        await Single.relatedQuery('byCode', knex).for({ code: 2 });
      } catch (err) {
        error = err;
      }

      expect(error?.message).to.contain('to have property forKeysSingles.id');
    });

    it('should insert for one owner only', async () => {
      const insert = (owner) =>
        Pair.relatedQuery('byCode', knex).for(owner).insert({ id: 300, num: 1 });

      await insert([1, 2]);
      expect((await knex('forKeysItems').where('id', 300))[0].code).to.equal(2);

      let error;

      try {
        await insert([
          [1, 2],
          [2, 1],
        ]);
      } catch (err) {
        error = err;
      }

      expect(error?.message).to.contain('for one parent at a time');
    });

    // `[1, 20]` was, and is, the whole key: as two ids, it would find the rows of
    // another owner.
    it('should take an array as the key of a relation that starts with the id', async () => {
      const find = (owner) => idsOf(Single.relatedQuery('byIdAndNum', knex).for(owner));

      expect(await find([1, 20])).to.eql([100]);
      expect(await find([1, 2])).to.eql([]);
      expect(await find([[2, 10]])).to.eql([200]);
      expect(await find({ id: 1, num: 20 })).to.eql([100]);
      expect(await find({ id: 1, num: 10 })).to.eql([]);
      expect(await find(1)).to.eql([100]);
    });
  });
};
