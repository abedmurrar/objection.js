const Knex = require('knex');
const expect = require('expect.js');
const { Model } = require('../../../');

// An insert has one conflict clause, with one ignore() or merge(). knex 3.3
// compiled a second onConflict() into invalid SQL on postgres, kept only its
// columns on SQLite, and crashed on a second ignore().
describe('onConflict(), ignore() and merge()', () => {
  class Person extends Model {
    static tableName = 'persons';
  }

  for (const client of ['pg', 'sqlite3', 'mysql2']) {
    describe(client, () => {
      const knex = Knex({ client, useNullAsDefault: true });
      const insert = () => Person.query(knex).insert({ name: 'a', email: 'a@x' });

      it('a second onConflict() throws', () => {
        expect(() =>
          insert().onConflict('name').ignore().onConflict('email').merge(),
        ).to.throwException(
          /^onConflict\(\) can only be used once in a query\. List all the conflict columns in one onConflict\(\)\.$/,
        );
        expect(() => insert().onConflict('name').onConflict('email')).to.throwException(
          /can only be used once/,
        );
      });

      it('ignore() and merge() need onConflict() before them', () => {
        expect(() => insert().ignore()).to.throwException(
          /^ignore\(\) needs onConflict\(\) before it\.$/,
        );
        expect(() => insert().merge()).to.throwException(
          /^merge\(\) needs onConflict\(\) before it\.$/,
        );
      });

      it('onConflict() takes one ignore() or merge()', () => {
        expect(() => insert().onConflict('name').ignore().ignore()).to.throwException(
          /^onConflict\(\) takes one ignore\(\) or merge\(\), not ignore\(\) after another one\.$/,
        );
        expect(() => insert().onConflict('name').ignore().merge()).to.throwException(
          /not merge\(\) after another one/,
        );
        expect(() => insert().onConflict('name').merge().merge(['name'])).to.throwException(
          /not merge\(\) after another one/,
        );
      });

      it('onConflict() needs ignore() or merge() after it', () => {
        expect(() => insert().onConflict('name').toKnexQuery()).to.throwException(
          /^onConflict\(\) needs ignore\(\) or merge\(\) after it\.$/,
        );
      });

      it('one onConflict() with ignore() or merge() still builds', () => {
        expect(insert().onConflict(['name', 'email']).ignore().toKnexQuery().toString()).to.match(
          client === 'mysql2'
            ? /^insert ignore into/
            : /on conflict \(.name., .email.\) do nothing/,
        );
        expect(insert().onConflict('name').merge(['email']).toKnexQuery().toString()).to.match(
          client === 'mysql2' ? /on duplicate key update/ : /on conflict \(.name.\) do update set/,
        );
      });

      it('a cleared onConflict() can be added again', () => {
        const query = insert()
          .onConflict('name')
          .ignore()
          .clear(/^(onConflict|ignore)$/);

        expect(query.onConflict('email').ignore().toKnexQuery().toString()).to.match(
          client === 'mysql2' ? /^insert ignore into/ : /on conflict \(.email.\) do nothing/,
        );
      });
    });
  }
});
