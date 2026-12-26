const Knex = require('knex');
const expect = require('expect.js');
const { Model } = require('../../../');

// A find without a select selects `table.*`. knex reads the selected columns
// for selects only, so a write doesn't get them.
describe('the default select', () => {
  class Movie extends Model {
    static tableName = 'movies';
  }

  class Review extends Model {
    static tableName = 'reviews';
  }

  const columns = (query) =>
    query.toKnexQuery()._statements.filter((it) => it.grouping === 'columns').length;

  for (const client of ['mysql2', 'pg', 'sqlite3']) {
    const knex = Knex({ client, useNullAsDefault: true });
    const sql = (query) => query.toKnexQuery().toSQL().sql.replace(/`/g, '"');

    it(`is only in finds on ${client}`, () => {
      expect(columns(Movie.query(knex))).to.equal(1);
      expect(columns(Movie.query(knex).findById(1))).to.equal(1);
      expect(columns(Movie.query(knex).insert({ title: 'a' }))).to.equal(0);
      expect(columns(Movie.query(knex).patch({ title: 'a' }).where('id', 1))).to.equal(0);
      expect(columns(Movie.query(knex).deleteById(1))).to.equal(0);
    });

    it(`doesn't change the SQL of a write on ${client}`, () => {
      expect(sql(Movie.query(knex))).to.equal('select "movies".* from "movies"');
      expect(sql(Movie.query(knex).patch({ title: 'a' }).where('id', 1))).to.equal(
        'update "movies" set "title" = ? where "id" = ?',
      );
      expect(sql(Movie.query(knex).deleteById(1))).to.equal(
        'delete from "movies" where "movies"."id" = ?',
      );
    });

    it(`is in the find of a subquery of a write on ${client}`, () => {
      const query = Movie.query(knex).delete().whereExists(Review.query(knex).where('text', 'a'));

      expect(sql(query)).to.equal(
        'delete from "movies" where exists (select "reviews".* from "reviews" where "text" = ?)',
      );
    });
  }
});
