const expect = require('expect.js');
const { Model, ref } = require('../../../');

// A `?` in a column name or an alias. On PostgreSQL, knex numbers every `?`
// of the SQL before it sends it, also one inside a quoted name, so `a?b` was
// sent as `a$1b`. The other databases keep it as it is.
module.exports = (session) => {
  describe('a ? in a name', () => {
    const knex = session.knex;

    class Item extends Model {
      static tableName = 'qm_item';
      static jsonAttributes = ['data'];

      static get relationMappings() {
        return {
          parent: {
            relation: Model.BelongsToOneRelation,
            modelClass: Item,
            join: { from: 'qm_item.parentId', to: 'qm_item.id' },
          },
        };
      }
    }

    before(async () => {
      await knex.schema.dropTableIfExists('qm_item');

      if (session.isPostgres()) {
        // knex's schema builder makes a column `a$1b` of `a?b` on PostgreSQL.
        await knex.raw(
          'create table "qm_item" ("id" integer primary key, "parentId" integer, "a\\?b" varchar(255), "data" jsonb)',
        );
      } else {
        await knex.schema.createTable('qm_item', (table) => {
          table.integer('id').primary();
          table.integer('parentId');
          table.string('a?b');
          table.json('data');
        });
      }
    });

    beforeEach(async () => {
      await Item.query(knex).delete();
      await Item.query(knex).insert([
        { id: 1, parentId: null, 'a?b': 'root', data: { 'k"x': 'quoted' } },
        { id: 2, parentId: 1, 'a?b': 'child', data: { 'k"x': 'other' } },
      ]);
    });

    after(async () => {
      await knex.schema.dropTableIfExists('qm_item');
    });

    it('insert(), where() and orderBy() on the column', async () => {
      const rows = await Item.query(knex)
        .where('a?b', 'child')
        .orWhereIn('a?b', ['root'])
        .orderBy('a?b', 'desc')
        .select('id', 'a?b');
      expect(rows.map((row) => [row.id, row['a?b']])).to.eql([
        [1, 'root'],
        [2, 'child'],
      ]);
    });

    it('patch() of the column with a where()', async () => {
      const count = await Item.query(knex).patch({ 'a?b': 'patched' }).where('id', 2);
      expect(count).to.equal(1);
      const item = await Item.query(knex).findById(2);
      expect(item['a?b']).to.equal('patched');
    });

    it('an alias with a ? and a value in the query', async () => {
      const rows = await Item.query(knex).select('a?b as x?y').where('id', 1);
      expect(rows.map((row) => row['x?y'])).to.eql(['root']);
    });

    it('an alias with a ? and a JSON key with a quote', async () => {
      const rows = await Item.query(knex)
        .select(ref('data:k"x').castText().as('v?w'))
        .where('id', 1);
      expect(rows.map((row) => row['v?w'])).to.eql(['quoted']);
    });

    it('in a transaction, whose client knex makes for it', async () => {
      const rows = await Item.transaction(knex, (trx) =>
        Item.query(trx).select('a?b as x?y').where('id', 2).orderBy('a?b'),
      );
      expect(rows.map((row) => row['x?y'])).to.eql(['child']);
    });

    it('withGraphJoined() with a ? in the alias of the relation', async () => {
      const [item] = await Item.query(knex).withGraphJoined('parent as p?x').where('qm_item.id', 2);
      expect(item['p?x']['a?b']).to.equal('root');
    });

    it('returning() the column on PostgreSQL', async function () {
      if (!session.isPostgres()) {
        return this.skip();
      }

      const [item] = await Item.query(knex)
        .patch({ 'a?b': 'new' })
        .where('id', 1)
        .returning(['id', 'a?b']);
      expect(item['a?b']).to.equal('new');
    });
  });
};
