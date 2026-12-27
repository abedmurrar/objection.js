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

describe('whereJsonPath() with null', () => {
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

  it('tests for null, with the path bound', () => {
    const build = (query) =>
      query
        .whereJsonPath('data', '$.a', '=', null)
        .orWhereJsonPath(ref('movies.data'), '$.b', 'IS NOT', null);

    expect(sql('pg', build)).to.eql([
      `select "movies".* from "movies" where jsonb_path_query_first(("data")::jsonb, $1::jsonpath) #>> '{}' is null or jsonb_path_query_first(("movies"."data")::jsonb, $2::jsonpath) #>> '{}' is not null`,
      ['$.a', '$.b'],
    ]);
    expect(sql('mysql2', build)).to.eql([
      "select `movies`.* from `movies` where coalesce(json_type(json_extract(`data`, ?)), 'NULL') = 'NULL' or coalesce(json_type(json_extract(`movies`.`data`, ?)), 'NULL') <> 'NULL'",
      ['$.a', '$.b'],
    ]);
    expect(sql('sqlite3', build)).to.eql([
      'select `movies`.* from `movies` where json_extract(`data`, ?) is null or json_extract(`movies`.`data`, ?) is not null',
      ['$.a', '$.b'],
    ]);
  });

  it('takes the operators of null tests, and leaves the other queries to knex', () => {
    const where = (operator, value) =>
      sql('sqlite3', (query) => query.whereJsonPath('data', '$.a', operator, value))[0].replace(
        /^.* where /,
        '',
      );

    for (const operator of ['=', 'is', 'IS', ' is ']) {
      expect(where(operator, null)).to.equal('json_extract(`data`, ?) is null');
    }

    for (const operator of ['!=', '<>', 'is not', 'Is Not']) {
      expect(where(operator, null)).to.equal('json_extract(`data`, ?) is not null');
    }

    expect(where('=', 1)).to.equal('json_extract(`data`, ?) = ?');
    expect(where('>', null)).to.match(/^json_extract\(`data`, \?\) > /);
  });
});
