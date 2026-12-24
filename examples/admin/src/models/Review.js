'use strict';

const softDelete = require('@abedmurrar/objection-soft-delete');
const { BaseModel } = require('./BaseModel');

class Review extends softDelete()(BaseModel) {
  static tableName = 'reviews';
}

module.exports = { Review };
