const expect = require('expect.js');
const { Model } = require('../../../');

// The conditions that a static hook adds to `asFindQuery()` only narrow the rows
// that the write changes, also after an `or` of the write.
module.exports = (session) => {
  describe('conditions that a static hook adds to asFindQuery()', () => {
    const knex = session.knex;
    const table = 'afq_conditions';
    let Item;
    let narrow;
    let found;

    before(async () => {
      await knex.schema.dropTableIfExists(table);
      await knex.schema.createTable(table, (table) => {
        table.integer('id').primary();
        table.integer('ownerId');
        table.integer('n');
        table.boolean('isLocked');
      });

      Item = class Item extends Model {
        static tableName = table;

        static relationMappings = () => ({
          children: {
            relation: Model.HasManyRelation,
            modelClass: Item,
            join: { from: `${table}.id`, to: `${table}.ownerId` },
          },
        });

        static async beforeDelete({ asFindQuery, cancelQuery }) {
          const rows = await narrow(asFindQuery());
          found = rows.map((row) => row.id).sort();
          cancelQuery(0);
        }
      };

      Item.knex(knex);
    });

    after(() => knex.schema.dropTableIfExists(table));

    beforeEach(async () => {
      await knex(table).delete();
      await knex(table).insert([
        { id: 1, ownerId: null, n: 1, isLocked: false },
        { id: 2, ownerId: 1, n: 1, isLocked: true },
        { id: 3, ownerId: 1, n: 2, isLocked: false },
        { id: 4, ownerId: 1, n: 3, isLocked: true },
      ]);
    });

    const writes = {
      'where().orWhere()': () => Item.query().delete().where('n', 1).orWhere('n', 2),
      'orWhere() alone': () => Item.query().delete().orWhere('n', 1).orWhere('n', 2),
      'whereRaw() with an or': () => Item.query().delete().whereRaw('n = 1 or n = 2'),
      'a relation': () =>
        Item.relatedQuery('children').for(1).delete().where('n', 1).orWhere('n', 2),
      'an onBuild() hook': () =>
        Item.query()
          .delete()
          .onBuild((builder) => builder.where('n', 1).orWhere('n', 2)),
    };

    for (const [name, write] of Object.entries(writes)) {
      it(`${name}: where() finds fewer of the rows`, async () => {
        narrow = (query) => query.where('isLocked', true);
        await write();
        expect(found).to.eql([2]);
      });

      it(`${name}: where().orWhere() finds none of the other rows`, async () => {
        narrow = (query) => query.where('isLocked', true).orWhere('n', 3);
        await write();
        expect(found).to.eql([2]);
      });

      it(`${name}: a clone of the query finds the same rows`, async () => {
        narrow = (query) => query.clone().where('isLocked', true).clone();
        await write();
        expect(found).to.eql([2]);
      });
    }

    it('a limit() counts the rows that meet the conditions of the hook too', async () => {
      narrow = (query) => query.where('isLocked', true);
      await Item.query().delete().orderBy('id').limit(2);
      expect(found).to.eql([2, 4]);

      await Item.relatedQuery('children').for(1).delete().orderBy('id').limit(2);
      expect(found).to.eql([2, 4]);
    });
  });
};
