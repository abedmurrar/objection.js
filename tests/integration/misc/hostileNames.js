const expect = require('expect.js');
const { Model } = require('../../../');

// Aliases that a request could fill, through a real database and its driver:
// each one comes back as the exact key it was given. The unit test
// tests/unit/queryBuilder/hostileNames.js checks the SQL of every method; the
// aliases of withGraphJoined() need the table metadata of a database.
module.exports = (session) => {
  describe('hostile aliases on a real database', () => {
    const knex = session.knex;
    // The relation expression syntax takes no space, comma or parenthesis in
    // an alias, and throws for them. On PostgreSQL, knex numbers every `?` of
    // the SQL, also one inside a quoted name, so `a?b` becomes `a$1b`: Fix 29
    // of the roadmap.
    const NAMES = [
      'a"b',
      'a`b',
      "a'b",
      'a?b',
      "a$'b",
      'a$&b',
      'a--b',
      'a#b',
      'a/*b',
      'a*/b',
      'a;b',
    ].filter((name) => !(session.isPostgres() && name.includes('?')));

    class Item extends Model {
      static tableName = 'hn_item';

      static get relationMappings() {
        return {
          parent: {
            relation: Model.BelongsToOneRelation,
            modelClass: Item,
            join: { from: 'hn_item.parentId', to: 'hn_item.id' },
          },
        };
      }
    }

    before(async () => {
      await knex.schema.dropTableIfExists('hn_item');
      await knex.schema.createTable('hn_item', (table) => {
        table.integer('id').primary();
        table.integer('parentId');
        table.string('name');
      });
      await knex('hn_item').insert([
        { id: 1, parentId: null, name: 'root' },
        { id: 2, parentId: 1, name: 'child' },
      ]);
    });

    after(async () => {
      await knex.schema.dropTableIfExists('hn_item');
    });

    it('select(name as n) with a value', async () => {
      for (const name of NAMES) {
        const rows = await Item.query(knex).select(`name as ${name}`).where('id', 2);
        expect(rows.map((row) => row[name])).to.eql(['child']);
      }
    });

    it('withGraphJoined(parent as n)', async () => {
      for (const name of NAMES) {
        const [item] = await Item.query(knex)
          .withGraphJoined(`parent as ${name}`)
          .where('hn_item.id', 2);
        expect(item[name].name).to.equal('root');
      }
    });

    it('joinRelated(parent as n) with a where on the alias', async () => {
      for (const name of NAMES) {
        const rows = await Item.query(knex)
          .joinRelated(`parent as ${name}`)
          .where(`${name}.name`, 'root')
          .select('hn_item.id');
        expect(rows.map((row) => row.id)).to.eql([2]);
      }
    });
  });
};
