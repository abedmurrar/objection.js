'use strict';

// npm run recompute [-- pageSize]
const { knex } = require('../src/db');
const { recomputeReviewStats } = require('../src/jobs/recompute');

const pageSize = Number(process.argv[2] ?? 1000);

// Ctrl-C finishes the page that is running, then stops. The next run carries on
// from there.
let stopping = false;
process.on('SIGINT', () => {
  stopping = true;
});

async function main() {
  const started = performance.now();
  let total = { pages: 0, movies: 0, done: false };

  while (!stopping && !total.done) {
    const run = await recomputeReviewStats({ pageSize, maxPages: 1 });
    total = { pages: total.pages + run.pages, movies: total.movies + run.movies, done: run.done };
    process.stderr.write(`\r${total.movies} movies`);
  }

  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  console.error(
    `\n${total.done ? 'Done' : 'Stopped'}: ${total.movies} movies in ${total.pages} pages, ${seconds} s`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => knex.destroy());
