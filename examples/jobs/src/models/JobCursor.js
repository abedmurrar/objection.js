'use strict';

const { BaseModel } = require('./BaseModel');

// Where a job is in the table: the `next` cursor of the last page it finished.
class JobCursor extends BaseModel {
  static tableName = 'job_cursors';
  static idColumn = 'job';
}

module.exports = { JobCursor };
