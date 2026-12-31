'use strict';

const { TenantModel } = require('./TenantModel');

class Review extends TenantModel {
  static tableName = 'reviews';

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
}

module.exports = { Review };
