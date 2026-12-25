const expect = require('expect.js');
const { Model } = require('../../../');

// Inserts into a table whose id is a text with a database default. Without a
// `returning` clause, SQLite returned the rowid of the row, which isn't the id,
// for an insert of one row. MySQL can't read such an id back at all.
module.exports = (session) => {
  if (!session.isSqlite() && !session.isPostgres()) {
    return;
  }

  describe('inserts into a table with a text id that the database makes', () => {
    const knex = session.knex;
    const idDefault = session.isSqlite()
      ? knex.raw('(lower(hex(randomblob(4))))')
      : knex.raw('substr(md5(random()::text), 1, 8)');

    class Child extends Model {
      static tableName = 'tki_child';
    }

    class Parent extends Model {
      static tableName = 'tki_parent';

      static relationMappings = {
        children: {
          relation: Model.HasManyRelation,
          modelClass: Child,
          join: { from: 'tki_parent.id', to: 'tki_child.parentId' },
        },
      };
    }

    before(async () => {
      await knex.schema.dropTableIfExists('tki_child');
      await knex.schema.dropTableIfExists('tki_parent');
      await knex.schema.createTable('tki_parent', (table) => {
        table.string('id', 8).primary().defaultTo(idDefault);
        table.string('name');
      });
      await knex.schema.createTable('tki_child', (table) => {
        table.increments('id').primary();
        table.string('parentId', 8);
        table.string('name');
      });

      Parent.knex(knex);
      Child.knex(knex);
    });

    after(async () => {
      await knex.schema.dropTableIfExists('tki_child');
      await knex.schema.dropTableIfExists('tki_parent');
    });

    beforeEach(async () => {
      await knex('tki_child').delete();
      await knex('tki_parent').delete();
      // A row first, so that the rowid of the next one isn't 1 by luck.
      await knex('tki_parent').insert({ name: 'first' });
    });

    it('insert() of one row gives the model the id of the row', async () => {
      const parent = await Parent.query().insert({ name: 'second' });
      const row = await knex('tki_parent').where('name', 'second').first();

      expect(parent.id).to.equal(row.id);
      expect(parent.id).to.be.a('string');
    });

    it('insertAndFetch() fetches the inserted row', async () => {
      const parent = await Parent.query().insertAndFetch({ name: 'second' });

      expect(parent.name).to.equal('second');
      expect(parent.id).to.equal((await knex('tki_parent').where('name', 'second').first()).id);
    });

    it('insertGraph() writes the children with the id of the parent', async () => {
      const parent = await Parent.query().insertGraph({
        name: 'second',
        children: [{ name: 'a' }, { name: 'b' }],
      });

      const row = await knex('tki_parent').where('name', 'second').first();
      const children = await knex('tki_child').orderBy('name');

      expect(parent.id).to.equal(row.id);
      expect(children.map((child) => child.parentId)).to.eql([row.id, row.id]);
    });

    it('a row with an id of its own is inserted as before', async () => {
      const parent = await Parent.query().insert({ id: 'given', name: 'second' });

      expect(parent.id).to.equal('given');
      expect((await knex('tki_parent').where('name', 'second').first()).id).to.equal('given');
    });
  });
};
