const expect = require('expect.js');
const {
  Model,
  ValidationError,
  UniqueViolationError,
  CheckViolationError,
  ForeignKeyViolationError,
} = require('../../../');

// `static constraintFields`: violations of the named constraints are
// ValidationErrors on fields.
module.exports = (session) => {
  describe('constraintFields', () => {
    const knex = session.knex;
    const isSqlite = session.isSqlite();

    class Org extends Model {
      static tableName = 'cf_org';
    }

    class User extends Model {
      static tableName = 'cf_user';

      static constraintFields = {
        cf_user_email_unique: 'email',
        cf_user_org_handle_unique: {
          fields: ['orgId', 'handle'],
          message: 'is taken in this organization',
        },
        cf_user_age_check: 'age',
        cf_user_org_foreign: 'orgId',
      };

      static relationMappings = () => ({
        org: {
          relation: Model.BelongsToOneRelation,
          modelClass: Org,
          join: { from: 'cf_user.orgId', to: 'cf_org.id' },
        },
      });
    }

    // The same table, without the map.
    class PlainUser extends Model {
      static tableName = 'cf_user';
    }

    async function rejection(promise) {
      try {
        await promise;
      } catch (err) {
        return err;
      }

      throw new Error('should have rejected');
    }

    before(async () => {
      await knex.schema.dropTableIfExists('cf_user');
      await knex.schema.dropTableIfExists('cf_org');
      await knex.schema.createTable('cf_org', (table) => {
        table.integer('id').primary();
      });
      await knex.schema.createTable('cf_user', (table) => {
        table.integer('id').primary();
        table.string('email');
        table
          .integer('orgId')
          .references('id')
          .inTable('cf_org')
          .withKeyName('cf_user_org_foreign');
        table.string('handle');
        table.integer('age');
        table.unique(['email'], { indexName: 'cf_user_email_unique' });
        table.unique(['orgId', 'handle'], { indexName: 'cf_user_org_handle_unique' });
        table.check('?? >= 0', ['age'], 'cf_user_age_check');
      });
      await knex('cf_org').insert({ id: 1 });
    });

    beforeEach(async () => {
      await knex('cf_user').delete();
      await knex('cf_user').insert({
        id: 1,
        email: 'ada@example.com',
        orgId: 1,
        handle: 'ada',
        age: 30,
      });
    });

    after(async () => {
      await knex.schema.dropTableIfExists('cf_user');
      await knex.schema.dropTableIfExists('cf_org');
    });

    it('a unique violation is a ValidationError on the field, with the error as its cause', async () => {
      const err = await rejection(User.query(knex).insert({ id: 2, email: 'ada@example.com' }));

      expect(err).to.be.a(ValidationError);
      expect(err.type).to.equal('ModelValidation');
      expect(err.statusCode).to.equal(400);
      expect(err.message).to.equal('email: must be unique');
      expect(err.data).to.eql({
        email: [
          {
            message: 'must be unique',
            keyword: 'unique',
            params: { constraint: 'cf_user_email_unique' },
          },
        ],
      });
      expect(err.cause).to.be.a(UniqueViolationError);
      expect(Object.keys(err)).not.to.contain('cause');
    });

    it('several fields and a message of its own', async () => {
      const err = await rejection(User.query(knex).insert({ id: 2, orgId: 1, handle: 'ada' }));
      const item = {
        message: 'is taken in this organization',
        keyword: 'unique',
        params: { constraint: 'cf_user_org_handle_unique' },
      };

      expect(err.data).to.eql({ orgId: [item], handle: [item] });
    });

    it('a check violation', async () => {
      const err = await rejection(User.query(knex).patch({ age: -1 }).where('id', 1));

      expect(err).to.be.a(ValidationError);
      expect(err.data).to.eql({
        age: [
          {
            message: 'is not allowed',
            keyword: 'check',
            params: { constraint: 'cf_user_age_check' },
          },
        ],
      });
      expect(err.cause).to.be.a(CheckViolationError);
    });

    it('a foreign key violation', async function () {
      if (isSqlite) {
        // SQLite names no constraint for it, so it stays a ForeignKeyViolationError
        // when foreign keys are on.
        this.skip();
      }

      // With a handle, because MySQL 9.7 and 26.10 accept the row without one:
      // see "Foreign keys on MySQL 9.6 and newer" in doc/fork/mysql.md.
      const err = await rejection(User.query(knex).insert({ id: 2, orgId: 99, handle: 'grace' }));

      expect(err.data).to.eql({
        orgId: [
          {
            message: 'must reference an existing row',
            keyword: 'foreignKey',
            params: { constraint: 'cf_user_org_foreign' },
          },
        ],
      });
      expect(err.cause).to.be.a(ForeignKeyViolationError);
    });

    it('in an update, a graph insert and a transaction', async () => {
      const update = await rejection(
        User.query(knex)
          .findById(1)
          .update({ id: 1, email: 'ada@example.com', handle: 'x' })
          .then(() =>
            User.query(knex)
              .insert({ id: 3, email: 'grace@example.com' })
              .then(() => User.query(knex).findById(3).patch({ email: 'ada@example.com' })),
          ),
      );
      expect(update.data).to.have.key('email');

      const graph = await rejection(
        User.query(knex).insertGraph({ id: 4, email: 'ada@example.com', org: { id: 2 } }),
      );
      expect(graph).to.be.a(ValidationError);
      expect(graph.data).to.have.key('email');

      const inTransaction = await rejection(
        User.transaction(knex, (trx) =>
          User.query(trx).insert({ id: 5, email: 'ada@example.com' }),
        ),
      );
      expect(inTransaction.data).to.have.key('email');
    });

    it('a constraint not in the map, and a model without one, keep the database error', async () => {
      // The primary key.
      expect(await rejection(User.query(knex).insert({ id: 1 }))).to.be.a(UniqueViolationError);
      expect(
        await rejection(PlainUser.query(knex).insert({ id: 2, email: 'ada@example.com' })),
      ).to.be.a(UniqueViolationError);
    });

    it('a field list that is no property name throws', async () => {
      class BadUser extends User {
        static constraintFields = { cf_user_email_unique: [] };
      }

      const err = await rejection(BadUser.query(knex).insert({ id: 2, email: 'ada@example.com' }));
      expect(err.message).to.match(
        /^BadUser\.constraintFields: the fields of cf_user_email_unique must be a property name/,
      );
    });
  });
};
