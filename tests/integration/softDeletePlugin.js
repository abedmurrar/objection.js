const expect = require('expect.js');
const { Model } = require('../../');
const softDelete = require('../../packages/objection-soft-delete');

// The soft delete plugin in packages/objection-soft-delete.
module.exports = (session) => {
  describe('the soft delete plugin', () => {
    const knex = session.knex;

    class BaseQueryBuilder extends Model.QueryBuilder {
      highScores() {
        return this.where('score', '>=', 8);
      }
    }

    class BaseModel extends Model {
      static QueryBuilder = BaseQueryBuilder;
    }

    class Review extends softDelete()(BaseModel) {
      static tableName = 'sd_reviews';

      static jsonSchema = {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          movieId: { type: ['integer', 'null'] },
          score: { type: 'integer' },
          // A string, as a client sends it: the plugin writes the database's
          // time, which isn't validated.
          deletedAt: { type: ['string', 'null'], format: 'date-time' },
        },
      };

      static relationMappings = () => ({
        movie: {
          relation: Model.BelongsToOneRelation,
          modelClass: Movie,
          join: { from: 'sd_reviews.movieId', to: 'sd_movies.id' },
        },
      });
    }

    class Movie extends softDelete({ column: 'removedAt' })(Model) {
      static tableName = 'sd_movies';

      static get relationMappings() {
        return {
          reviews: {
            relation: Model.HasManyRelation,
            modelClass: Review,
            join: { from: 'sd_movies.id', to: 'sd_reviews.movieId' },
          },
        };
      }
    }

    before(async () => {
      Review.knex(knex);
      Movie.knex(knex);

      await knex.schema.dropTableIfExists('sd_reviews');
      await knex.schema.dropTableIfExists('sd_movies');
      await knex.schema.createTable('sd_movies', (table) => {
        table.integer('id').primary();
        table.string('title');
        table.timestamp('removedAt').nullable();
      });
      await knex.schema.createTable('sd_reviews', (table) => {
        table.integer('id').primary();
        table.integer('movieId');
        table.integer('score');
        table.timestamp('deletedAt').nullable();
      });
    });

    beforeEach(async () => {
      await knex('sd_reviews').delete();
      await knex('sd_movies').delete();
      await knex('sd_movies').insert([
        { id: 1, title: 'The Long Night' },
        { id: 2, title: 'Northern Lights' },
      ]);
      await knex('sd_reviews').insert([
        { id: 1, movieId: 1, score: 9 },
        { id: 2, movieId: 1, score: 7 },
        { id: 3, movieId: 2, score: 8 },
      ]);
    });

    after(async () => {
      await knex.schema.dropTableIfExists('sd_reviews');
      await knex.schema.dropTableIfExists('sd_movies');
    });

    const ids = (rows) => rows.map((row) => row.id).sort();
    const deletedAt = async (id) => (await knex('sd_reviews').where('id', id).first()).deletedAt;

    it('delete() sets the column and finds leave the row out', async () => {
      const count = await Review.query().deleteById(1);

      expect(count).to.equal(1);
      expect(await deletedAt(1)).to.be.ok();
      expect(await Review.query().findById(1)).to.equal(undefined);
      expect(ids(await Review.query())).to.eql([2, 3]);
      expect(await Review.query().resultSize()).to.equal(2);
    });

    it('orWhere() of a find should not bring back the deleted rows', async () => {
      await Review.query().deleteById(2);

      // `deletedAt is null and score = 9 or score = 7` would find row 2.
      expect(ids(await Review.query().where('score', 9).orWhere('score', 7))).to.eql([1]);
      expect(ids(await Review.query().where('score', 9).orWhere('score', 7).withDeleted())).to.eql([
        1, 2,
      ]);
      expect(ids(await Review.query().where('score', 9).orWhere('score', 7).onlyDeleted())).to.eql([
        2,
      ]);

      const movie = await Movie.query().findById(1);
      expect(
        ids(await movie.$relatedQuery('reviews').where('score', 9).orWhere('score', 7)),
      ).to.eql([1]);
    });

    it('withDeleted() and onlyDeleted()', async () => {
      await Review.query().deleteById(1);

      expect(ids(await Review.query().withDeleted())).to.eql([1, 2, 3]);
      expect(ids(await Review.query().onlyDeleted())).to.eql([1]);
      expect((await Review.query().withDeleted().findById(1)).score).to.equal(9);
    });

    it('withDeleted() is kept by page() and resultSize()', async () => {
      await Review.query().deleteById(1);

      const page = await Review.query().withDeleted().orderBy('id').page(0, 2);
      expect(page.total).to.equal(3);
      expect(ids(page.results)).to.eql([1, 2]);
      expect(await Review.query().withDeleted().resultSize()).to.equal(3);
    });

    it('deleting a deleted row keeps its date', async () => {
      await knex('sd_reviews')
        .where('id', 1)
        .update({ deletedAt: new Date('2020-01-01T00:00:00Z') });
      const before = await deletedAt(1);

      const count = await Review.query().deleteById(1);

      expect(count).to.equal(0);
      expect(String(await deletedAt(1))).to.equal(String(before));
    });

    it('restore() clears the column', async () => {
      await Review.query().deleteById(1);
      const count = await Review.query().findById(1).restore();

      expect(count).to.equal(1);
      expect(await deletedAt(1)).to.equal(null);
      expect((await Review.query().findById(1)).score).to.equal(9);
    });

    it('restore() counts only the deleted rows that it restores', async () => {
      await Review.query().deleteById(1);

      // Reviews 2 and 3 were never deleted.
      expect(await Review.query().restore()).to.equal(1);
      expect(await Review.query().findById(2).restore()).to.equal(0);
      expect(await Review.query().findById(1).restore()).to.equal(0);
      expect(await Review.query().onlyDeleted().findById(1).restore()).to.equal(0);
      expect(ids(await Review.query())).to.eql([1, 2, 3]);
    });

    it('a delete with orWhere() keeps the date of the deleted rows', async () => {
      await knex('sd_reviews')
        .where('id', 1)
        .update({ deletedAt: new Date('2020-01-01T00:00:00Z') });
      const before = await deletedAt(1);

      // `score = 9 or score = 7 and deletedAt is null` matches row 1.
      expect(await Review.query().delete().where('score', 9).orWhere('score', 7)).to.equal(1);
      expect(String(await deletedAt(1))).to.equal(String(before));
      expect(ids(await Review.query())).to.eql([3]);
    });

    it('withDeleted() of an unrelate and of a write with a limit', async () => {
      await Movie.query().deleteById(1);
      const unrelate = () =>
        Review.relatedQuery('movie').for(1).unrelate().where('title', 'The Long Night');

      expect(await unrelate()).to.equal(0);
      expect(await unrelate().withDeleted()).to.equal(1);

      await Review.query().deleteById(1);
      await Review.query().withDeleted().patch({ score: 1 }).orderBy('id').limit(1);
      expect((await Review.query().withDeleted().findById(1)).score).to.equal(1);
      expect((await Review.query().findById(2)).score).to.equal(7);
    });

    it('onlyDeleted() also limits the writes to the deleted rows', async () => {
      await Review.query().deleteById(1);

      expect(await Review.query().onlyDeleted().patch({ score: 1 })).to.equal(1);
      expect((await Review.query().orderBy('id')).map((review) => review.score)).to.eql([7, 8]);
      expect(await Review.query().onlyDeleted().delete()).to.equal(0);
      expect(ids(await Review.query())).to.eql([2, 3]);
      expect(await Review.query().onlyDeleted().hardDelete()).to.equal(1);
      expect(ids(await knex('sd_reviews'))).to.eql([2, 3]);
    });

    it('restore() and onlyDeleted() with a limit, an order and a join', async () => {
      await Review.query().delete();

      expect(await Review.query().orderBy('id', 'desc').limit(1).restore()).to.equal(1);
      expect(ids(await Review.query())).to.eql([3]);
      expect(await Review.query().onlyDeleted().hardDelete().orderBy('id').limit(1)).to.equal(1);
      expect(ids(await knex('sd_reviews'))).to.eql([2, 3]);
    });

    it('restore() and onlyDeleted() with a join', async () => {
      const ofReview = (id) => Movie.query().joinRelated('reviews').where('reviews.id', id);
      await Movie.query().delete();

      expect(await ofReview(3).restore()).to.equal(1);
      expect(ids(await Movie.query())).to.eql([2]);
      expect(await ofReview(3).onlyDeleted().patch({ title: 'New' })).to.equal(0);
      expect(await ofReview(1).onlyDeleted().hardDelete()).to.equal(1);
      expect(ids(await knex('sd_movies'))).to.eql([2]);
    });

    it('a write with an alias', async () => {
      expect(await Review.query().alias('r').delete().where('r.id', 1)).to.equal(1);
      expect(ids(await Review.query())).to.eql([2, 3]);
      expect(await Review.query().alias('r').restore().where('r.id', 1)).to.equal(1);
      expect(ids(await Review.query())).to.eql([1, 2, 3]);
    });

    it('restore() of a relation, and of a model with an alias', async () => {
      await Movie.query().deleteById(2);
      await Review.query().delete();

      expect(await Movie.relatedQuery('reviews').for(1).restore()).to.equal(2);
      expect(ids(await Review.query())).to.eql([1, 2]);
      expect(await Movie.query().alias('m').restore()).to.equal(1);
      expect(ids(await Movie.query())).to.eql([1, 2]);
    });

    it('hardDelete() deletes the row, and only for its query', async () => {
      const count = await Review.query().findById(1).hardDelete();

      expect(count).to.equal(1);
      expect(await knex('sd_reviews').where('id', 1).first()).to.equal(undefined);

      await Review.query().deleteById(2);
      expect(await deletedAt(2)).to.be.ok();
    });

    it('$query().delete() and $query().hardDelete()', async () => {
      const [first, second] = await Review.query().orderBy('id');

      await first.$query().delete();
      await second.$query().hardDelete();

      expect(await deletedAt(1)).to.be.ok();
      expect(await knex('sd_reviews').where('id', 2).first()).to.equal(undefined);
    });

    it('a delete with conditions only soft-deletes the matching rows', async () => {
      const count = await Review.query().where('score', '<', 9).delete();

      expect(count).to.equal(2);
      expect(ids(await Review.query().onlyDeleted())).to.eql([2, 3]);
    });

    // The subqueries are derived tables on MySQL, and on MariaDB with a limit.
    const reviewIds = () => Review.query().select('id').orderBy('id');

    it('a subquery of the table of a write', async () => {
      await Review.query().deleteById(1);

      expect(await Review.query().patch({ score: 1 }).whereIn('id', reviewIds())).to.equal(2);
      expect((await knex('sd_reviews').orderBy('id')).map((row) => row.score)).to.eql([9, 1, 1]);
    });

    it('a subquery with a limit', async () => {
      await Review.query().deleteById(1);

      expect(ids(await Review.query().whereIn('id', reviewIds().limit(1)))).to.eql([2]);
      expect(await Review.query().delete().whereIn('id', reviewIds().limit(1))).to.equal(1);
      expect(ids(await Review.query())).to.eql([3]);
    });

    it('relations leave the deleted rows out', async () => {
      await Review.query().deleteById(1);

      const fetched = await Movie.query().findById(1).withGraphFetched('reviews');
      expect(ids(fetched.reviews)).to.eql([2]);

      const joined = await Movie.query().findById(1).withGraphJoined('reviews');
      expect(ids(joined.reviews)).to.eql([2]);

      const related = await Movie.relatedQuery('reviews').for(1);
      expect(ids(related)).to.eql([2]);

      const rows = await Movie.query().joinRelated('reviews').select('reviews.id as reviewId');
      expect(rows.map((row) => row.reviewId).sort()).to.eql([2, 3]);
    });

    it('withDeleted() in a modifier loads the deleted rows of a relation', async () => {
      await Review.query().deleteById(1);

      const movie = await Movie.query()
        .findById(1)
        .withGraphFetched({ reviews: { $modify: (query) => query.withDeleted() } });

      expect(ids(movie.reviews)).to.eql([1, 2]);
    });

    it('$relatedQuery().delete() soft-deletes', async () => {
      const movie = await Movie.query().findById(1);
      await movie.$relatedQuery('reviews').where('score', 7).delete();

      expect(await deletedAt(2)).to.be.ok();
      expect(ids(await movie.$relatedQuery('reviews'))).to.eql([1]);
    });

    it('upsertGraph() soft-deletes the rows it removes', async () => {
      await Movie.query().upsertGraph({ id: 1, reviews: [{ id: 1 }] });

      expect(await deletedAt(2)).to.be.ok();
      expect(ids(await Review.query())).to.eql([1, 3]);
    });

    it('the column option, on the parent of a relation', async () => {
      await Movie.query().deleteById(2);

      const row = await knex('sd_movies').where('id', 2).first();
      expect(row.removedAt).to.be.ok();
      expect(ids(await Movie.query())).to.eql([1]);
      expect(Movie.softDeleteColumn).to.equal('removedAt');
      expect(Review.softDeleteColumn).to.equal('deletedAt');
    });

    it('keeps the methods of a custom query builder', async () => {
      await Review.query().deleteById(1);

      expect(ids(await Review.query().highScores())).to.eql([3]);
      expect(ids(await Review.query().highScores().withDeleted())).to.eql([1, 3]);
    });

    it('rolls back with its transaction', async () => {
      await Review.transaction(async (trx) => {
        await Review.query(trx).deleteById(1);
        expect(await Review.query(trx).findById(1)).to.equal(undefined);
        await trx.rollback();
      }).catch(() => {});

      expect(await deletedAt(1)).to.equal(null);
    });

    it('throws for a bad column option', () => {
      expect(() => softDelete({ column: '' })).to.throwException(
        /the column option must be a column name/,
      );
    });
  });
};
