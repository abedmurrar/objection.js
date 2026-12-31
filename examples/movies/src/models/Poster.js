'use strict';

const { BaseModel } = require('./BaseModel');

class Poster extends BaseModel {
  static tableName = 'posters';

  static jsonSchema = {
    type: 'object',
    required: ['url'],
    additionalProperties: false,
    properties: {
      id: { type: 'integer' },
      movieId: { type: 'integer' },
      url: { type: 'string', pattern: '^https?://', maxLength: 255 },
    },
  };
}

module.exports = { Poster };
