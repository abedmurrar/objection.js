const expect = require('expect.js');
const { Model } = require('../../../');

// `hintComment()` in updates, deletes and inserts, which knex 3.3 drops.
module.exports = (session) => {
  describe('hintComment() in writes', () => {
    const knex = session.knex;
    // MySQL 8 reads `SET_VAR()`. MariaDB and the others take the hints as a
    // comment. MariaDB through the mysql2 client is only known after a query,
    // so the server is asked.
    let readsHints = false;

    class Parent extends Model {
      static tableName = 'hw_parent';
    }

    class Child extends Model {
      static tableName = 'hw_child';
    }

    before(async () => {
      if (session.isMySql()) {
        const [rows] = await knex.raw('select version() as version');
        readsHints = !/mariadb/i.test(rows[0].version);
      }

      await knex.schema.dropTableIfExists('hw_child');
      await knex.schema.dropTableIfExists('hw_parent');
      await knex.schema.createTable('hw_parent', (table) => {
        table.integer('id').primary();
      });
      await knex.schema.createTable('hw_child', (table) => {
        table.integer('id').primary();
        table.integer('parentId').references('hw_parent.id');
      });
    });

    after(async () => {
      await knex.schema.dropTableIfExists('hw_child');
      await knex.schema.dropTableIfExists('hw_parent');
    });

    beforeEach(async () => {
      await knex('hw_child').delete();
      await knex('hw_parent').delete();
      await knex('hw_parent').insert([{ id: 1 }, { id: 2 }]);
      await knex('hw_child').insert({ id: 1, parentId: 1 });
    });

    const NO_FK = 'SET_VAR(foreign_key_checks=OFF)';

    it('the SQL has the hints after the first keyword', () => {
      const sql = (query) => query.toKnexQuery().toSQL().sql.replace(/[`"]/g, '');

      expect(
        sql(Child.query(knex).hintComment(NO_FK).patch({ parentId: 9 }).where('id', 1)),
      ).to.match(/^update \/\*\+ SET_VAR\(foreign_key_checks=OFF\) \*\/ hw_child set/);
      expect(sql(Parent.query(knex).hintComment(NO_FK).delete().where('id', 1))).to.match(
        /^delete \/\*\+ SET_VAR\(foreign_key_checks=OFF\) \*\/ from hw_parent/,
      );
      expect(sql(Child.query(knex).hintComment(NO_FK).insert({ id: 2, parentId: 9 }))).to.match(
        /^insert \/\*\+ SET_VAR\(foreign_key_checks=OFF\) \*\/ into hw_child/,
      );
    });

    it('writes with hints run', async () => {
      await Child.query(knex).hintComment('NO_ICP(hw_child)').patch({ parentId: 2 }).where('id', 1);
      await Child.query(knex).hintComment('NO_ICP(hw_child)').insert({ id: 2, parentId: 2 });
      await Child.query(knex).hintComment('NO_ICP(hw_child)').delete().where('id', 2);

      expect(await Child.query(knex)).to.eql([{ id: 1, parentId: 2 }]);
    });

    // The rest needs a server that reads the hints.
    function mysqlOnly(test) {
      if (!readsHints) {
        test.skip();
      }
    }

    it('MySQL reads the hints of an update, a delete and an insert', async function () {
      mysqlOnly(this);
      // Each write breaks the foreign key, which MySQL allows only with the hint.
      await Child.query(knex).hintComment(NO_FK).patch({ parentId: 9 }).where('id', 1);
      await Child.query(knex).hintComment(NO_FK).insert({ id: 2, parentId: 8 });
      await Parent.query(knex).hintComment(NO_FK).delete().where('id', 1);

      expect(await Child.query(knex).orderBy('id')).to.eql([
        { id: 1, parentId: 9 },
        { id: 2, parentId: 8 },
      ]);
      expect(await Parent.query(knex)).to.eql([{ id: 2 }]);
    });

    it('without the hint, MySQL checks the foreign key', async function () {
      mysqlOnly(this);
      let error = null;

      try {
        await Child.query(knex).patch({ parentId: 9 }).where('id', 1);
      } catch (err) {
        error = err;
      }

      expect(error).to.be.ok();
    });

    it('$query().patch() and two hintComment() calls', async function () {
      mysqlOnly(this);
      const child = await Child.query(knex).findById(1);

      await child
        .$query(knex)
        .hintComment('NO_ICP(hw_child)')
        .hintComment(NO_FK)
        .patch({ parentId: 7 });

      expect((await Child.query(knex).findById(1)).parentId).to.equal(7);
    });
  });
};
