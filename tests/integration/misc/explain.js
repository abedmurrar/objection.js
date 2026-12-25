const expect = require('expect.js');
const { Model } = require('../../../');

// `explain()` resolves to the plan of a query.
module.exports = (session) => {
  describe('explain()', () => {
    const knex = session.knex;
    const isPostgres = session.isPostgres();
    const isSqlite = session.isSqlite();
    // MariaDB through mysql2 is a MySQL client, so the server says which it is.
    let isMySql = false;

    class Movie extends Model {
      static tableName = 'ex_movie';
    }

    before(async () => {
      if (session.isMySql()) {
        const [rows] = await knex.raw('select version() as version');
        isMySql = !/mariadb/i.test(rows[0].version);
      }

      await knex.schema.dropTableIfExists('ex_movie');
      await knex.schema.createTable('ex_movie', (table) => {
        table.integer('id').primary();
        table.integer('releaseYear').index('ex_movie_year');
      });
      await knex('ex_movie').insert([
        { id: 1, releaseYear: 1979 },
        { id: 2, releaseYear: 1986 },
      ]);
    });

    after(() => knex.schema.dropTableIfExists('ex_movie'));

    // The plan as one string, whatever the columns of the database's rows.
    const text = (rows) => JSON.stringify(rows);

    async function rejection(promise) {
      try {
        await promise;
      } catch (err) {
        return err.message;
      }

      throw new Error('expected a rejection');
    }

    it('resolves to the rows of the plan, with the values bound', async () => {
      const plan = await Movie.query(knex).where('releaseYear', 1979).explain();

      expect(plan).to.be.an('array');
      expect(plan.length).to.be.greaterThan(0);

      if (isPostgres) {
        expect(Object.keys(plan[0])).to.eql(['QUERY PLAN']);
      } else if (!isSqlite) {
        expect(plan[0].table).to.equal('ex_movie');
      }

      expect(text(plan)).to.contain('ex_movie');
    });

    it('a format of the database', async () => {
      if (isSqlite) {
        expect(await rejection(Movie.query(knex).explain({ format: 'json' }))).to.match(
          /EXPLAIN QUERY PLAN/,
        );
        return;
      }

      const format = isMySql ? 'tree' : 'json';
      const plan = await Movie.query(knex).where('releaseYear', 1979).explain({ format });

      expect(text(plan)).to.contain('ex_movie');
    });

    it('analyze runs the query, and only takes selects', async () => {
      expect(
        await rejection(Movie.query(knex).patch({ releaseYear: 1 }).explain({ analyze: true })),
      ).to.equal(
        'explain({ analyze: true }) runs the query, so it only takes selects, not writes.',
      );

      if (isSqlite) {
        return;
      }

      const plan = await Movie.query(knex).where('releaseYear', 1979).explain({ analyze: true });
      expect(text(plan)).to.match(/actual|r_rows/);
    });

    it('a write is explained, not run', async () => {
      await Movie.query(knex).patch({ releaseYear: 2000 }).where('id', 1).explain();
      await Movie.query(knex).delete().where('id', 2).explain();

      expect((await Movie.query(knex).orderBy('id')).map((movie) => movie.releaseYear)).to.eql([
        1979, 1986,
      ]);
    });

    it('in a transaction, and with an unknown format', async () => {
      await Movie.transaction(knex, async (trx) => {
        const plan = await Movie.query(trx).findById(1).explain();
        expect(plan.length).to.be.greaterThan(0);
      });

      expect(
        await rejection(Movie.query(knex).explain({ format: 'x; drop table ex_movie' })),
      ).to.match(isSqlite ? /EXPLAIN QUERY PLAN/ : /^explain\(\): the format on \w+ is one of /);
    });
  });
};
