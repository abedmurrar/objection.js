'use strict';

const { BaseModel } = require('./BaseModel');

class Review extends BaseModel {
  static tableName = 'reviews';

  static jsonSchema = {
    type: 'object',
    required: ['score'],
    properties: {
      id: { type: 'integer' },
      movieId: { type: 'integer' },
      score: { type: 'integer', minimum: 1, maximum: 10 },
      body: { type: ['string', 'null'] },
    },
  };

  static modifiers = {
    newestFirst(query) {
      query.orderBy('createdAt', 'desc').orderBy('id', 'desc');
    },
  };
}

module.exports = { Review };
