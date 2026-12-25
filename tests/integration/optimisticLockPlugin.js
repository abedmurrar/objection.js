const expect = require('expect.js');
const { Model } = require('../../');
const optimisticLock = require('../../packages/objection-optimistic-lock');

const { OptimisticLockError } = optimisticLock;

// The optimistic locking plugin in packages/objection-optimistic-lock.
module.exports = (session) => {
  describe('the optimistic locking plugin', () => {
    const knex = session.knex;

    class BaseQueryBuilder extends Model.QueryBuilder {
      titled(title) {
        return this.where('title', title);
      }
    }

    class BaseModel extends Model {
      static QueryBuilder = BaseQueryBuilder;
    }

    class Movie extends optimisticLock()(BaseModel) {
      static tableName = 'ol_movies';

      static get relationMappings() {
        return {
          reviews: {
            relation: Model.HasManyRelation,
            modelClass: Review,
            join: { from: 'ol_movies.id', to: 'ol_reviews.movieId' },
          },
        };
      }
    }

    class Review extends optimisticLock({ column: 'revision' })(Model) {
      static tableName = 'ol_reviews';

      static jsonSchema = {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          movieId: { type: 'integer' },
          score: { type: 'integer' },
          revision: { type: 'integer' },
        },
      };
    }

    let queries = [];
    const onQuery = (query) => queries.push(query.sql);

    async function row(id) {
      return knex('ol_movies').where('id', id).first();
    }

    async function expectConflict(promise, version) {
      try {
        await promise;
      } catch (err) {
        expect(err).to.be.an(OptimisticLockError);
        expect(err.statusCode).to.equal(409);
        expect(err.version).to.equal(version);
        return err;
      }

      throw new Error('the write did not reject');
    }

    before(async () => {
      Movie.knex(knex);
      Review.knex(knex);

      await knex.schema.dropTableIfExists('ol_reviews');
      await knex.schema.dropTableIfExists('ol_movies');
      await knex.schema.createTable('ol_movies', (table) => {
        table.integer('id').primary();
        table.string('title');
        table.integer('version').notNullable().defaultTo(1);
      });
      await knex.schema.createTable('ol_reviews', (table) => {
        table.integer('id').primary();
        table.integer('movieId');
        table.integer('score');
        table.integer('revision').notNullable().defaultTo(1);
      });

      knex.on('query', onQuery);
    });

    beforeEach(async () => {
      await knex('ol_reviews').delete();
      await knex('ol_movies').delete();
      await knex('ol_movies').insert([
        { id: 1, title: 'The Long Night', version: 1 },
        { id: 2, title: 'Northern Lights', version: 1 },
      ]);
      await knex('ol_reviews').insert([
        { id: 1, movieId: 1, score: 9, revision: 1 },
        { id: 2, movieId: 1, score: 7, revision: 1 },
      ]);
      queries = [];
    });

    after(async () => {
      knex.off('query', onQuery);
      await knex.schema.dropTableIfExists('ol_reviews');
      await knex.schema.dropTableIfExists('ol_movies');
    });

    it('throws for a bad column option', () => {
      expect(() => optimisticLock({ column: '' })).to.throwError((err) => {
        expect(err).to.be.a(TypeError);
        expect(err.message).to.contain('@abedmurrar/objection-optimistic-lock');
      });
    });

    it('starts the version of an inserted row at 1', async () => {
      const movie = await Movie.query().insert({ id: 3, title: 'Snow' });
      expect(movie.version).to.equal(1);
      expect((await row(3)).version).to.equal(1);

      const graph = await Movie.query().insertGraph({
        id: 4,
        title: 'Rain',
        reviews: [{ id: 3, score: 6 }],
      });
      expect(graph.version).to.equal(1);
      expect(graph.reviews[0].revision).to.equal(1);

      // A version that the insert gives is kept.
      const given = await Movie.query().insert({ id: 5, title: 'Fog', version: 7 });
      expect(given.version).to.equal(7);
      expect(Movie.versionColumn).to.equal('version');
      expect(Review.versionColumn).to.equal('revision');
    });

    it('raises the version of $query().patch() and checks the version of its model', async () => {
      const movie = await Movie.query().findById(1);
      const sameMovie = await Movie.query().findById(1);

      await movie.$query().patch({ title: 'The Longest Night' });
      expect(movie.version).to.equal(2);
      expect(await row(1)).to.eql({ id: 1, title: 'The Longest Night', version: 2 });
      expect(queries.find((sql) => sql.startsWith('update'))).to.match(
        /version.+ = .+ where .+version.+ = /,
      );

      // Read before the patch: its version is 1.
      const err = await expectConflict(sameMovie.$query().patch({ title: 'A Long Night' }), 1);
      expect(err.modelClass).to.equal(Movie);
      expect(err.message).to.equal(
        'Movie was changed or deleted after version 1 was read. Read it again, then retry.',
      );
      expect(await row(1)).to.eql({ id: 1, title: 'The Longest Night', version: 2 });
      // The version is put back, so that a retry can't match the row that the
      // other write changed.
      expect(sameMovie.version).to.equal(1);

      await movie.$query().update({ title: 'Night', version: 2 });
      expect(movie.version).to.equal(3);
      expect(await row(1)).to.eql({ id: 1, title: 'Night', version: 3 });

      const fetched = await movie.$query().patchAndFetch({ title: 'Nights' });
      expect(fetched.version).to.equal(4);
      expect(movie.version).to.equal(4);
      await expectConflict(sameMovie.$query().patchAndFetch({ title: 'Days' }), 1);
      await expectConflict(sameMovie.$query().updateAndFetch({ title: 'Days' }), 1);
    });

    it('checks the version that a patch of a client gives', async () => {
      // The client read version 1, and sends it back with its changes.
      const movie = await Movie.query().patchAndFetchById(1, {
        title: 'The Longest Night',
        version: 1,
      });
      expect(movie.title).to.equal('The Longest Night');
      expect(movie.version).to.equal(2);

      await expectConflict(Movie.query().patchAndFetchById(1, { title: 'B', version: 1 }), 1);
      await expectConflict(Movie.query().updateAndFetchById(1, { title: 'B', version: 1 }), 1);
      await expectConflict(Movie.query().findById(1).patch({ title: 'B', version: 1 }), 1);
      await expectConflict(Movie.query().findById(1).update({ title: 'B', version: 1 }), 1);
      // A version from a form or a query string.
      await expectConflict(Movie.query().findById(1).patch({ title: 'B', version: '1' }), '1');
      expect(await row(1)).to.eql({ id: 1, title: 'The Longest Night', version: 2 });

      expect(await Movie.query().findById(1).patch({ title: 'C', version: '2' })).to.equal(1);
      expect(await row(1)).to.eql({ id: 1, title: 'C', version: 3 });

      // A row that's gone can't be told from a changed one.
      await expectConflict(Movie.query().patchAndFetchById(99, { title: 'D', version: 1 }), 1);

      // The check is grouped apart from the query's own conditions: neither
      // row has version 9, so `id = 1 or (id = 2 and version = 9)` would have
      // patched the first.
      await expectConflict(
        Movie.query().where('id', 1).orWhere('id', 2).patch({ title: 'X', version: 9 }),
        9,
      );
      expect(await row(1)).to.eql({ id: 1, title: 'C', version: 3 });

      // A custom query builder keeps its methods.
      expect(await Movie.query().titled('C').patch({ title: 'E', version: 3 })).to.equal(1);
      expect(await Movie.query().titled('E').first()).to.have.property('version', 4);
    });

    it('rejects a version that is not an integer, without a query', async () => {
      for (const version of ['abc', '', '1.5', 1.5, true]) {
        try {
          await Movie.query().findById(1).patch({ title: 'B', version });
          throw new Error('the write did not reject');
        } catch (err) {
          expect(err).to.be.a(TypeError);
          expect(err.message).to.contain('the version of a write must be an integer');
        }
      }

      expect(queries).to.eql([]);
      expect(await row(1)).to.eql({ id: 1, title: 'The Long Night', version: 1 });
    });

    it('raises the version of a write that gives none, with SQL', async () => {
      expect(await Movie.query().findById(1).patch({ title: 'B' })).to.equal(1);
      expect(await Movie.query().patch({ title: 'C' })).to.equal(2);
      expect(await row(1)).to.eql({ id: 1, title: 'C', version: 3 });
      expect(await row(2)).to.eql({ id: 2, title: 'C', version: 2 });

      // A model read without its version: the SQL isn't set on it.
      const movie = await Movie.query().select('id', 'title').findById(1);
      await movie.$query().patch({ title: 'D' });
      expect(movie.toJSON()).to.eql({ id: 1, title: 'D' });
      expect(await row(1)).to.eql({ id: 1, title: 'D', version: 4 });

      const fetched = await Movie.query().patchAndFetchById(2, { title: 'E' });
      expect(fetched.version).to.equal(3);
    });

    it('lets only one of two writes with the same version through', async () => {
      const first = await Movie.query().findById(1);
      const second = await Movie.query().findById(1);

      const results = await Promise.allSettled([
        first.$query().patch({ title: 'First' }),
        second.$query().patch({ title: 'Second' }),
      ]);

      const failed = results.filter((result) => result.status === 'rejected');
      expect(failed).to.have.length(1);
      expect(failed[0].reason).to.be.an(OptimisticLockError);

      const winner = results[0].status === 'fulfilled' ? 'First' : 'Second';
      expect(await row(1)).to.eql({ id: 1, title: winner, version: 2 });
    });

    it('checks the version of the model of $query().delete()', async () => {
      const movie = await Movie.query().findById(1);
      await Movie.query().findById(1).patch({ title: 'B' });

      await expectConflict(movie.$query().delete(), 1);
      expect(await row(1)).to.be.ok();

      const fresh = await Movie.query().findById(1);
      expect(await fresh.$query().delete()).to.equal(1);
      expect(await row(1)).to.be(undefined);

      // A model made from what a client sends.
      await expectConflict(Movie.fromJson({ id: 2, version: 5 }).$query().delete(), 5);
      expect(await Movie.fromJson({ id: 2, version: 1 }).$query().delete()).to.equal(1);

      // Other deletes check no version.
      await knex('ol_movies').insert({ id: 3, title: 'C', version: 9 });
      expect(await Movie.query().deleteById(3)).to.equal(1);
    });

    it('checks the versions of the rows that upsertGraph() patches', async () => {
      const movie = await Movie.query().findById(1).withGraphFetched('reviews').orderBy('id');

      const upserted = await Movie.query().upsertGraph({
        id: 1,
        title: 'The Longest Night',
        version: 1,
        reviews: [
          { id: 1, score: 10, revision: 1 },
          { id: 2, score: 7, revision: 1 },
        ],
      });
      expect(upserted.version).to.equal(2);
      expect(upserted.reviews[0].revision).to.equal(2);

      const stored = await Movie.query()
        .findById(1)
        .withGraphFetched('reviews(byId)')
        .modifiers({ byId: (query) => query.orderBy('id') });
      expect(stored.version).to.equal(2);
      // The review that didn't change keeps its revision.
      expect(stored.reviews.map((review) => [review.score, review.revision])).to.eql([
        [10, 2],
        [7, 1],
      ]);

      // The graph that was read before the upsert.
      await expectConflict(
        Movie.query().upsertGraph({ id: 1, title: 'Day', version: movie.version }),
        1,
      );

      // A stale review rolls back the patch of its movie.
      await expectConflict(
        Movie.transaction((trx) =>
          Movie.query(trx).upsertGraph({
            id: 1,
            title: 'Day',
            version: 2,
            reviews: [{ id: 1, score: 1, revision: 1 }],
          }),
        ),
        1,
      );
      expect(await row(1)).to.eql({ id: 1, title: 'The Longest Night', version: 2 });
      expect(await knex('ol_reviews').where('id', 1).first()).to.have.property('score', 10);
    });

    if (session.isPostgres()) {
      it('treats no returned row as a conflict', async () => {
        const movie = await Movie.query().findById(1);
        await Movie.query().findById(1).patch({ title: 'B' });

        await expectConflict(movie.$query().patch({ title: 'C' }).returning('*'), 1);
        await expectConflict(
          Movie.query().findById(1).patch({ title: 'C', version: 1 }).returning('*'),
          1,
        );

        // findById() returns one model.
        const updated = await Movie.query()
          .findById(1)
          .patch({ title: 'D', version: 2 })
          .returning('*');
        expect(updated.version).to.equal(3);

        const rows = await Movie.query().patch({ title: 'E', version: 3 }).returning('*');
        expect(rows.map((row) => row.id)).to.eql([1]);
        await expectConflict(Movie.query().patch({ title: 'F', version: 9 }).returning('*'), 9);
      });
    }
  });
};
