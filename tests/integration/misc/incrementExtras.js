const expect = require('expect.js');
const { Model, snakeCaseMappers } = require('../../../');

module.exports = (session) => {
  describe('increment() and decrement() of the extras of a many-to-many relation', () => {
    const knex = session.knex;
    const TABLES = ['ie_likes', 'ie_items', 'ie_owners'];

    before(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('ie_owners', (table) => table.integer('id').primary());
      await knex.schema.createTable('ie_items', (table) => {
        table.integer('id').primary();
        table.integer('price');
      });
      await knex.schema.createTable('ie_likes', (table) => {
        table.integer('owner_id');
        table.integer('item_id');
        table.integer('stars');
        table.integer('price');
      });
      await knex('ie_owners').insert({ id: 1 });
      await knex('ie_items').insert([
        { id: 1, price: 1 },
        { id: 2, price: 1 },
      ]);
    });

    beforeEach(async () => {
      await knex('ie_items').update({ price: 1 });
      await knex('ie_likes').del();
      await knex('ie_likes').insert([
        { owner_id: 1, item_id: 1, stars: 1, price: 1 },
        { owner_id: 1, item_id: 2, stars: 1, price: 1 },
      ]);
    });

    after(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    for (const columnNameMappers of [undefined, snakeCaseMappers()]) {
      const what = columnNameMappers ? 'with column name mappers' : 'without column name mappers';

      it(`should change the column of the join table, ${what}`, async () => {
        class Item extends Model {
          static tableName = 'ie_items';
          static columnNameMappers = columnNameMappers;
        }

        class Owner extends Model {
          static tableName = 'ie_owners';
          static relationMappings = {
            liked: {
              relation: Model.ManyToManyRelation,
              modelClass: Item,
              join: {
                from: 'ie_owners.id',
                through: {
                  from: 'ie_likes.owner_id',
                  to: 'ie_likes.item_id',
                  extra: { stars: 'stars', linkPrice: 'price' },
                },
                to: 'ie_items.id',
              },
            },
          };
        }

        const liked = () => Owner.fromJson({ id: 1 }).$relatedQuery('liked', knex);
        const values = async () => [
          (await knex('ie_items').orderBy('id')).map((row) => row.price),
          (await knex('ie_likes').orderBy('item_id')).map((row) => [row.stars, row.price]),
        ];

        await liked().increment('linkPrice', 4).where('ie_items.id', 2);
        expect(await values()).to.eql([
          [1, 1],
          [
            [1, 1],
            [1, 5],
          ],
        ]);

        // One property of each table, and an extra with the name of its column.
        await liked().decrement({ linkPrice: 1, price: 3, stars: 2 });
        expect(await values()).to.eql([
          [-2, -2],
          [
            [-1, 0],
            [-1, 4],
          ],
        ]);
      });
    }
  });
};
