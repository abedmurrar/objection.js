const Knex = require('knex');
const expect = require('expect.js');
const { Model, ValidationError, ref } = require('../../../');

// Objection recognizes its models and query builders by a property. JSON from a
// request or a JSON column can have a property of the same name, but none of
// the methods: it's a value like any other.
describe('JSON values with the markers of objection', () => {
  const VALUES = [
    { $isObjectionModel: true },
    { $isObjectionModel: true, title: 'x' },
    { isObjectionQueryBuilderBase: true },
    { isObjectionQueryBuilder: true, isObjectionQueryBuilderBase: true },
  ];

  const knex = Knex({ client: 'pg' });

  class Movie extends Model {
    static tableName = 'movies';
    static jsonAttributes = ['meta'];
  }

  class ValidatedMovie extends Movie {
    static jsonSchema = {
      type: 'object',
      required: ['title'],
      properties: { title: { type: 'string' }, budget: { type: 'integer', default: 0 } },
    };
  }

  Movie.knex(knex);

  const bindingsOf = (query) => query.toKnexQuery().toSQL().bindings;

  for (const value of VALUES) {
    describe(JSON.stringify(value), () => {
      for (const meta of [value, [value], { nested: value }]) {
        it(`should be in the JSON and the clone of a model as ${JSON.stringify(meta)}`, () => {
          const movie = Movie.fromDatabaseJson({ id: 1, meta });

          expect(movie.toJSON()).to.eql({ id: 1, meta });
          expect(JSON.parse(JSON.stringify([movie]))).to.eql([{ id: 1, meta }]);
          expect(movie.$clone().meta).to.eql(meta);
        });

        it(`should be written as ${JSON.stringify(meta)}`, () => {
          expect(bindingsOf(Movie.query().insert({ meta }))).to.eql([JSON.stringify(meta)]);
          expect(bindingsOf(Movie.query().patch({ meta }))).to.eql([JSON.stringify(meta)]);
        });
      }

      it('should be a binding of a condition', () => {
        expect(bindingsOf(Movie.query().where('title', value))).to.eql([value]);
        expect(bindingsOf(Movie.query().where(ref('title').eq(value)))).to.eql([value]);
      });

      it('should be validated as a property', () => {
        expect(() => ValidatedMovie.fromJson({ title: value })).to.throwError((err) => {
          expect(err).to.be.a(ValidationError);
          expect(err.data).to.have.key('title');
        });
      });

      it('should be validated as the properties of a model', () => {
        expect(() => ValidatedMovie.fromJson({ ...value, title: 1 })).to.throwError((err) => {
          expect(err).to.be.a(ValidationError);
          expect(err.data).to.have.key('title');
        });

        const movie = ValidatedMovie.fromJson({ ...value, title: 'Alien' });

        expect(movie).to.be.a(ValidatedMovie);
        expect(movie.title).to.equal('Alien');
        expect(movie.budget).to.equal(0);
      });
    });
  }
});
