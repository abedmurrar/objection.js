'use strict';

const { Studio } = require('../models');

// Every studio with the number of its movies, counted in a subquery.
async function listStudios() {
  return Studio.query()
    .select('studios.*', Studio.relatedQuery('movies').count().as('movieCount'))
    .orderBy('studios.name');
}

module.exports = { listStudios };
