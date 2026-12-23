'use strict';

// The jobs against a real MySQL: `npm test` runs them on the jobs_test
// database, which it migrates from scratch and seeds with 2,345 movies.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { knex } = require('../src/db');
const { seed, reviewsOf } = require('../src/seed');
const { JobCursor } = require('../src/models');
const { exportMovies } = require('../src/jobs/export');
const { recomputeReviewStats, JOB } = require('../src/jobs/recompute');

const COUNT = 2345;

before(async () => {
  await knex.migrate.rollback(undefined, true);
  await knex.migrate.latest();
  await seed(COUNT);
});

after(async () => {
  await knex.destroy();
});

// Runs the export into memory, with a reader that takes its time, so that the
// export has to wait for 'drain'.
async function exportToLines(options) {
  const out = new PassThrough({ highWaterMark: 1024 });
  const chunks = [];

  out.on('data', (chunk) => {
    chunks.push(chunk);
    out.pause();
    setImmediate(() => out.resume());
  });

  const count = await exportMovies(out, options);
  out.end();
  await new Promise((resolve) => out.on('end', resolve));

  const lines = Buffer.concat(chunks).toString('utf8').trimEnd().split('\n');
  return { count, movies: lines.map((line) => JSON.parse(line)) };
}

// The movies whose stored stats differ from their reviews.
async function wrongStats() {
  const rows = await knex.raw(`
    select m.id from movies m
    left join (
      select movieId, count(*) as n, round(avg(score), 2) as average from reviews group by movieId
    ) r on r.movieId = m.id
    where m.reviewCount <> coalesce(r.n, 0) or not (m.averageScore <=> r.average)
  `);
  return rows[0].map((row) => row.id);
}

test('the export writes every movie with its reviews, in the order of the ids', async () => {
  const { count, movies } = await exportToLines({ batchSize: 100 });

  assert.equal(count, COUNT);
  assert.equal(movies.length, COUNT);
  assert.deepEqual(
    movies.map((movie) => movie.id),
    Array.from({ length: COUNT }, (_, i) => i + 1),
  );

  for (const movie of [movies[0], movies[1], movies[1233], movies[COUNT - 1]]) {
    const expected = reviewsOf(movie.id)
      .reverse()
      .map((review) => [review.score, review.body]);
    assert.deepEqual(
      movie.reviews.map((review) => [review.score, review.body]),
      expected,
      `movie ${movie.id}`,
    );
  }

  assert.equal(
    movies.reduce((sum, movie) => sum + movie.reviews.length, 0),
    (await knex('reviews').count({ n: '*' }))[0].n,
  );
});

test('the export of the movies from a year on', async () => {
  const { count, movies } = await exportToLines({ fromYear: 2020 });
  const expected = (await knex('movies').where('releaseYear', '>=', 2020).count({ n: '*' }))[0].n;

  assert.equal(count, expected);
  assert.ok(movies.every((movie) => movie.releaseYear >= 2020));
});

test('the recompute job stops after some pages, and carries on from there', async () => {
  assert.equal((await wrongStats()).length > 1000, true);

  const first = await recomputeReviewStats({ pageSize: 500, maxPages: 2 });
  assert.deepEqual(first, { pages: 2, movies: 1000, done: false });
  assert.equal(Math.min(...(await wrongStats())) > 1000, true);
  assert.notEqual((await JobCursor.query().findById(JOB)).cursor, null);

  const rest = await recomputeReviewStats({ pageSize: 500 });
  assert.deepEqual(rest, { pages: 3, movies: COUNT - 1000, done: true });
  assert.deepEqual(await wrongStats(), []);
  assert.equal((await JobCursor.query().findById(JOB)).cursor, null);
});

test('a run after the end starts over, and finds the changes since', async (t) => {
  await knex('reviews').insert({ movieId: 7, score: 10, body: 'Late review' });
  assert.deepEqual(await wrongStats(), [7]);

  const pages = [];
  const run = await recomputeReviewStats({ pageSize: 1000, onPage: (it) => pages.push(it.movies) });

  assert.deepEqual(run, { pages: 3, movies: COUNT, done: true });
  assert.deepEqual(pages, [1000, 2000, COUNT]);
  assert.deepEqual(await wrongStats(), []);
});

test('a page that fails writes nothing, and the next run does it again', async (t) => {
  await knex('movies').update({ reviewCount: 0, averageScore: null });
  await knex('job_cursors').del();

  // The second page fails when it saves its cursor, after its patchMany().
  let saves = 0;
  const query = JobCursor.query.bind(JobCursor);
  t.mock.method(JobCursor, 'query', (...args) => {
    const builder = query(...args);

    builder.onBuild((it) => {
      if (it.isInsert() && ++saves === 2) {
        throw new Error('crash in page 2');
      }
    });

    return builder;
  });

  await assert.rejects(recomputeReviewStats({ pageSize: 1000 }), /crash in page 2/);
  t.mock.restoreAll();

  // Page 1 is written and saved; page 2 is rolled back.
  const wrong = await wrongStats();
  assert.equal(Math.min(...wrong) > 1000, true);
  assert.equal(
    wrong.some((id) => id <= 2000),
    true,
  );

  const run = await recomputeReviewStats({ pageSize: 1000 });
  assert.deepEqual(run, { pages: 2, movies: COUNT - 1000, done: true });
  assert.deepEqual(await wrongStats(), []);
});
