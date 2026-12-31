const expect = require('expect.js');
const { Model, ValidationError } = require('../../../');

const MOVIES = 'rt_movies';
const REVIEWS = 'rt_reviews';

// A text that only looks like a reference of a graph, `#ref{a.b}`: someone typed it.
module.exports = (session) => {
  const { knex } = session;
  const text = 'write #ref{a.b} here';

  class Review extends Model {
    static tableName = REVIEWS;
  }

  class Movie extends Model {
    static tableName = MOVIES;

    static relationMappings = {
      reviews: {
        relation: Model.HasManyRelation,
        modelClass: Review,
        join: { from: `${MOVIES}.id`, to: `${REVIEWS}.movieId` },
      },
    };
  }

  describe('texts like a reference in a graph', () => {
    before(async () => {
      await knex.schema.dropTableIfExists(REVIEWS);
      await knex.schema.dropTableIfExists(MOVIES);
      await knex.schema.createTable(MOVIES, (table) => {
        table.increments('id');
        table.string('title', 100);
      });
      await knex.schema.createTable(REVIEWS, (table) => {
        table.increments('id');
        table.integer('movieId');
        table.string('text', 100);
      });
    });

    after(async () => {
      await knex.schema.dropTableIfExists(REVIEWS);
      await knex.schema.dropTableIfExists(MOVIES);
    });

    beforeEach(async () => {
      await knex(REVIEWS).delete();
      await knex(MOVIES).delete();
    });

    const texts = async () => (await knex(REVIEWS).orderBy('id')).map((review) => review.text);
    const errorOf = (query) =>
      query.then(
        () => null,
        (err) => err,
      );

    it('should be stored as they are', async () => {
      const movie = await Movie.query(knex).insertGraph({ title: text, reviews: [{ text }] });

      expect(movie.title).to.equal(text);
      expect((await knex(MOVIES))[0].title).to.equal(text);
      expect(await texts()).to.eql([text]);
    });

    it('should be stored as they are next to an #id', async () => {
      await Movie.query(knex).insertGraph({ '#id': 'movie', title: text, reviews: [{ text }] });
      expect(await texts()).to.eql([text]);
    });

    for (const allowRefs of [false, true]) {
      it(`should not stop an upsert of a stored one, allowRefs: ${allowRefs}`, async () => {
        const movie = await Movie.query(knex).insert({ title: text });
        await Review.query(knex).insert({ movieId: movie.id, text });
        const [{ id }] = await knex(REVIEWS);

        await Movie.query(knex).upsertGraph(
          { id: movie.id, title: 'New', reviews: [{ id }, { text: 'second' }] },
          { allowRefs },
        );

        expect((await knex(MOVIES))[0].title).to.equal('New');
        expect(await texts()).to.eql([text, 'second']);
      });
    }

    it('should still throw for a reference to a model without allowRefs', async () => {
      const err = await errorOf(
        Movie.query(knex).insertGraph({
          '#id': 'movie',
          title: 'New',
          reviews: [{ text: '#ref{movie.title}' }],
        }),
      );

      expect(err).to.be.a(ValidationError);
      expect(err.message).to.contain('#ref references are not allowed in a graph by default');
    });

    it('should throw a ValidationError for a missing #id with allowRefs', async () => {
      const err = await errorOf(
        Movie.query(knex).insertGraph({ title: text }, { allowRefs: true }),
      );

      expect(err).to.be.a(ValidationError);
      expect(err.type).to.equal('InvalidGraph');
      expect(err.message).to.match(/^could not resolve reference a in a graph/);
    });

    it('should copy a value with a $ as it is', async () => {
      const title = "US$& $' $` $1 deal";

      await Movie.query(knex).insertGraph(
        { '#id': 'movie', title, reviews: [{ text: 'See #ref{movie.title}!' }] },
        { allowRefs: true },
      );
      expect(await texts()).to.eql([`See ${title}!`]);
    });
  });
};
