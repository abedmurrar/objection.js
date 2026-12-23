'use strict';

const { Movie, Review, JobCursor } = require('../models');

const JOB = 'recompute-review-stats';

// Writes the number of reviews and the average score into each movie, a page
// of movies at a time, and saves where it is after each page. Stop it at any
// time, or let it crash: the next run carries on after the last page that it
// finished, and a run after the end starts over from the first movie.
//
// `cursorPage()` asks for the movies after the last id of the previous page,
// so page 1,000 is as fast as page 1, and movies that are inserted or deleted
// meanwhile don't make it skip or repeat any. Each page's movies are written
// with `patchMany()`, one statement for each 500 rows, in the same
// transaction as the cursor: a page is either written and saved, or neither.
async function recomputeReviewStats({ pageSize = 1000, maxPages = Infinity, onPage } = {}) {
  const saved = await JobCursor.query().findById(JOB);
  let after = saved?.cursor ?? undefined;
  let pages = 0;
  let movies = 0;

  while (pages < maxPages) {
    const page = await Movie.query().select('id').orderBy('id').cursorPage(pageSize, after);
    const rows = await statsOf(page.results.map((movie) => movie.id));

    await Movie.transaction(async (trx) => {
      await Movie.query(trx).patchMany(rows);
      await JobCursor.query(trx)
        .insert({ job: JOB, cursor: page.next, updatedAt: new Date() })
        .onConflict('job')
        .merge();
    });

    pages += 1;
    movies += rows.length;
    after = page.next;
    onPage?.({ pages, movies });

    if (page.next === null) {
      break;
    }
  }

  return { pages, movies, done: after === null };
}

// The new values of the movies with these ids, read with one grouped query.
// A review written between this read and the write is counted by the next run.
async function statsOf(ids) {
  if (ids.length === 0) {
    return [];
  }

  const stats = await Review.query()
    .select('movieId')
    .count('* as reviewCount')
    .avg('score as averageScore')
    .whereIn('movieId', ids)
    .groupBy('movieId');

  const byMovie = new Map(stats.map((row) => [row.movieId, row]));

  return ids.map((id) => {
    const row = byMovie.get(id);

    return {
      id,
      reviewCount: row ? row.reviewCount : 0,
      averageScore: row ? Math.round(row.averageScore * 100) / 100 : null,
    };
  });
}

module.exports = { recomputeReviewStats, JOB };
