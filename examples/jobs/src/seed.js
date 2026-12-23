'use strict';

const { knex } = require('./db');

const WORDS = [
  'Quiet',
  'Harbor',
  'Northern',
  'Lights',
  'Paper',
  'Orchards',
  'Glass',
  'Weather',
  'Long',
  'Field',
  'Salt',
  'Roads',
];

// The reviews of movie `id`: 0 to 4 of them, with scores from 1 to 10. Made
// from the id, so the tests know what to expect.
function reviewsOf(id) {
  const reviews = [];

  for (let i = 0; i < (id * 7) % 5; ++i) {
    reviews.push({
      movieId: id,
      score: ((id * 31 + i * 17) % 10) + 1,
      body: `Review ${i + 1} of movie ${id}`,
    });
  }

  return reviews;
}

// Replaces the data with `count` made-up movies and their reviews. It writes
// with knex, 1,000 rows a statement, without models: the jobs are what this
// example is about, and a seed of 100,000 rows doesn't need validation.
async function seed(count, { log = () => {} } = {}) {
  await knex('job_cursors').del();
  await knex('reviews').del();
  await knex('movies').del();

  for (let start = 1; start <= count; start += 1000) {
    const movies = [];
    const reviews = [];

    for (let id = start; id < Math.min(start + 1000, count + 1); ++id) {
      movies.push({
        id,
        title: `${WORDS[id % WORDS.length]} ${WORDS[(id * 5) % WORDS.length]} ${id}`,
        releaseYear: 1950 + (id % 76),
      });
      reviews.push(...reviewsOf(id));
    }

    await knex.transaction(async (trx) => {
      await trx('movies').insert(movies);

      if (reviews.length !== 0) {
        await trx('reviews').insert(reviews);
      }
    });

    log(`${Math.min(start + 999, count)} movies`);
  }

  // Counts the rows of each index again. Right after a bulk load into new
  // tables, MySQL's statistics still describe the empty tables, and it reads
  // the reviews of 500 movies with a scan of the whole table instead of the
  // index on movieId: the export of 200,000 movies took 46 s instead of 3 s.
  await knex.raw('ANALYZE TABLE movies, reviews');
}

module.exports = { seed, reviewsOf };
