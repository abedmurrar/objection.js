'use strict';

const { TenantModel } = require('./TenantModel');

class Movie extends TenantModel {
  static tableName = 'movies';

  static jsonSchema = {
    type: 'object',
    required: ['title'],
    additionalProperties: false,
    properties: {
      id: { type: 'integer' },
      title: { type: 'string', minLength: 1, maxLength: 300 },
      releaseYear: { type: ['integer', 'null'], minimum: 1870, maximum: 2100 },
    },
  };

  static relationMappings = {
    actors: {
      relation: TenantModel.ManyToManyRelation,
      modelClass: 'Person',
      join: {
        from: 'movies.id',
        through: {
          from: 'movie_actors.movieId',
          to: 'movie_actors.personId',
          extra: ['characterName'],
        },
        to: 'people.id',
      },
    },

    reviews: {
      relation: TenantModel.HasManyRelation,
      modelClass: 'Review',
      join: { from: 'movies.id', to: 'reviews.movieId' },
    },
  };
}

module.exports = { Movie };
