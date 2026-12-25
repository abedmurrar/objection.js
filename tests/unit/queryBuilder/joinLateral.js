const Knex = require('knex');
const expect = require('expect.js');
const { Model, raw } = require('../../../');

describe('joinLateral() and leftJoinLateral()', () => {
  class Review extends Model {
    static tableName = 'reviews';
  }

  class Movie extends Model {
    static tableName = 'movies';
  }

  const mysql = Knex({ client: 'mysql2' });
  const pg = Knex({ client: 'pg' });
  const best = () =>
    Review.query()
      .select('stars')
      .whereColumn('reviews.movieId', 'movies.id')
      .where('stars', '>', 1)
      .limit(2)
      .as('best');

  it('compiles to a lateral join on true, with the bindings in order', () => {
    const { sql, bindings } = Movie.query(mysql)
      .joinLateral(best())
      .where('movies.id', 7)
      .toKnexQuery()
      .toSQL();

    expect(sql).to.equal(
      'select `movies`.* from `movies` inner join lateral (select `stars` from `reviews` where `reviews`.`movieId` = `movies`.`id` and `stars` > ? limit ?) as `best` on true where `movies`.`id` = ?',
    );
    expect(bindings).to.eql([1, 2, 7]);
  });

  it('leftJoinLateral() with a condition', () => {
    const { sql, bindings } = Movie.query(pg)
      .leftJoinLateral(best(), (join) => join.on('best.stars', '>', raw('?', [3])))
      .toKnexQuery()
      .toSQL();

    expect(sql).to.contain('left join lateral (select "stars" from "reviews"');
    expect(sql).to.contain(') as "best" on "best"."stars" > ?');
    expect(bindings).to.eql([1, 2, 3]);
  });

  it('throws without an alias, with a condition that is no function, and on SQLite', () => {
    expect(() => Movie.query(mysql).joinLateral(Review.query())).to.throwException(
      /takes a subquery with an alias/,
    );
    expect(() => Movie.query(mysql).joinLateral(best(), 'best.id')).to.throwException(
      /the condition is a function/,
    );
    expect(() =>
      Movie.query(Knex({ client: 'sqlite3', useNullAsDefault: true }))
        .joinLateral(best())
        .toKnexQuery(),
    ).to.throwException(
      /^joinLateral\(\) works on MySQL 8\.0\.14\+ and PostgreSQL\. sqlite3 has no LATERAL\.$/,
    );
  });
});
