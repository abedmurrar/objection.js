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
          table.string('email').unique({ indexName: 'dbe_owner_email_unique' });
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

    it('should make a duplicate value a UniqueViolationError, whatever the value is', async () => {
      // db-errors read the class from a message with the value in it.
      const values = [
        '',
        'a\nb',
        "it's",
        "x' for key 'y",
        'x)=(y',
        'UNIQUE constraint failed: q.x',
      ];

      for (const email of values) {
        await Owner.query().insert({ id: 50, email });

        try {
          const err = await errorOf(Owner.query().insert({ id: 51, email }));

          expect(err).to.be.a(UniqueViolationError);

          if (session.isMySql()) {
            expect(err.constraint.split('.').pop()).to.equal('dbe_owner_email_unique');
          } else {
            expect(err.table).to.equal('dbeOwner');
            expect(err.columns).to.eql(['email']);
          }
        } finally {
          await Owner.query().deleteById(50);
        }
      }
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
      it('should read the errors in every language of lc_messages', async () => {
        const locales =
          'en_US bg_BG cs_CZ da_DK de_DE el_GR es_ES et_EE fr_FR hi_IN hu_HU it_IT ja_JP ka_GE ' +
          'ko_KR nb_NO nl_NL nn_NO pl_PL pt_PT ro_RO ru_RU sk_SK sr_RS sv_SE sw_KE uk_UA zh_CN';
        const localeKnex = Knex({ ...session.opt.knexConfig, pool: { min: 0, max: 1 } });
        const messages = new Set();

        await knex.schema.dropTableIfExists('dbeBook');
        await knex.schema.createTable('dbeBook', (table) => {
          table.integer('id').primary();
          table.string('title').notNullable();
          table.integer('petId');
          table.foreign('petId', 'dbe_book_pet_foreign').references('dbePet.id');
        });

        class Book extends Model {
          static tableName = 'dbeBook';
        }

        try {
          await Book.query(localeKnex).insert({ id: 1, title: 'a', petId: 1 });

          for (const locale of locales.split(' ')) {
            try {
              await localeKnex.raw('set session lc_messages = ?', [locale]);
            } catch (err) {
              // ER_UNKNOWN_LOCALE: MySQL and MariaDB have different ones.
              expect(err.errno).to.equal(1649);
              continue;
            }

            const unique = await errorOf(Book.query(localeKnex).insert({ id: 1, title: '' }));
            const isNull = await errorOf(Book.query(localeKnex).insert({ id: 2, title: null }));
            const isMissing = await errorOf(Book.query(localeKnex).insert({ id: 2 }));
            const noParent = await errorOf(
              Book.query(localeKnex).insert({ id: 2, title: 'b', petId: 99 }),
            );
            const isParent = await errorOf(Pet.query(localeKnex).deleteById(1));
            const check = await errorOf(Owner.query(localeKnex).insert({ id: 2, age: -1 }));
            const foreignKey = ['ForeignKeyViolationError', 'dbeBook', 'dbe_book_pet_foreign'];

            const message = unique.nativeError.sqlMessage;
            messages.add(message);

            // A bug of MariaDB 11.4 in Swahili: `Ingizo rudufu '%-.64T' kwa ufunguo wa '1'`
            // has the value in place of the key, whose name isn't in the message.
            const key = message.includes("'%-.64T'") ? '1' : 'PRIMARY';

            expect({
              locale,
              unique: [unique.name, unique.constraint.split('.').pop()],
              isNull: [isNull.name, isNull.column],
              isMissing: [isMissing.name, isMissing.column],
              noParent: [noParent.name, noParent.table, noParent.constraint],
              isParent: [isParent.name, isParent.table, isParent.constraint],
              check: [check.name, check.constraint],
            }).to.eql({
              locale,
              unique: ['UniqueViolationError', key],
              isNull: ['NotNullViolationError', 'title'],
              isMissing: ['NotNullViolationError', 'title'],
              noParent: foreignKey,
              isParent: foreignKey,
              check: ['CheckViolationError', 'dbe_owner_age_check'],
            });
          }

          // The server has the languages.
          expect(messages.size).to.be.greaterThan(10);
        } finally {
          await localeKnex.destroy();
          await knex.schema.dropTableIfExists('dbeBook');
        }
      });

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
