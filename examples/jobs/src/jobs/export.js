'use strict';

const { once } = require('node:events');
const { Movie } = require('../models');

// Writes the movies, each with its reviews, to `out` as one JSON object per
// line, in the order of their ids. `stream()` yields the movies as MySQL sends
// the rows, so the memory stays flat however large the table is: the query
// reads on only as fast as `out` takes the lines.
//
// `stream()` can't load relations itself, as eager loading needs the whole
// result. So the movies are collected in batches, and `fetchGraph()` loads the
// reviews of each batch in one query. That query runs on a second connection
// of the pool while the stream holds the first one.
async function exportMovies(out, { fromYear, batchSize = 500 } = {}) {
  const query = Movie.query().select('id', 'title', 'releaseYear').orderBy('id');

  if (fromYear !== undefined) {
    query.where('releaseYear', '>=', fromYear);
  }

  let batch = [];
  let count = 0;

  for await (const movie of query.stream()) {
    batch.push(movie);

    if (batch.length === batchSize) {
      count += await writeBatch(out, batch);
      batch = [];
    }
  }

  count += await writeBatch(out, batch);
  return count;
}

async function writeBatch(out, movies) {
  if (movies.length === 0) {
    return 0;
  }

  await Movie.fetchGraph(movies, 'reviews(newestFirst)');

  for (const movie of movies) {
    // `write()` returns false when the buffer of `out` is full: wait until it
    // has room, instead of buffering the whole table in memory.
    if (!out.write(`${JSON.stringify(movie)}\n`)) {
      await once(out, 'drain');
    }
  }

  return movies.length;
}

module.exports = { exportMovies };
