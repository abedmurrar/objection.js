'use strict';

const { BaseModel } = require('./BaseModel');

class Person extends BaseModel {
  static tableName = 'people';
}

module.exports = { Person };
