const expect = require('expect.js');
const Knex = require('knex');
const { Model, ref } = require('../../../');

// `whereLike()`, the case sensitive LIKE. knex wrote it on MySQL and MariaDB
// with `COLLATE utf8_bin`, which both servers reject on a utf8mb4 connection,
// mysql2's default. On SQLite, knex wrote a LIKE, which ignores the case of
// ASCII letters there.
module.exports = (session) => {
  describe('whereLike()', () => {
    const knex = session.knex;
    const isMySql = session.isMySql();

    class Movie extends Model {
      static tableName = 'wl_movie';
    }

    before(async () => {
      await knex.schema.dropTableIfExists('wl_movie');
      await knex.schema.createTable('wl_movie', (table) => {
        table.integer('id').primary();
        table.string('title');
        table.string('pattern');
      });
      await knex('wl_movie').insert([
        { id: 1, title: 'Alice', pattern: 'A%' },
        { id: 2, title: 'alice', pattern: 'A%' },
        { id: 3, title: 'café' },
        { id: 4, title: 'Cafe' },
        { id: 5, title: 'a*b?[c]', pattern: 'a*b?[c]' },
        { id: 6, title: 'a*b?[c]x', pattern: 'A%' },
      ]);
    });

    after(async () => {
      await knex.schema.dropTableIfExists('wl_movie');
    });

    const ids = async (query) => (await query.orderBy('id')).map((it) => it.id);

    it('compares the case', async () => {
      expect(await ids(Movie.query(knex).whereLike('title', 'alice'))).to.eql([2]);
      expect(await ids(Movie.query(knex).whereLike('title', 'A%'))).to.eql([1]);
    });

    it('matches one character with _, also one of two bytes', async () => {
      expect(await ids(Movie.query(knex).whereLike('title', 'caf_'))).to.eql([3]);
    });

    it('orWhereLike(), a ref, a where() group and a subquery', async () => {
      expect(
        await ids(
          Movie.query(knex)
            .whereLike(ref('wl_movie.title'), 'Alice')
            .orWhereLike('title', 'Caf%')
            .orWhere((query) => query.whereLike('title', 'café')),
        ),
      ).to.eql([1, 3, 4]);

      expect(
        await ids(
          Movie.query(knex).whereIn('id', Movie.query().select('id').whereLike('title', 'alice')),
        ),
      ).to.eql([2]);
    });

    it('matches *, ? and [ of the pattern as themselves', async () => {
      expect(await ids(Movie.query(knex).whereLike('title', 'a*b?[c]'))).to.eql([5]);
      expect(await ids(Movie.query(knex).whereLike('title', 'a*b?[c]_'))).to.eql([6]);
      expect(await ids(Movie.query(knex).whereLike('title', 'a_b_[c]%'))).to.eql([5, 6]);
      expect(await ids(Movie.query(knex).whereLike('title', 'a*b?c'))).to.eql([]);
    });

    it('takes the pattern from a column', async () => {
      expect(await ids(Movie.query(knex).whereLike('title', ref('pattern')))).to.eql([1, 5]);
    });

    describe('on MySQL and MariaDB, with any connection charset and column charset', () => {
      for (const charset of ['UTF8MB4_UNICODE_CI', 'UTF8_GENERAL_CI', 'LATIN1_SWEDISH_CI']) {
        it(charset, async function () {
          if (!isMySql) {
            this.skip();
          }

          const config = knex.client.config;
          const other = Knex({ ...config, connection: { ...config.connection, charset } });

          try {
            await other.schema.dropTableIfExists('wl_latin');
            await other.raw(
              'create table wl_latin (id int primary key, title varchar(50) character set latin1)',
            );
            await other('wl_latin').insert([
              { id: 1, title: 'Alice' },
              { id: 2, title: 'alice' },
            ]);

            class Latin extends Model {
              static tableName = 'wl_latin';
            }

            expect(await ids(Movie.query(other).whereLike('title', 'alice'))).to.eql([2]);
            expect(await ids(Movie.query(other).whereLike('title', 'caf_'))).to.eql([3]);
            expect(await ids(Latin.query(other).whereLike('title', 'alice'))).to.eql([2]);
          } finally {
            await other.schema.dropTableIfExists('wl_latin');
            await other.destroy();
          }
        });
      }
    });
  });
};
