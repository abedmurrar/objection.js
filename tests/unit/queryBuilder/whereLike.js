const expect = require('expect.js');
const Knex = require('knex');
const { Model, ref, raw } = require('../../../');

// knex writes whereLike() on MySQL and MariaDB with `COLLATE utf8_bin`, which
// a utf8mb4 connection rejects.
describe('whereLike() on MySQL and MariaDB', () => {
  class Movie extends Model {
    static tableName = 'movies';
  }

  const sql = (knex, query) => query.toKnexQuery().toSQL().toNative();
  const LIKE = 'like convert(? using utf8mb4) collate utf8mb4_bin';

  it('converts the pattern to utf8mb4 and compares it in its binary collation', () => {
    const mysql = Knex({ client: 'mysql2' });

    expect(
      sql(
        mysql,
        Movie.query(mysql)
          .whereLike('movies.title', 'A%')
          .andWhereLike(ref('title'), raw('?', 'b'))
          .orWhereLike('title', 'c_'),
      ),
    ).to.eql({
      sql: `select \`movies\`.* from \`movies\` where \`movies\`.\`title\` ${LIKE} and \`title\` like convert(? using utf8mb4) collate utf8mb4_bin or \`title\` ${LIKE}`,
      bindings: ['A%', 'b', 'c_'],
    });
  });

  it('keeps knex SQL on postgres', () => {
    const pg = Knex({ client: 'pg' });

    expect(sql(pg, Movie.query(pg).whereLike('title', 'A%')).sql).to.equal(
      'select "movies".* from "movies" where "title" like $1',
    );
  });

  it('is a GLOB on SQLite, with the pattern turned into a GLOB pattern', () => {
    const sqlite = Knex({ client: 'sqlite3', useNullAsDefault: true });

    expect(sql(sqlite, Movie.query(sqlite).where('id', 1).orWhereLike('title', 'A%_*?[]x'))).to.eql(
      {
        sql: 'select `movies`.* from `movies` where `id` = ? or `title` glob ?',
        bindings: [1, 'A*?[*][?][[]]x'],
      },
    );
  });

  it('is still the whereLike operation', () => {
    const query = Movie.query().whereLike('title', 'A%');
    expect(query.has('whereLike')).to.be(true);
  });
});
