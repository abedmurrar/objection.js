'use strict';

const { BaseModel } = require('./BaseModel');

class Agency extends BaseModel {
  static tableName = 'agencies';

  static jsonSchema = {
    type: 'object',
    required: ['name'],
    additionalProperties: false,
    properties: {
      id: { type: 'integer' },
      name: { type: 'string', minLength: 1, maxLength: 255 },
    },
  };

  static relationMappings = {
    clients: {
      relation: BaseModel.ManyToManyRelation,
      modelClass: 'Person',
      join: {
        from: 'agencies.id',
        through: { from: 'representations.agencyId', to: 'representations.personId' },
        to: 'people.id',
      },
    },
  };
}

module.exports = { Agency };
