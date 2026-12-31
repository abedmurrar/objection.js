'use strict';

const { BaseModel } = require('./BaseModel');

class Studio extends BaseModel {
  static tableName = 'studios';

  static jsonSchema = {
    type: 'object',
    required: ['name'],
    additionalProperties: false,
    properties: {
      id: { type: 'integer' },
      name: { type: 'string', minLength: 1, maxLength: 255 },
      country: { type: ['string', 'null'], maxLength: 255 },
    },
  };

  static relationMappings = {
    movies: {
      relation: BaseModel.HasManyRelation,
      modelClass: 'Movie',
      join: { from: 'studios.id', to: 'movies.studioId' },
    },
  };
}

module.exports = { Studio };
