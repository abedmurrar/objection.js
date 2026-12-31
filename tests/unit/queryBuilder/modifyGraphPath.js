const expect = require('expect.js');
const Knex = require('knex');
const { Model } = require('../../../');
const { resetWarnings } = require('../../../lib/utils/warning');

// The modifier of a mistyped path was skipped without a word, so the graph loaded the rows
// that it would have left out.
describe('the path of modifyGraph()', () => {
  const knex = Knex({ client: 'mysql2' });
  const originalEmitWarning = process.emitWarning;
  let warnings;

  class Person extends Model {
    static tableName = 'people';
    static relationMappings = () => ({
      parent: {
        relation: Model.BelongsToOneRelation,
        modelClass: Person,
        join: { from: 'people.parentId', to: 'people.id' },
      },
    });
  }

  class Review extends Model {
    static tableName = 'reviews';
    static relationMappings = {
      author: {
        relation: Model.BelongsToOneRelation,
        modelClass: Person,
        join: { from: 'reviews.authorId', to: 'people.id' },
      },
    };
  }

  class Movie extends Model {
    static tableName = 'movies';
    static relationMappings = {
      reviews: {
        relation: Model.HasManyRelation,
        modelClass: Review,
        join: { from: 'movies.id', to: 'reviews.movieId' },
      },
    };
  }

  beforeEach(() => {
    resetWarnings();
    warnings = [];
    process.emitWarning = (message, options) => warnings.push({ message, ...options });
  });

  afterEach(() => {
    process.emitWarning = originalEmitWarning;
  });

  after(() => knex.destroy());

  const modify = (graph, path, modelClass = Movie) => {
    modelClass
      .query(knex)
      .withGraphFetched(graph)
      .modifyGraph(path, (query) => query.where('score', '>', 5))
      .toKnexQuery();
  };

  const skipped = () =>
    warnings.map((it) => /"(\w+)" is neither a relation of (\w+)/.exec(it.message).slice(1));

  it('warns once for a name that is no relation and no alias', () => {
    modify('reviews', 'reveiws');
    modify('reviews', 'reveiws');

    expect(warnings).to.eql([
      {
        message:
          'modifyGraph() of Movie skips a modifier: "reveiws" is neither a relation of Movie ' +
          'nor an alias in the graph.',
        type: 'ObjectionWarning',
        code: 'OBJECTION_MODIFY_GRAPH_PATH',
      },
    ]);
  });

  it('warns for a name below a relation, an alias and a recursive relation', () => {
    modify('reviews.author', 'reviews.[author, autor]');
    modify('reviews as r.author', 'r.writer');
    modify('parent.^', 'parent.parent.praent', Person);

    expect(skipped()).to.eql([
      ['autor', 'Review'],
      ['writer', 'Review'],
      ['praent', 'Person'],
    ]);
  });

  it("doesn't warn for a relation that isn't loaded, or for an alias", () => {
    modify('reviews', 'reviews');
    modify('reviews', 'reviews.author');
    modify({}, 'reviews.author.parent');
    modify('reviews as r.author as a', 'r.a');
    modify('reviews.*', 'reviews.author');
    modify('parent.^', 'parent.parent.parent', Person);
    modify('parent as p.^', 'p.p', Person);

    expect(warnings).to.eql([]);
  });

  it('warns for one name of several', () => {
    Movie.query(knex)
      .withGraphFetched('reviews')
      .modifyGraph('[reviews, r]', () => {})
      .toKnexQuery();

    expect(skipped()).to.eql([['r', 'Movie']]);
  });
});
