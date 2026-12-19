const expect = require('expect.js');
const { Model, DBError, ConstraintViolationError, UniqueViolationError } = require('../../../');

// An ambiguous column name is a mistake in the query. MySQL and MariaDB report
// it with SQLSTATE 23000, the class of constraint violations, but it must be
// the DBError that the other databases give, so that code that answers a
// ConstraintViolationError, e.g. with HTTP 409, doesn't take it for a conflict
// in the data.
module.exports = (session) => {
  describe('the error of an ambiguous column name', () => {
    let knex = null;

    class Owner extends Model {
      static tableName = 'acOwner';

      static get relationMappings() {
        return {
          pets: {
            relation: Model.HasManyRelation,
            modelClass: Pet,
            join: { from: 'acOwner.id', to: 'acPet.ownerId' },
          },
        };
      }
    }

    class Pet extends Model {
      static tableName = 'acPet';
    }

    before(async () => {
      knex = session.knex;
      await knex.schema.dropTableIfExists('acPet');
      await knex.schema.dropTableIfExists('acOwner');
      await knex.schema
        .createTable('acOwner', (table) => {
          table.integer('id').primary();
          table.string('name');
        })
        .createTable('acPet', (table) => {
          table.integer('id').primary();
          table.integer('ownerId');
          table.string('name');
        });

      await knex('acOwner').insert({ id: 1, name: 'a' });
      await knex('acPet').insert({ id: 1, ownerId: 1, name: 'p' });

      Owner.knex(knex);
      Pet.knex(knex);
    });

    after(async () => {
      await knex.schema.dropTableIfExists('acPet');
      await knex.schema.dropTableIfExists('acOwner');
    });

    async function errorOf(query) {
      try {
        await query;
      } catch (err) {
        return err;
      }

      throw new Error('the query should fail');
    }

    function expectQueryError(err) {
      expect(err).to.be.a(DBError);
      expect(err).not.to.be.a(ConstraintViolationError);
      expect(err.nativeError).to.be.an(Error);
    }

    it('should be a DBError for a column in the select list', async () => {
      expectQueryError(await errorOf(Owner.query().select('name').joinRelated('pets')));
    });

    it('should be a DBError for a column in a where clause', async () => {
      expectQueryError(
        await errorOf(Owner.query().select('acOwner.name').joinRelated('pets').where('name', 'p')),
      );
    });

    it('should keep a duplicate key a UniqueViolationError', async () => {
      const err = await errorOf(Owner.query().insert({ id: 1, name: 'b' }));

      expect(err).to.be.a(UniqueViolationError);
    });
  });
};
