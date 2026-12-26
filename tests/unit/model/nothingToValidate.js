const Knex = require('knex');
const expect = require('expect.js');
const { Model, AjvValidator, Validator } = require('../../../');
const knexMocker = require('../../../testUtils/mockKnex');

// Without a `jsonSchema`, and with none of the hooks that would see the json,
// there is nothing to validate. A model instance was cloned for it anyway, with
// a deep copy of its JSON values, which then replaced its own.
describe('a model with nothing to validate', () => {
  let mockKnex;

  before(() => {
    mockKnex = knexMocker(Knex({ client: 'pg' }), function (mock, oldImpl, args) {
      const promise = Promise.resolve([{ id: 1 }]);
      return promise.then.apply(promise, args);
    });
  });

  class BaseModel extends Model {
    static tableName = 'movies';
    static jsonAttributes = ['meta'];
  }

  const meta = () => ({ tags: ['a', { b: 1 }], at: new Date(0) });

  it('keeps its JSON values, without copies of them', () => {
    class Movie extends BaseModel {}

    const value = meta();
    const movie = Movie.fromJson({ title: 'Alien', meta: value });

    expect(movie.$validate()).to.equal(movie);
    expect(movie.meta).to.equal(value);
    expect(movie.toJSON()).to.eql({ title: 'Alien', meta: meta() });
  });

  it('returns the json that it was given', () => {
    class Movie extends BaseModel {}

    const json = { title: 'Alien' };

    expect(new Movie().$validate(json)).to.equal(json);
  });

  it('is written by insertGraph() with its values', async () => {
    class Movie extends BaseModel {}

    const value = meta();
    const movie = await Movie.query(mockKnex).insertGraph({ title: 'Alien', meta: value });

    expect(movie.id).to.equal(1);
    expect(movie.title).to.equal('Alien');
    expect(movie.meta).to.equal(value);
    expect(value).to.eql(meta());
  });

  // Each of these sees the json, so the model is validated as before.
  const cases = {
    '$beforeValidate()': (calls) =>
      class Movie extends BaseModel {
        $beforeValidate(schema, json) {
          calls.push(json.title);
          return schema;
        }
      },
    '$afterValidate()': (calls) =>
      class Movie extends BaseModel {
        $afterValidate(json) {
          calls.push(json.title);
        }
      },
    '$set()': (calls) =>
      class Movie extends BaseModel {
        $set(json) {
          calls.push(json.title);
          return super.$set(json);
        }
      },
    'a validator of its own': (calls) =>
      class Movie extends BaseModel {
        static createValidator() {
          return new (class extends Validator {
            validate({ json }) {
              calls.push(json.title);
              return json;
            }
          })();
        }
      },
    'a subclass of AjvValidator': (calls) =>
      class Movie extends BaseModel {
        static createValidator() {
          return new (class extends AjvValidator {
            validate(args) {
              calls.push(args.json.title);
              return super.validate(args);
            }
          })({});
        }
      },
    'a validator with a method set on it': (calls) =>
      class Movie extends BaseModel {
        static createValidator() {
          const validator = super.createValidator();
          validator.afterValidate = ({ json }) => calls.push(json.title);
          return validator;
        }
      },
  };

  for (const [name, createClass] of Object.entries(cases)) {
    it(`is validated with ${name}`, () => {
      const calls = [];
      const Movie = createClass(calls);
      const movie = Movie.fromJson({ title: 'Alien' }, { skipValidation: true });
      calls.length = 0;

      expect(movie.$validate()).to.equal(movie);
      expect(calls).to.eql(['Alien']);
    });
  }

  it('is validated with the schema that $beforeValidate() returns', () => {
    class Movie extends BaseModel {
      $beforeValidate() {
        return { type: 'object', properties: { title: { type: 'string' } } };
      }
    }

    expect(() => Movie.fromJson({ title: 1 })).to.throwException((err) => {
      expect(err.data).to.have.key('title');
    });
  });

  it('is validated with a jsonSchema, and gets its default values', () => {
    class Movie extends BaseModel {
      static jsonSchema = {
        type: 'object',
        properties: { title: { type: 'string' }, year: { type: 'integer', default: 1979 } },
      };
    }

    const movie = Movie.fromJson({ title: 'Alien' }, { skipValidation: true });

    expect(movie.$validate().year).to.equal(1979);
    expect(() => Movie.fromJson({ title: 1 })).to.throwException();
  });
});
