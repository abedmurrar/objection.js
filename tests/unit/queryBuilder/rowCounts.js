const expect = require('expect.js');
const Knex = require('knex');
const { Model, raw } = require('../../../');

// A limit or an offset that knex can't read is left out of the query, with
// only a warning, so `page(req.query.page, 20)` with 'abc' read every row.
describe('limit(), offset(), page() and range() with a value that is no count', () => {
  const knex = Knex({ client: 'mysql2' });

  class Movie extends Model {
    static tableName = 'movies';
  }

  const sql = (query) => query.toKnexQuery().toSQL().toNative();

  it('throw where knex would leave the limit out', () => {
    const cases = [
      [
        () => Movie.query(knex).limit('abc'),
        /^limit\(\): the limit must be a non-negative integer, got abc\.$/,
      ],
      [() => Movie.query(knex).limit(NaN), /got NaN\.$/],
      [() => Movie.query(knex).limit(Infinity), /got Infinity\.$/],
      [() => Movie.query(knex).limit(-1), /got -1\.$/],
      [() => Movie.query(knex).limit(true), /got true\.$/],
      [() => Movie.query(knex).limit({}), /got \[object Object\]\.$/],
      [
        () => Movie.query(knex).offset('abc'),
        /^offset\(\): the offset must be a non-negative integer, got abc\.$/,
      ],
      [() => Movie.query(knex).offset(-1), /got -1\.$/],
      [() => Movie.query(knex).offset({}), /got \[object Object\]\.$/],
      [() => Movie.query(knex).offset({ toSQL: 'x', isRawInstance: true }), /non-negative integer/],
      [() => Movie.query(knex).offset([]), /non-negative integer/],
      [() => Movie.query(knex).offset([20]), /got 20\.$/],
      [
        () => Movie.query(knex).page('abc', 20),
        /^page\(\): the page and the page size must be non-negative integers, got abc and 20\.$/,
      ],
      [() => Movie.query(knex).page(1, 'abc'), /got 1 and abc\.$/],
      [() => Movie.query(knex).page(-1, 20), /got -1 and 20\.$/],
      [() => Movie.query(knex).page(undefined, 20), /got undefined and 20\.$/],
      [
        () => Movie.query(knex).range('abc', 9),
        /^range\(\): start and end must be integers with 0 <= start <= end \+ 1, got abc and 9\.$/,
      ],
      [() => Movie.query(knex).range(5, 3), /got 5 and 3\.$/],
      [() => Movie.query(knex).range(0, Infinity), /got 0 and Infinity\.$/],
    ];

    for (const [build, message] of cases) {
      expect(build).to.throwException(message);
    }
  });

  it('offset() takes a raw and a query', () => {
    for (const offset of [raw('1 + 1'), knex.raw('1 + 1')]) {
      expect(sql(Movie.query(knex).limit(1).offset(offset)).sql).to.match(
        /limit \? offset 1 \+ 1$/,
      );
    }

    for (const offset of [Movie.query(knex).count(), knex('movies').count()]) {
      expect(sql(Movie.query(knex).limit(1).offset(offset)).sql).to.match(
        /limit \? offset \(select count\(\*\).* from `movies`\)$/,
      );
    }
  });

  it('take what knex reads, as before', () => {
    expect(sql(Movie.query(knex).limit(10)).bindings).to.eql([10]);
    expect(sql(Movie.query(knex).limit('10')).bindings).to.eql([10]);
    // knex reads the number at the start, and binds it.
    expect(sql(Movie.query(knex).limit(2.7)).bindings).to.eql([2]);
    expect(sql(Movie.query(knex).limit(0)).sql).to.match(/limit \?$/);
    expect(sql(Movie.query(knex).offset(null)).sql).to.equal('select `movies`.* from `movies`');
    // Query strings are strings.
    expect(sql(Movie.query(knex).page('2', '10')).bindings).to.eql([10, 20]);
    expect(sql(Movie.query(knex).page(0, 10)).bindings).to.eql([10]);
    expect(sql(Movie.query(knex).range(5, 4)).bindings).to.eql([0, 5]);
  });
});
