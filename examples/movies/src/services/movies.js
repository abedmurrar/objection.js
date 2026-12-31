'use strict';

const { Movie } = require('../models');

// What a client may send in a graph: a movie with its cast, producers, poster,
// director and studio. Anything else, like a movie's reviews, is rejected.
const WRITABLE_GRAPH = '[actors, producers, poster, director, studio]';

// The relations of a movie's page. The cast and the producers have no
// `summary`: a many-to-many query with a select of its own leaves out the
// join table's columns, `characterName`, `billingOrder` and `credit`.
const DETAIL_GRAPH = '[director(summary), studio, poster, actors, producers, reviews(newestFirst)]';

// A page of movies with their average score, filtered by title, release year
// and the name of an actor.
async function listMovies({ page, pageSize, title, from, to, actor }) {
  const query = Movie.query()
    .modify('summary')
    .modify('withAverageScore')
    .modify('releasedBetween', from, to)
    .orderBy('movies.title')
    .orderBy('movies.id');

  if (title !== undefined) {
    query.where('movies.title', 'like', `%${escapeLike(title)}%`);
  }

  if (actor !== undefined) {
    // A subquery, so that a movie with two matching actors is listed once.
    query.whereExists(Movie.relatedQuery('actors').modify('nameContains', actor));
  }

  // `page()` runs the query and a count of all the rows it would find.
  return query.page(page, pageSize);
}

// A movie with everything its page shows, in one query per relation.
async function getMovie(id) {
  return Movie.query().findById(id).withGraphFetched(DETAIL_GRAPH).throwIfNotFound();
}

// Creates a movie and its relations in one transaction. People and studios
// that have an `id` are related, not created: `{ id: 3, characterName: 'Ann' }`
// in `actors` adds person 3 to the cast.
async function createMovie(graph) {
  return Movie.transaction(async (trx) => {
    const movie = await Movie.query(trx)
      .allowGraph(WRITABLE_GRAPH)
      .insertGraph(graph, { relate: ['actors', 'producers', 'director', 'studio'] });

    return Movie.query(trx).findById(movie.id).withGraphFetched(DETAIL_GRAPH);
  });
}

// Changes the columns of a movie. The patch is validated against the parts of
// the schema it has, so a patch needs no `title`. An `id` in it would change the movie's.
async function patchMovie(id, { id: _, ...patch }) {
  return Movie.query().patchAndFetchById(id, patch).throwIfNotFound();
}

// Replaces the cast with `actors`, a list of `{ id, characterName,
// billingOrder }`. People who aren't in the list are removed from the cast,
// new ones are added, and the extra columns of the others are updated. The
// people themselves aren't changed.
async function replaceCast(id, actors) {
  return Movie.transaction(async (trx) => {
    await Movie.query(trx)
      .allowGraph('actors')
      .upsertGraph(
        { id, actors },
        { relate: true, unrelate: true, noInsert: ['actors'], noDelete: ['actors'] },
      );

    // With a select, the join table's columns are selected by name.
    return Movie.relatedQuery('actors', trx)
      .for(id)
      .select(
        'people.id',
        'people.name',
        'movie_actors.characterName',
        'movie_actors.billingOrder',
      );
  });
}

async function deleteMovie(id) {
  // The reviews, poster and cast rows go with it: their foreign keys cascade.
  const deleted = await Movie.query().deleteById(id);

  if (deleted === 0) {
    throw Movie.createNotFoundError({});
  }
}

// Adds a review to a movie. `relatedQuery().for()` sets `movieId`; a movie
// that doesn't exist fails on the foreign key.
async function addReview(movieId, review) {
  return Movie.relatedQuery('reviews').for(movieId).insert(review);
}

// The movies with the best average score, with at least `minReviews` reviews:
// a join and a group by, through the relation.
async function topRated({ limit, minReviews }) {
  return Movie.query()
    .select('movies.id', 'movies.title')
    .avg('reviews.score as averageScore')
    .count('reviews.id as reviewCount')
    .joinRelated('reviews')
    .groupBy('movies.id', 'movies.title')
    .having('reviewCount', '>=', minReviews)
    .orderBy('averageScore', 'desc')
    .orderBy('movies.id')
    .limit(limit);
}

function escapeLike(text) {
  return text.replace(/[\\%_]/g, '\\$&');
}

module.exports = {
  listMovies,
  getMovie,
  createMovie,
  patchMovie,
  replaceCast,
  deleteMovie,
  addReview,
  topRated,
};
