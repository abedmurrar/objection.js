const Knex = require('knex');
const expect = require('expect.js');
const { Model } = require('../../../');

// knex 3.3 writes `hintComment()` only in selects (knex#6640).
describe('hintComment() in writes', () => {
  class Movie extends Model {
    static tableName = 'movies';
  }

  const mysql = Knex({ client: 'mysql2' });
  const pg = Knex({ client: 'pg' });
  const sql = (query) => query.toKnexQuery().toString();

  it('goes after the first keyword of an update, a delete and an insert', () => {
    expect(
      sql(Movie.query(mysql).hintComment('NO_ICP(movies)').patch({ title: 'a' }).where('id', 1)),
    ).to.equal("update /*+ NO_ICP(movies) */ `movies` set `title` = 'a' where `id` = 1");
    expect(sql(Movie.query(mysql).hintComment('NO_ICP(movies)').delete().where('id', 1))).to.equal(
      'delete /*+ NO_ICP(movies) */ from `movies` where `id` = 1',
    );
    expect(sql(Movie.query(pg).hintComment('X').insert({ title: 'a' }))).to.equal(
      'insert /*+ X */ into "movies" ("title") values (\'a\') returning "id"',
    );
  });

  it('after knex comments, once for several hintComment() calls', () => {
    expect(
      sql(
        Movie.query(mysql)
          .comment('job')
          .hintComment('A(movies)')
          .hintComment('B(movies)')
          .delete(),
      ),
    ).to.equal('/* job */ delete /*+ A(movies) B(movies) */ from `movies`');
  });

  it('a select is as knex writes it, and a write without hints is unchanged', () => {
    expect(sql(Movie.query(mysql).hintComment('NO_ICP(movies)').where('id', 1))).to.equal(
      'select /*+ NO_ICP(movies) */ `movies`.* from `movies` where `id` = 1',
    );
    expect(sql(Movie.query(mysql).patch({ title: 'a' }))).to.equal(
      "update `movies` set `title` = 'a'",
    );
  });
});
