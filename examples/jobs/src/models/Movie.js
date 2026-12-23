'use strict';

const { BaseModel } = require('./BaseModel');

class Movie extends BaseModel {
  static tableName = 'movies';

  static jsonSchema = {
    type: 'object',
    required: ['title'],
    properties: {
      id: { type: 'integer' },
      title: { type: 'string', minLength: 1, maxLength: 300 },
      releaseYear: { type: ['integer', 'null'] },
      reviewCount: { type: 'integer', minimum: 0 },
      averageScore: { type: ['number', 'null'], minimum: 1, maximum: 10 },
    },
  };

  static relationMappings = {
    reviews: {
      relation: BaseModel.HasManyRelation,
      modelClass: 'Review',
      join: { from: 'movies.id', to: 'reviews.movieId' },
    },
  };
}

module.exports = { Movie };
