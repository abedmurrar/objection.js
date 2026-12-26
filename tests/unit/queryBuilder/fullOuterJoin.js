const Knex = require('knex');
const expect = require('expect.js');
const { Model } = require('../../../');

// MySQL and MariaDB have no FULL OUTER JOIN. knex compiles it for them anyway,
// and the query failed with a bare "error in your SQL syntax" when it ran.
describe('fullOuterJoin() on MySQL and MariaDB', () => {
  class Pet extends Model {
    static tableName = 'pets';
  }

  class Person extends Model {
    static tableName = 'persons';

    static relationMappings = {
      pets: {
        relation: Model.HasManyRelation,
        modelClass: Pet,
        join: { from: 'persons.id', to: 'pets.ownerId' },
      },
    };
  }

  for (const [label, config, name] of [
    ['mysql2', { client: 'mysql2' }, 'MySQL'],
    ['mysql', { client: 'mysql' }, 'MySQL'],
    ['the mariadb client', { client: 'mariadb' }, 'MariaDB'],
    ['mysql2 with a MariaDB version', { client: 'mysql2', version: '11.4.0-MariaDB' }, 'MariaDB'],
  ]) {
    it(`throws when it's built with ${label}`, () => {
      const knex = Knex(config);
      const message = new RegExp(`^fullOuterJoin\\(\\): ${name} has no FULL OUTER JOIN\\. Union`);

      expect(() =>
        Person.query(knex).fullOuterJoin('pets', 'pets.ownerId', 'persons.id').toKnexQuery(),
      ).to.throwException(message);
      expect(() => Person.query(knex).fullOuterJoinRelated('pets').toKnexQuery()).to.throwException(
        message,
      );
    });
  }

  for (const [client, quote] of [
    ['pg', '"'],
    ['sqlite3', '`'],
  ]) {
    it(`still compiles on ${client}`, () => {
      const knex = Knex({ client, useNullAsDefault: true });
      const q = (sql) => sql.replace(/"/g, quote);

      expect(
        Person.query(knex)
          .fullOuterJoin('pets', 'pets.ownerId', 'persons.id')
          .toKnexQuery()
          .toString(),
      ).to.equal(
        q(
          'select "persons".* from "persons" full outer join "pets" on "pets"."ownerId" = "persons"."id"',
        ),
      );
      expect(Person.query(knex).fullOuterJoinRelated('pets').toKnexQuery().toString()).to.equal(
        q(
          'select "persons".* from "persons" full outer join "pets" on "pets"."ownerId" = "persons"."id"',
        ),
      );
    });
  }
});
