'use strict';

const { ref } = require('@abedmurrar/objection');
const { BaseModel } = require('./BaseModel');

// An actor, director or producer: one person can act in one movie and direct
// another.
class Person extends BaseModel {
  static tableName = 'people';

  // `awards` and `contact` are JSON columns: objection stringifies and parses
  // them because the schema says they're an array and an object.
  static jsonSchema = {
    type: 'object',
    required: ['name'],
    additionalProperties: false,
    properties: {
      id: { type: 'integer' },
      name: { type: 'string', minLength: 1, maxLength: 255 },
      birthDate: { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      mentorId: { type: ['integer', 'null'] },
      awards: { type: 'array', items: { type: 'string' } },
      contact: {
        type: 'object',
        additionalProperties: false,
        properties: {
          email: { type: 'string', maxLength: 255 },
          phone: { type: 'string', maxLength: 50 },
        },
      },
      // The extra columns of the join tables, on the actors and producers of a movie.
      characterName: { type: ['string', 'null'], maxLength: 255 },
      billingOrder: { type: ['integer', 'null'] },
      credit: { type: ['string', 'null'], maxLength: 255 },
    },
  };

  // The modifiers name their columns with `ref().model()`, not 'people.name':
  // in a relation's subquery, like `Movie.relatedQuery('actors')` inside
  // `whereExists()`, the table is aliased by the relation's name, and the
  // reference reads the alias when the query is built.
  static modifiers = {
    // The columns a list of people shows. A many-to-many query with a select
    // of its own doesn't add the join table's extra columns, so the cast of a
    // movie is loaded without this.
    summary(query) {
      query.select(ref('id').model(Person), ref('name').model(Person));
    },

    nameContains(query, text) {
      // A bound value, with the wildcards of LIKE in the text escaped.
      query.where(ref('name').model(Person), 'like', `%${text.replace(/[\\%_]/g, '\\$&')}%`);
    },
  };

  static relationMappings = {
    directedMovies: {
      relation: BaseModel.HasManyRelation,
      modelClass: 'Movie',
      join: { from: 'people.id', to: 'movies.directorId' },
    },
    actedIn: {
      relation: BaseModel.ManyToManyRelation,
      modelClass: 'Movie',
      join: {
        from: 'people.id',
        through: {
          from: 'movie_actors.personId',
          to: 'movie_actors.movieId',
          extra: ['characterName', 'billingOrder'],
        },
        to: 'movies.id',
      },
    },
    producedMovies: {
      relation: BaseModel.ManyToManyRelation,
      modelClass: 'Movie',
      join: {
        from: 'people.id',
        through: {
          from: 'movie_producers.personId',
          to: 'movie_producers.movieId',
          extra: ['credit'],
        },
        to: 'movies.id',
      },
    },
    agency: {
      relation: BaseModel.HasOneThroughRelation,
      modelClass: 'Agency',
      join: {
        from: 'people.id',
        through: { from: 'representations.personId', to: 'representations.agencyId' },
        to: 'agencies.id',
      },
    },
    mentor: {
      relation: BaseModel.BelongsToOneRelation,
      modelClass: 'Person',
      join: { from: 'people.mentorId', to: 'people.id' },
    },
    mentees: {
      relation: BaseModel.HasManyRelation,
      modelClass: 'Person',
      join: { from: 'people.id', to: 'people.mentorId' },
    },
  };
}

module.exports = { Person };
