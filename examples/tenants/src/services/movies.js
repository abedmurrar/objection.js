'use strict';

// The queries of a tenant's catalog. Each function takes the models of the
// request's tenant (`req.models`), never the classes from models/: those have
// no database, so a mistake throws instead of reading another tenant's rows.

async function listMovies({ Movie }) {
  return Movie.query()
    .withGraphFetched('actors')
    .modifyGraph('actors', (query) => query.orderBy('name'))
    .orderBy('title')
    .orderBy('id');
}

async function getMovie({ Movie }, id) {
  return Movie.query()
    .findById(id)
    .withGraphFetched('[actors, reviews(newestFirst)]')
    .throwIfNotFound();
}

// A movie with its actors, in one transaction: the people given by id are
// related, the others are inserted. `Movie.transaction()` runs on the bound
// class's knex, so on the tenant's database, and the models bound to the
// transaction write there too.
async function createMovie({ Movie }, data) {
  return Movie.transaction(async (trx) =>
    Movie.query(trx)
      .allowGraph('actors')
      .insertGraph(data, { relate: ['actors'] }),
  );
}

async function addReview({ Movie }, movieId, data) {
  await Movie.query().findById(movieId).throwIfNotFound();
  return Movie.relatedQuery('reviews').for(movieId).insert(data);
}

module.exports = { listMovies, getMovie, createMovie, addReview };
