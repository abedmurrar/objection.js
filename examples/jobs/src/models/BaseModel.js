'use strict';

const { Model } = require('@abedmurrar/objection');

// The base class of the models. `modelPaths` lets a relation name its model
// class by file name ('Movie'), so the model files don't require each other.
class BaseModel extends Model {
  static modelPaths = [__dirname];
}

module.exports = { BaseModel };
