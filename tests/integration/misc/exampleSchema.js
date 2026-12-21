const expect = require('expect.js');
const { ValidationError } = require('../../../');
const movies = require('../../../doc/examples/movies');

// The schema and models that every example of the docs uses
// (doc/examples/movies.js, shown on /guide/example-schema) work on every
// database, with every relation they declare.
module.exports = (session) => {
  describe('the example schema of the docs', () => {
    const knex = session.knex;
    const Movie = movies.Movie.bindKnex(knex);
    const Person = movies.Person.bindKnex(knex);
    const Studio = movies.Studio.bindKnex(knex);
    let movie;

    before(async () => {
      await movies.down(knex);
      await movies.up(knex);

      movie = await Movie.query().insertGraph(
        {
          title: 'The Long Night',
          releaseYear: 2024,
          runtimeMinutes: 128,
          metadata: { budget: 40000000, genres: ['drama', 'thriller'] },
          studio: { name: 'North Pictures', country: 'Canada' },
          director: {
            '#id': 'director',
            name: 'Ada Brook',
            awards: ['Best Director'],
            contact: { email: 'ada@example.com' },
            agency: { name: 'Bright Talent' },
          },
          actors: [
            {
              name: 'Sam Reed',
              characterName: 'Jonah',
              billingOrder: 1,
              mentor: { '#ref': 'director' },
            },
            { name: 'Lia Park', characterName: 'Mara', billingOrder: 2 },
          ],
          producers: [{ name: 'Omar Hale', credit: 'executive producer' }],
          reviews: [
            { score: 9, body: 'Gripping.' },
            { score: 7, body: 'Slow start.' },
          ],
          poster: { url: 'https://example.com/long-night.jpg' },
        },
        { allowRefs: true },
      );
    });

    after(() => movies.down(knex));

    it('fetches every relation of a movie', async () => {
      const found = await Movie.query()
        .findById(movie.id)
        .withGraphFetched(
          '[director.agency, actors(byBilling), producers, studio, reviews, poster]',
        )
        .modifiers({ byBilling: (query) => query.orderBy('billingOrder') });

      expect(found.title).to.be('The Long Night');
      expect(found.metadata).to.eql({ budget: 40000000, genres: ['drama', 'thriller'] });
      expect(found.director.name).to.be('Ada Brook');
      expect(found.director.awards).to.eql(['Best Director']);
      expect(found.director.agency.name).to.be('Bright Talent');
      expect(found.actors.map((it) => [it.name, it.characterName, it.billingOrder])).to.eql([
        ['Sam Reed', 'Jonah', 1],
        ['Lia Park', 'Mara', 2],
      ]);
      expect(found.producers.map((it) => [it.name, it.credit])).to.eql([
        ['Omar Hale', 'executive producer'],
      ]);
      expect(found.studio.name).to.be('North Pictures');
      expect(found.reviews.map((it) => it.score).sort()).to.eql([7, 9]);
      expect(found.poster.url).to.be('https://example.com/long-night.jpg');
    });

    it('joins the people table twice, as actors and as director', async () => {
      const [found] = await Movie.query()
        .withGraphJoined('[actors, director]')
        .where('movies.id', movie.id);

      expect(found.director.name).to.be('Ada Brook');
      expect(found.actors.map((it) => it.name).sort()).to.eql(['Lia Park', 'Sam Reed']);
    });

    it('fetches the relations back from a person', async () => {
      const director = await Person.query()
        .findOne({ name: 'Ada Brook' })
        .withGraphFetched('[directedMovies, mentees.^]');

      expect(director.directedMovies.map((it) => it.title)).to.eql(['The Long Night']);
      expect(director.mentees.map((it) => it.name)).to.eql(['Sam Reed']);

      const actor = await Person.query()
        .findOne({ name: 'Sam Reed' })
        .withGraphFetched('[actedIn, mentor]');

      expect(actor.actedIn.map((it) => [it.title, it.characterName])).to.eql([
        ['The Long Night', 'Jonah'],
      ]);
      expect(actor.mentor.name).to.be('Ada Brook');

      const studio = await Studio.query()
        .findOne({ name: 'North Pictures' })
        .withGraphFetched('movies');
      expect(studio.movies.map((it) => it.title)).to.eql(['The Long Night']);
    });

    it('validates with the schemas of the models', async () => {
      const error = await Movie.relatedQuery('reviews')
        .for(movie.id)
        .insert({ score: 11 })
        .catch((err) => err);

      expect(error).to.be.a(ValidationError);
      expect(error.data.score).to.be.ok();
    });
  });
};
