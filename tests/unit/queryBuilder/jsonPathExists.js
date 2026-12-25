const Knex = require('knex');
const expect = require('expect.js');
const { Model, ref } = require('../../../');

describe('whereJsonPathExists()', () => {
  class Movie extends Model {
    static tableName = 'movies';
  }

  const sql = (client, build) => {
    const { sql, bindings } = build(Movie.query(Knex({ client, useNullAsDefault: true })))
      .toKnexQuery()
      .toSQL()
      .toNative();
    return [sql, bindings];
  };

  it('is each database own test, with the path bound', () => {
    const build = (query) =>
      query.whereJsonPathExists('data', '$.a').orWhereJsonPathExists(ref('movies.data'), '$.b');

    expect(sql('pg', build)).to.eql([
      'select "movies".* from "movies" where ("data")::jsonb @? $1::jsonpath or ("movies"."data")::jsonb @? $2::jsonpath',
      ['$.a', '$.b'],
    ]);
    expect(sql('mysql2', build)).to.eql([
      "select `movies`.* from `movies` where json_contains_path(`data`, 'one', ?) or json_contains_path(`movies`.`data`, 'one', ?)",
      ['$.a', '$.b'],
    ]);
    expect(sql('sqlite3', build)).to.eql([
      'select `movies`.* from `movies` where json_type(`data`, ?) is not null or json_type(`movies`.`data`, ?) is not null',
      ['$.a', '$.b'],
    ]);
  });

  it('throws without a path and on other databases', () => {
    expect(() => Movie.query().whereJsonPathExists('data')).to.throwException(
      /^whereJsonPathExists\(\) takes a column and a JSON path/,
    );
    expect(() => Movie.query().whereJsonPathExists('data', ' ')).to.throwException(
      /takes a column and a JSON path/,
    );
    expect(() =>
      sql('mssql', (query) => query.whereJsonPathExists('data', '$.a')),
    ).to.throwException(/not mssql/);
  });
});
