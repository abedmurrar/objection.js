const expect = require('expect.js');
const { Model } = require('../../../');

const TABLE = 'mor_items';

// `onConflict().merge()` where the inserted row and the existing one differ in
// more than the merged columns: the insert leaves a merged column out, or the
// model has another id than the row that it conflicts with.
module.exports = (session) => {
  const { knex } = session;

  class Item extends Model {
    static tableName = TABLE;
  }

  describe('merge() into a row with other columns', () => {
    before(async () => {
      await knex.schema.dropTableIfExists(TABLE);
      await knex.schema.createTable(TABLE, (table) => {
        table.increments('id');
        table.string('code', 10).notNullable().unique();
        table.string('name', 10).notNullable().defaultTo('none');
        table.integer('n');
      });
    });

    after(() => knex.schema.dropTableIfExists(TABLE));

    beforeEach(async () => {
      await knex(TABLE).delete();
      await knex(TABLE).insert([
        { id: 1, code: 'a', name: 'one', n: 1 },
        { id: 2, code: 'b', name: 'two', n: 2 },
      ]);
    });

    const rows = () => knex(TABLE).orderBy('code');

    describe('a merged column that the insert leaves out', () => {
      it('should get its default', async () => {
        const item = await Item.query(knex)
          .insert({ code: 'a', n: 5 })
          .onConflict('code')
          .merge(['name', 'n']);

        expect(item.id).to.equal(1);
        expect(await rows()).to.eql([
          { id: 1, code: 'a', name: 'none', n: 5 },
          { id: 2, code: 'b', name: 'two', n: 2 },
        ]);
      });

      it('should get its default in several rows', async () => {
        await Item.query(knex)
          .insert([{ code: 'a' }, { code: 'b' }])
          .onConflict('code')
          .merge(['name']);

        expect(await rows()).to.eql([
          { id: 1, code: 'a', name: 'none', n: 1 },
          { id: 2, code: 'b', name: 'none', n: 2 },
        ]);
      });

      it('should get its default when the model has the id', async () => {
        await Item.query(knex).insert({ id: 2, code: 'b' }).onConflict('id').merge(['name']);

        expect((await rows())[1]).to.eql({ id: 2, code: 'b', name: 'none', n: 2 });
      });
    });

    describe('a model with another id than the existing row', () => {
      const merges = {
        'merge([columns])': (query) => query.merge(['name']),
        'merge({ values })': (query) => query.merge({ name: 'new' }),
      };

      for (const [name, merge] of Object.entries(merges)) {
        it(`should get the id of the row: ${name}`, async () => {
          const item = await merge(
            Item.query(knex).insert({ id: 50, code: 'a', name: 'new' }).onConflict('code'),
          );

          expect(item.id).to.equal(1);
          expect((await rows())[0]).to.eql({ id: 1, code: 'a', name: 'new', n: 1 });
        });

        it(`should keep its id when it is inserted: ${name}`, async () => {
          const item = await merge(
            Item.query(knex).insert({ id: 50, code: 'c', name: 'new' }).onConflict('code'),
          );

          expect(item.id).to.equal(50);
          expect((await rows())[2]).to.eql({ id: 50, code: 'c', name: 'new', n: null });
        });

        it(`should be fetched by the id of the row: ${name}`, async () => {
          const item = await merge(
            Item.query(knex).insertAndFetch({ id: 50, code: 'a', name: 'new' }).onConflict('code'),
          );

          expect(item.toJSON()).to.eql({ id: 1, code: 'a', name: 'new', n: 1 });
        });
      }

      it('should give its id to the row when the merge has the id', async () => {
        for (const merge of [undefined, ['id', 'name']]) {
          const item = await Item.query(knex)
            .insert({ id: 50, code: 'a', name: 'new' })
            .onConflict('code')
            .merge(merge);

          expect(item.id).to.equal(50);
          expect((await rows())[0]).to.eql({ id: 50, code: 'a', name: 'new', n: 1 });
        }
      });

      it('should get the ids of several rows where the database returns them', async () => {
        const items = await Item.query(knex)
          .insert([
            { id: 50, code: 'a', name: 'new' },
            { id: 51, code: 'c', name: 'new' },
          ])
          .onConflict('code')
          .merge(['name']);
        const returnsRows = !session.isMySql() || knex.client.driverName === 'mariadb';

        expect(items.map((it) => it.id)).to.eql(returnsRows ? [1, 51] : [50, 51]);
        expect((await rows()).map((it) => [it.id, it.name])).to.eql([
          [1, 'new'],
          [2, 'two'],
          [51, 'new'],
        ]);
      });
    });
  });
};
