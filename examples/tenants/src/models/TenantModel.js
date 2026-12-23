'use strict';

const { Model } = require('@abedmurrar/objection');

// The base class of the models of a tenant's database. It has no knex instance
// of its own: a query through these classes, instead of the bound copies in
// `req.models`, throws "no database connection available" instead of running
// in some other tenant's database.
class TenantModel extends Model {
  // `modelPaths` lets a relation name its model class by file name ('Movie').
  // The bound copy of a model binds its related models to the same database.
  static modelPaths = [__dirname];

  // `first()` adds `LIMIT 1` to the SQL, so the database stops at one row.
  static useLimitInFirst = true;
}

module.exports = { TenantModel };
