'use strict';

const { BaseModel } = require('./BaseModel');

class Review extends BaseModel {
  static tableName = 'reviews';

  // A request can't set `createdAt` and `updatedAt`: with `additionalProperties: false`,
  // a property that isn't here is an error.
  static jsonSchema = {
    type: 'object',
    required: ['score'],
    additionalProperties: false,
    properties: {
      id: { type: 'integer' },
      movieId: { type: 'integer' },
      score: { type: 'integer', minimum: 1, maximum: 10 },
      body: { type: ['string', 'null'], maxLength: 10000 },
    },
  };

  static modifiers = {
    newestFirst(query) {
      query.orderBy('createdAt', 'desc').orderBy('id', 'desc');
    },
  };

  // `createdAt` has a default in the database. `updatedAt` is set by every
  // patch and update.
  $beforeUpdate() {
    this.updatedAt = new Date();
  }

  static relationMappings = {
    movie: {
      relation: BaseModel.BelongsToOneRelation,
      modelClass: 'Movie',
      join: { from: 'reviews.movieId', to: 'movies.id' },
    },
  };
}

module.exports = { Review };
