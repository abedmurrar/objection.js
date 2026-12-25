const Knex = require('knex');
const expect = require('expect.js');
const { Model } = require('../../../');

// knex has some methods only for some databases. Calling one elsewhere threw
// `Cannot read properties of undefined (reading 'apply')`.
describe('a knex method that the database lacks', () => {
  class Person extends Model {
    static tableName = 'persons';
  }

  for (const [client, dialect] of [
    ['mysql2', 'mysql'],
    ['sqlite3', 'sqlite3'],
    ['mssql', 'mssql'],
  ]) {
    it(`updateFrom() throws an error that names the database on ${dialect}`, () => {
      const knex = Knex({ client, useNullAsDefault: true });

      expect(() =>
        Person.query(knex).patch({ name: 'a' }).updateFrom('pets').toKnexQuery(),
      ).to.throwException(
        new RegExp(
          `^updateFrom\\(\\) can't be used with ${dialect}: knex doesn't have it for that database\\.$`,
        ),
      );
    });
  }

  it('updateFrom() still compiles on postgres', () => {
    const knex = Knex({ client: 'pg' });

    expect(
      Person.query(knex).patch({ name: 'a' }).updateFrom('pets').toKnexQuery().toString(),
    ).to.equal('update "persons" set "name" = \'a\' from "pets"');
  });
});
