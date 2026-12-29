const expect = require('expect.js');
const { Model } = require('../../../');

// `forceIndex()`, `useIndex()` and `ignoreIndex()` on MySQL and MariaDB.
module.exports = (session) => {
  describe('index hints', () => {
    const knex = session.knex;

    class Review extends Model {
      static tableName = 'ih_review';
    }

    class Movie extends Model {
      static tableName = 'ih_movie';

      static relationMappings = {
        reviews: {
          relation: Model.HasManyRelation,
          modelClass: Review,
          join: { from: 'ih_movie.id', to: 'ih_review.movieId' },
        },
      };
    }

    class CachedMovie extends Movie {
      static useSqlCache = true;
    }

    if (!session.isMySql()) {
      it('throw on other databases', () => {
        expect(() => Movie.query(knex).forceIndex('idx_year').toKnexQuery()).to.throwException(
          /^forceIndex\(\) is a MySQL and MariaDB index hint, and can't be used with /,
        );
      });

      return;
    }

    before(async () => {
      await knex.schema.dropTableIfExists('ih_review');
      await knex.schema.dropTableIfExists('ih_movie');
      await knex.schema.createTable('ih_movie', (table) => {
        table.integer('id').primary();
        table.string('title');
        table.integer('releaseYear').index('idx_year');
      });
      await knex.schema.createTable('ih_review', (table) => {
        table.integer('id').primary();
        table.integer('movieId');
        table.integer('stars');
      });
    });

    after(async () => {
      await knex.schema.dropTableIfExists('ih_review');
      await knex.schema.dropTableIfExists('ih_movie');
    });

    beforeEach(async () => {
      await knex('ih_review').delete();
      await knex('ih_movie').delete();
      await knex('ih_movie').insert([
        { id: 1, title: 'Alien', releaseYear: 1979 },
        { id: 2, title: 'Aliens', releaseYear: 1986 },
      ]);
      await knex('ih_review').insert([{ id: 10, movieId: 1, stars: 5 }]);
    });

    it('a select with forceIndex(), useIndex() or ignoreIndex() runs', async () => {
      expect(
        await Movie.query(knex).forceIndex('idx_year').where('releaseYear', 1979),
      ).to.have.length(1);
      expect(await Movie.query(knex).useIndex('idx_year', 'PRIMARY').orderBy('id')).to.have.length(
        2,
      );
      expect(
        await Movie.query(knex).ignoreIndex(['idx_year']).where('releaseYear', '>', 1980),
      ).to.have.length(1);
    });

    it('the hint reaches the database, which rejects an index the table lacks', async () => {
      let error = null;

      try {
        await Movie.query(knex).forceIndex('idx_missing');
      } catch (err) {
        error = err;
      }

      expect(error && error.message).to.match(/idx_missing/);
    });

    it('a hint in a subquery, also in a transaction', async () => {
      const recent = () => Movie.query().select('id').forceIndex('idx_year');

      await Model.transaction(knex, async (trx) => {
        for (const db of [knex, trx, knex]) {
          const query = Review.query(db).whereIn('movieId', recent().where('releaseYear', 1979));
          expect(query.toKnexQuery().toSQL().sql).to.contain(
            '(select `id` from `ih_movie` force index (`idx_year`) where',
          );
          expect((await query).map((review) => review.id)).to.eql([10]);
        }
      });

      const reviews = Review.query(knex).from(Review.query().forceIndex('idx_none').as('r'));
      let error = null;
      await reviews.catch((err) => {
        error = err;
      });
      expect(error && error.message).to.match(/idx_none/);
    });

    it("a join keeps the model's own columns", async () => {
      const movies = await Movie.query(knex)
        .forceIndex('idx_year')
        .joinRelated('reviews')
        .where('stars', 5);

      expect(movies.map((movie) => movie.id)).to.eql([1]);
      expect(movies[0].title).to.equal('Alien');
    });

    it('with an alias, in a patch, and in a page', async () => {
      const aliased = await Movie.query(knex)
        .alias('m')
        .forceIndex('idx_year')
        .where('m.releaseYear', 1986);
      expect(aliased.map((movie) => movie.id)).to.eql([2]);

      const patched = await Movie.query(knex)
        .forceIndex('idx_year')
        .patch({ title: 'Alien!' })
        .where('releaseYear', 1979);
      expect(patched).to.equal(1);

      const page = await Movie.query(knex).useIndex('idx_year').orderBy('releaseYear').page(0, 1);
      expect(page.total).to.equal(2);
      expect(page.results[0].title).to.equal('Alien!');
    });

    it('the root query of withGraphFetched() and a model with useSqlCache', async () => {
      const movie = await Movie.query(knex)
        .forceIndex('PRIMARY')
        .findById(1)
        .withGraphFetched('reviews');
      expect(movie.reviews).to.have.length(1);

      for (let i = 0; i < 2; ++i) {
        const found = await CachedMovie.query(knex).forceIndex('idx_year').findById(2);
        expect(found.title).to.equal('Aliens');
      }
    });

    it('a delete or an insert throws', () => {
      expect(() =>
        Movie.query(knex).forceIndex('idx_year').delete().toKnexQuery(),
      ).to.throwException(/^forceIndex\(\) works in selects, updates and patches\./);
      expect(() =>
        Movie.query(knex).useIndex('idx_year').insert({ id: 3 }).toKnexQuery(),
      ).to.throwException(/^useIndex\(\) works in selects, updates and patches\./);
    });
  });
};
