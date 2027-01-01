const Knex = require('knex');
const expect = require('expect.js');
const {
  Model,
  DBError,
  ConstraintViolationError,
  ForeignKeyViolationError,
  UniqueViolationError,
  CheckViolationError,
  DataError,
} = require('../../../');

// The classes of the errors that every database gives for the same failure.
// db-errors knows the error codes of MySQL up to 5.6 only, and left newer ones
// unwrapped, and MySQL and MariaDB report an ambiguous column name with the
// SQLSTATE of constraint violations.
module.exports = (session) => {
  describe('the classes of database errors', () => {
    let knex = null;

    class Owner extends Model {
      static tableName = 'dbeOwner';

      static get relationMappings() {
        return {
          pets: {
            relation: Model.HasManyRelation,
            modelClass: Pet,
            join: { from: 'dbeOwner.id', to: 'dbePet.ownerId' },
          },
        };
      }
    }

    class Pet extends Model {
      static tableName = 'dbePet';
    }

    before(async () => {
      knex = session.knex;
      await knex.schema.dropTableIfExists('dbePet');
      await knex.schema.dropTableIfExists('dbeOwner');
      await knex.schema
        .createTable('dbeOwner', (table) => {
          table.integer('id').primary();
          table.string('name');
          table.integer('age');
          table.check('?? >= 0', ['age'], 'dbe_owner_age_check');
        })
        .createTable('dbePet', (table) => {
          table.integer('id').primary();
          table.integer('ownerId');
          table.string('name');
          table.json('data');
        });

      await knex('dbeOwner').insert({ id: 1, name: 'a', age: 1 });
      await knex('dbePet').insert({ id: 1, ownerId: 1, name: 'p' });

      Owner.knex(knex);
      Pet.knex(knex);
    });

    after(async () => {
      await knex.schema.dropTableIfExists('dbePet');
      await knex.schema.dropTableIfExists('dbeOwner');
    });

    async function errorOf(query) {
      try {
        await query;
      } catch (err) {
        expect(err.nativeError).to.be.an(Error);
        return err;
      }

      throw new Error('the query should fail');
    }

    describe('an ambiguous column name', () => {
      // A mistake in the query, which code that answers a
      // ConstraintViolationError, e.g. with HTTP 409, must not take for a
      // conflict in the data.
      function expectQueryError(err) {
        expect(err).to.be.a(DBError);
        expect(err).not.to.be.a(ConstraintViolationError);
      }

      it('should be a DBError in the select list', async () => {
        expectQueryError(await errorOf(Owner.query().select('name').joinRelated('pets')));
      });

      it('should be a DBError in a where clause', async () => {
        expectQueryError(
          await errorOf(
            Owner.query().select('dbeOwner.name').joinRelated('pets').where('name', 'p'),
          ),
        );
      });
    });

    it('should keep a duplicate key a UniqueViolationError', async () => {
      const err = await errorOf(Owner.query().insert({ id: 1, name: 'b' }));

      expect(err).to.be.a(UniqueViolationError);
    });

    it('should make a foreign key violation with long names a ForeignKeyViolationError', async () => {
      // MySQL cuts the message off.
      const nameOf = (start) => start.padEnd(60, 'x');
      const parent = nameOf('dbe_parents_');
      const child = nameOf('dbe_children_');
      const column = nameOf('parent_id_');
      const constraint = nameOf('dbe_children_parent_');

      await knex.schema.dropTableIfExists(child);
      await knex.schema.dropTableIfExists(parent);

      try {
        await knex.schema.createTable(parent, (table) => table.integer('id').primary());
        await knex.schema.createTable(child, (table) => {
          table.integer('id').primary();
          table.integer(column);
          table.foreign(column, constraint).references(`${parent}.id`);
        });

        class Child extends Model {
          static tableName = child;
        }

        class Parent extends Model {
          static tableName = parent;
        }

        await Parent.query(knex).insert({ id: 1 });
        await Child.query(knex).insert({ id: 1, [column]: 1 });

        for (const query of [
          Child.query(knex).insert({ id: 2, [column]: 2 }),
          Parent.query(knex).deleteById(1),
        ]) {
          const err = await errorOf(query);
          expect(err).to.be.a(ForeignKeyViolationError);

          if (!session.isSqlite()) {
            expect(err.constraint).to.equal(constraint);
          }
        }
      } finally {
        await knex.schema.dropTableIfExists(child);
        await knex.schema.dropTableIfExists(parent);
      }
    });

    it('should make a CHECK violation a CheckViolationError', async () => {
      const err = await errorOf(Owner.query().insert({ id: 2, name: 'b', age: -1 }));

      expect(err).to.be.a(CheckViolationError);

      // MySQL names no table.
      expect(err.constraint).to.equal('dbe_owner_age_check');

      if (session.isPostgres() || session.isMariaDb()) {
        expect(err.table).to.equal('dbeOwner');
      }
    });

    it('should make invalid JSON text a DBError', async () => {
      if (session.isSqlite()) {
        // SQLite stores the text as it is.
        return;
      }

      const err = await errorOf(
        Pet.query().insert({ id: 2, ownerId: 1, data: knex.raw("'{bad'") }),
      );

      if (session.isMariaDb()) {
        // MariaDB checks a JSON column with a CHECK constraint of its own.
        expect(err).to.be.a(CheckViolationError);
        expect(err.constraint).to.equal('dbePet.data');
      } else {
        expect(err).to.be.a(DataError);
      }
    });

    if (session.isMySql()) {
      describe('in the sql_mode ANSI, which quotes names with "', () => {
        let ansiKnex;

        before(async () => {
          const setMode = (conn, done) =>
            conn.query("set session sql_mode = 'ANSI'", (err) => done(err, conn));

          ansiKnex = Knex({
            ...session.opt.knexConfig,
            pool: { min: 0, max: 1, afterCreate: setMode },
          });

          await knex.schema.dropTableIfExists('dbeToy');
          await knex.schema.createTable('dbeToy', (table) => {
            table.integer('id').primary();
            table.integer('petId');
            table.foreign('petId', 'dbe_toy_pet_foreign').references('dbePet.id');
          });
        });

        after(async () => {
          await knex.schema.dropTableIfExists('dbeToy');
          await ansiKnex.destroy();
        });

        const expectForeignKeyError = (err) => {
          expect(err).to.be.a(ForeignKeyViolationError);
          expect(err.table).to.equal('dbeToy');
          expect(err.constraint).to.equal('dbe_toy_pet_foreign');
        };

        class Toy extends Model {
          static tableName = 'dbeToy';
        }

        it('an insert without its parent should be a ForeignKeyViolationError', async () => {
          expectForeignKeyError(await errorOf(Toy.query(ansiKnex).insert({ id: 1, petId: 99 })));
        });

        it('a delete of a parent should be a ForeignKeyViolationError', async () => {
          await Toy.query(ansiKnex).insert({ id: 1, petId: 1 });
          expectForeignKeyError(await errorOf(Pet.query(ansiKnex).deleteById(1)));
        });

        it('a CHECK violation should be a CheckViolationError', async () => {
          const err = await errorOf(Owner.query(ansiKnex).insert({ id: 2, name: 'b', age: -1 }));

          expect(err).to.be.a(CheckViolationError);
          expect(err.constraint).to.equal('dbe_owner_age_check');
        });
      });
    }
  });
};
