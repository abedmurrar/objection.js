const expect = require('expect.js');
const { Model } = require('../../../');

// `columnInfo('email')` read its argument as `{ table }`, and returned every
// column of the table instead of the info of `email`.
module.exports = (session) => {
  describe('columnInfo()', () => {
    const knex = session.knex;

    class Account extends Model {
      static tableName = 'ci_account';
    }

    before(async () => {
      await knex.schema.dropTableIfExists('ci_account');
      await knex.schema.createTable('ci_account', (table) => {
        table.increments('id');
        table.string('email', 100).notNullable();
        table.integer('age');
      });
    });

    after(async () => {
      await knex.schema.dropTableIfExists('ci_account');
    });

    it('should give every column without a column name', async () => {
      const info = await Account.query(knex).columnInfo();

      expect(Object.keys(info).sort()).to.eql(['age', 'email', 'id']);
      expect(info.email.nullable).to.equal(false);
    });

    it('should give the info of the named column', async () => {
      const email = await Account.query(knex).columnInfo('email');

      expect(email.type).to.match(/char/);
      expect(Number(email.maxLength)).to.equal(100);
      expect(email.nullable).to.equal(false);

      const age = await Account.query(knex).columnInfo('age');
      expect(age.nullable).to.equal(true);
    });

    it('should throw for an argument that is not a column name', () => {
      expect(() => Account.query(knex).columnInfo(5)).to.throwException(
        /^columnInfo\(\) takes a column name or nothing, like columnInfo\('email'\), not number\.$/,
      );
    });
  });
};
