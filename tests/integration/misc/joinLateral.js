const expect = require('expect.js');
const { Model } = require('../../../');

// `joinLateral()` and `leftJoinLateral()`, on MySQL 8.0.14+ and PostgreSQL.
module.exports = (session) => {
  describe('joinLateral() and leftJoinLateral()', () => {
    const knex = session.knex;

    class Review extends Model {
      static tableName = 'jl_review';
    }

    class Movie extends Model {
      static tableName = 'jl_movie';
    }

    // The two best reviews of each movie, by the movie of the outer row.
    const best = () =>
      Review.query()
        .select('stars')
        .whereColumn('jl_review.movieId', 'jl_movie.id')
        .orderBy('stars', 'desc')
        .limit(2)
        .as('best');

    let hasLateral = session.isPostgres();

    before(async () => {
      if (session.isMySql()) {
        const [rows] = await knex.raw('select version() as version');
        hasLateral = !/mariadb/i.test(rows[0].version);
      }

      await knex.schema.dropTableIfExists('jl_review');
      await knex.schema.dropTableIfExists('jl_movie');
      await knex.schema.createTable('jl_movie', (table) => {
        table.integer('id').primary();
        table.string('title');
      });
      await knex.schema.createTable('jl_review', (table) => {
        table.integer('id').primary();
        table.integer('movieId');
        table.integer('stars');
      });
      await knex('jl_movie').insert([
        { id: 1, title: 'Alien' },
        { id: 2, title: 'Aliens' },
        { id: 3, title: 'Alien 3' },
      ]);
      await knex('jl_review').insert([
        { id: 1, movieId: 1, stars: 5 },
        { id: 2, movieId: 1, stars: 3 },
        { id: 3, movieId: 1, stars: 4 },
        { id: 4, movieId: 2, stars: 2 },
      ]);
    });

    after(async () => {
      await knex.schema.dropTableIfExists('jl_review');
      await knex.schema.dropTableIfExists('jl_movie');
    });

    const pairs = (rows) => rows.map((row) => `${row.title}:${row.stars}`);

    it('joinLateral() joins the rows of the subquery for each row', async function () {
      if (!hasLateral) {
        let error = null;

        try {
          await Movie.query(knex).joinLateral(best());
        } catch (err) {
          error = err;
        }

        expect(error && error.message).to.match(/LATERAL|syntax/i);
        return;
      }

      const rows = await Movie.query(knex)
        .select('jl_movie.title', 'best.stars')
        .joinLateral(best())
        .orderBy(['jl_movie.id', { column: 'best.stars', order: 'desc' }]);

      expect(pairs(rows)).to.eql(['Alien:5', 'Alien:4', 'Aliens:2']);
    });

    it('leftJoinLateral() keeps the rows that the subquery has nothing for', async function () {
      if (!hasLateral) this.skip();

      const rows = await Movie.query(knex)
        .select('jl_movie.title', 'best.stars')
        .leftJoinLateral(best())
        .orderBy(['jl_movie.id', { column: 'best.stars', order: 'desc' }]);

      expect(pairs(rows)).to.eql(['Alien:5', 'Alien:4', 'Aliens:2', 'Alien 3:null']);
    });

    it('a condition in a callback, and values bound in order', async function () {
      if (!hasLateral) this.skip();

      const rows = await Movie.query(knex)
        .select('jl_movie.title', 'best.stars')
        .where('jl_movie.id', '<', 3)
        .joinLateral(best(), (join) => join.on('best.stars', '>', knex.raw('?', [3])))
        .orderBy('jl_movie.id');

      expect(pairs(rows)).to.eql(['Alien:5', 'Alien:4']);
    });

    it('a patch and a delete change the joined rows', async function () {
      if (!hasLateral) this.skip();

      const titles = async () => (await knex('jl_movie').orderBy('id')).map((row) => row.title);
      const atLeast = (stars) => (join) => join.on('best.stars', '>=', knex.raw('?', [stars]));

      expect(
        await Movie.query(knex).patch({ title: 'New' }).joinLateral(best(), atLeast(5)),
      ).to.equal(1);
      expect(await titles()).to.eql(['New', 'Aliens', 'Alien 3']);

      const limited = Movie.query(knex).patch({ title: 'Last' }).joinLateral(best());
      expect(await limited.orderBy('jl_movie.id', 'desc').limit(1)).to.equal(1);
      expect(await titles()).to.eql(['New', 'Last', 'Alien 3']);

      expect(await Movie.query(knex).delete().joinLateral(best())).to.equal(2);
      expect(await titles()).to.eql(['Alien 3']);
    });
  });
};
