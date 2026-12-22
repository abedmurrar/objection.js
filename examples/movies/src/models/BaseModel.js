'use strict';

const { Model } = require('@abedmurrar/objection');

// The base class of the models. `modelPaths` lets a relation name its model
// class by file name ('Movie'), so the model files don't require each other.
class BaseModel extends Model {
  static modelPaths = [__dirname];

  // `first()` adds `LIMIT 1` to the SQL, so the database stops at one row.
  static useLimitInFirst = true;
}

module.exports = { BaseModel };
