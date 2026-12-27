const expect = require('expect.js');
const { Model, ref } = require('../../../');

// `whereJsonPathExists(column, path)`, and `whereJsonPath()` with null.
module.exports = (session) => {
  describe('whereJsonPathExists()', () => {
    const knex = session.knex;
    const isPostgres = session.isPostgres();

    class Movie extends Model {
      static tableName = 'jp_movie';
    }

    before(async () => {
      await knex.schema.dropTableIfExists('jp_movie');
      await knex.schema.createTable('jp_movie', (table) => {
        table.integer('id').primary();
        // jsonb on postgres, json on MySQL, text on SQLite.
        table.jsonb('data');
      });
      await knex('jp_movie').insert(
        [
          { id: 1, data: { tags: ['horror', 'space'], studio: { city: 'London' } } },
          { id: 2, data: { tags: [], studio: { city: null } } },
          { id: 3, data: { title: 'Heat' } },
        ].map((row) => ({ ...row, data: JSON.stringify(row.data) })),
      );
    });

    after(() => knex.schema.dropTableIfExists('jp_movie'));

    const ids = (query) => query.orderBy('id').then((rows) => rows.map((row) => row.id));

    it('finds the rows with a value at the path, null included', async () => {
      expect(await ids(Movie.query(knex).whereJsonPathExists('data', '$.studio.city'))).to.eql([
        1, 2,
      ]);
      expect(await ids(Movie.query(knex).whereJsonPathExists('data', '$.tags[0]'))).to.eql([1]);
      expect(
        await ids(Movie.query(knex).whereJsonPathExists(ref('jp_movie.data'), '$.title')),
      ).to.eql([3]);
    });

    it('orWhereJsonPathExists(), and in whereNot()', async () => {
      expect(
        await ids(Movie.query(knex).where('id', 3).orWhereJsonPathExists('data', '$.tags[1]')),
      ).to.eql([1, 3]);
      expect(
        await ids(
          Movie.query(knex).whereNot((query) => query.whereJsonPathExists('data', '$.tags')),
        ),
      ).to.eql([3]);
    });

    it('a jsonpath filter on PostgreSQL', async function () {
      if (!isPostgres) this.skip();

      expect(
        await ids(Movie.query(knex).whereJsonPathExists('data', '$.tags[*] ? (@ == "space")')),
      ).to.eql([1]);
    });

    it('whereJsonPath() with null finds JSON null and no value', async () => {
      const where = (operator) =>
        ids(Movie.query(knex).whereJsonPath('data', '$.studio.city', operator, null));

      expect(await where('=')).to.eql([2, 3]);
      expect(await where('is')).to.eql([2, 3]);
      expect(await where('!=')).to.eql([1]);
      expect(await where('is not')).to.eql([1]);
      // A list and an object are values.
      expect(await ids(Movie.query(knex).whereJsonPath('data', '$.tags', '=', null))).to.eql([3]);
      expect(
        await ids(Movie.query(knex).where('id', 1).orWhereJsonPath('data', '$.studio', '=', null)),
      ).to.eql([1, 3]);
    });

    it("a path with a quote is bound, so it can't change the SQL", async () => {
      // PostgreSQL and MySQL reject it as a path, MariaDB and SQLite find nothing.
      let found;

      try {
        found = await ids(Movie.query(knex).whereJsonPathExists('data', "$.x') or ('1'='1"));
      } catch (err) {
        expect(err.message).to.match(/json ?path/i);
        return;
      }

      expect(found).to.eql([]);
    });
  });
};
