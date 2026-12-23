'use strict';

const dataTable = require('objection-datatables');
const softDelete = require('@abedmurrar/objection-soft-delete');
const { BaseModel } = require('./BaseModel');

// Both plugins extend the class they're given, so they stack: `dataTable()`
// runs a find, and the soft delete plugin leaves the deleted movies out of it.
//
// `columns` and `relations` are what a request of the table may read, search
// and order by. `internalNote` isn't in them, so the page can't read it, even
// with a request that names it.
class Movie extends dataTable({
  columns: ['id', 'title', 'genre', 'releaseYear'],
  relations: { director: ['name'] },
  maxLength: 50,
})(softDelete()(BaseModel)) {
  static tableName = 'movies';

  static relationMappings = {
    director: {
      relation: BaseModel.BelongsToOneRelation,
      modelClass: 'Person',
      join: { from: 'movies.directorId', to: 'people.id' },
    },

    // The deleted reviews are left out of this relation too.
    reviews: {
      relation: BaseModel.HasManyRelation,
      modelClass: 'Review',
      join: { from: 'movies.id', to: 'reviews.movieId' },
    },
  };
}

module.exports = { Movie };
