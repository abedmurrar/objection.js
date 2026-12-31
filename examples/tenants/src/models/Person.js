'use strict';

const { TenantModel } = require('./TenantModel');

class Person extends TenantModel {
  static tableName = 'people';

  static jsonSchema = {
    type: 'object',
    required: ['name'],
    additionalProperties: false,
    properties: {
      id: { type: 'integer' },
      name: { type: 'string', minLength: 1, maxLength: 200 },
      birthYear: { type: ['integer', 'null'], minimum: 1800, maximum: 2100 },
      // The extra column of the join table, on the actors of a movie.
      characterName: { type: ['string', 'null'], maxLength: 200 },
    },
  };

  static relationMappings = {
    movies: {
      relation: TenantModel.ManyToManyRelation,
      modelClass: 'Movie',
      join: {
        from: 'people.id',
        through: { from: 'movie_actors.personId', to: 'movie_actors.movieId' },
        to: 'movies.id',
      },
    },
  };
}

module.exports = { Person };
