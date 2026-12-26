const expect = require('expect.js');
const Knex = require('knex');
const { Model } = require('../../../');

// knex writes the `group by` and `having` of a query after its unions, where
// they belong to the last query of the union.
describe('group by and having of a query with unions', () => {
  class Movie extends Model {
    static tableName = 'movies';
  }

  const sql = (query) => query.toKnexQuery().toSQL();

  for (const client of ['mysql2', 'pg', 'sqlite3']) {
    describe(client, () => {
      const knex = Knex({ client, useNullAsDefault: true });
      const q = (identifier) => (client === 'pg' ? `"${identifier}"` : `\`${identifier}\``);

      it('writes them with the first query, before the unions, in the order of their bindings', () => {
        const query = Movie.query(knex)
          .select('studioId')
          .count('* as movies')
          .where('releaseYear', '>', 1990)
          .groupBy('studioId')
          .having('movies', '>', 1)
          .unionAll(Movie.query().select('directorId', 'id').where('id', 7))
          .orderBy('studioId')
          .limit(5);

        expect(sql(query).sql).to.equal(
          `select ${q('studioId')}, count(*) as ${q('movies')} from ${q('movies')} where ${q('releaseYear')} > ? group by ${q('studioId')} having ${q('movies')} > ? union all select ${q('directorId')}, ${q('id')} from ${q('movies')} where ${q('id')} = ? order by ${q('studioId')} asc limit ?`,
        );
        expect(sql(query).bindings).to.eql([1990, 1, 7, 5]);
      });

      it('writes them inside the parentheses of a wrapped first query', () => {
        const query = Movie.query(knex)
          .select('studioId')
          .groupBy('studioId')
          .union(Movie.query().select('directorId').groupBy('directorId'), true);

        expect(sql(query).sql).to.equal(
          `(select ${q('studioId')} from ${q('movies')} group by ${q('studioId')}) union (select ${q('directorId')} from ${q('movies')} group by ${q('directorId')})`,
        );
      });

      it('does the same for intersect() and except(), and after a with()', () => {
        for (const method of ['intersect', 'except']) {
          const query = Movie.query(knex)
            .with('recent', Movie.query().where('releaseYear', '>', 2000))
            .select('studioId')
            .from('recent')
            .groupBy('studioId')
            [method](Movie.query().select('studioId'));

          expect(sql(query).sql).to.equal(
            `with ${q('recent')} as (select ${q('movies')}.* from ${q('movies')} where ${q('releaseYear')} > ?) select ${q('studioId')} from ${q('recent')} group by ${q('studioId')} ${method} select ${q('studioId')} from ${q('movies')}`,
          );
          expect(sql(query).bindings).to.eql([2000]);
        }
      });

      it("keeps knex's SQL for a union without a group or a having", () => {
        const query = Movie.query(knex)
          .select('title')
          .where('id', 1)
          .unionAll(Movie.query().select('title').where('id', 2))
          .orderBy('title')
          .limit(2);

        const plain = knex('movies')
          .select('title')
          .where('id', 1)
          .unionAll(knex('movies').select('title').where('id', 2))
          .orderBy('title')
          .limit(2);

        expect(sql(query).sql).to.equal(plain.toSQL().sql);
        expect(sql(query).bindings).to.eql(plain.toSQL().bindings);
      });
    });
  }
});
