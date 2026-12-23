# Jobs

Two jobs over a large MySQL 8.4 table with `@abedmurrar/objection`, run from the command line:

- **An export** of every movie with its reviews to a file, one JSON object per line, with [`stream()`](https://abedmurrar.github.io/objection.js/recipes/streaming): its memory hardly grows with the table.
- **A batch update** that writes the number of reviews and the average score into each movie, a page at a time with [`cursorPage()`](https://abedmurrar.github.io/objection.js/recipes/paging#cursor-pagination) and [`patchMany()`](https://abedmurrar.github.io/objection.js/api/query-builder/mutate-methods#patchmany). It saves its place after each page, so it carries on after Ctrl-C or a crash.

The tables are a part of [the schema of the docs](https://abedmurrar.github.io/objection.js/guide/example-schema): movies and their reviews.

## Run it

You need Node.js 22 or later and Docker.

```sh
cd examples/jobs
npm install
cp .env.example .env
npm run db:up                         # MySQL 8.4 on port 3318, with a database for the tests
npm run migrate
npm run seed -- 200000                # 200,000 made-up movies and about 400,000 reviews
npm run export -- movies.ndjson       # or: npm run export -- movies.ndjson 2000, for the movies from 2000 on
npm run recompute                     # Ctrl-C stops after the page that is running
```

`npm test` runs the tests against the `jobs_test` database: it migrates it from scratch and seeds 2,345 movies first. `npm run db:down` stops MySQL and keeps its data.

## How fast, and how much memory

200,000 movies and 400,000 reviews, on MySQL 8.4 in Docker on a laptop, Node.js 24, the best of two or three runs:

| | Time | Memory of the process at most |
| --- | --- | --- |
| `npm run seed -- 200000` | 6.1 s | |
| `npm run export` with `stream()` | 3.4 s | 146 MB (109 MB for 20,000 movies) |
| The same file from one query with `withGraphFetched('reviews')` | 2.1 s | 600 MB (161 MB for 20,000 movies) |
| `npm run recompute`, 200 pages of 1,000 | 4.4 s (8.1 s on its first run) | 149 MB |

Loading everything at once is faster while it fits in memory. The export uses about the same memory for any number of rows.

## The layout

```text
docker-compose.yml       MySQL, and docker/init.sql, which creates the test database
knexfile.js              the connection, used by the knex CLI and the jobs
migrations/              the movies, their reviews, and job_cursors, where a job keeps its place
bin/                     the commands: seed.js, export.js, recompute.js
src/
  config.js              settings from the environment and .env
  db.js                  the knex instance and its pool
  models/                Movie, Review and JobCursor
  seed.js                made-up data, 1,000 rows a statement
  jobs/export.js         stream(), and fetchGraph() for each batch of 500 movies
  jobs/recompute.js      cursorPage(), patchMany(), and the cursor saved in the same transaction
test/jobs.test.js        both jobs against a real database, with node:test
```

## What it shows

| Where | What |
| --- | --- |
| `src/jobs/export.js` | `for await` over `stream()`, which reads on only as fast as the file takes the lines: `write()` returns false when the file's buffer is full, and the loop waits for `'drain'` |
| `src/jobs/export.js` `writeBatch` | `stream()` can't load relations, since eager loading needs the whole result. `fetchGraph()` loads the reviews of each batch of 500 movies in one query, on a second connection of the pool while the stream holds the first |
| `src/jobs/recompute.js` | `cursorPage()`: each page starts after the last id of the one before, so page 200 is as fast as page 1, and movies inserted or deleted meanwhile don't make it skip or repeat one |
| `src/jobs/recompute.js` | `patchMany()` writes each movie's own values in one statement for each 500 rows, and the cursor is saved in the same transaction: a page is either written and saved, or neither |
| `bin/recompute.js` | Ctrl-C finishes the running page, then stops; the next run carries on from the saved cursor, and a run after the end starts over |
| `test/jobs.test.js` | A crash in the middle of a page, made with `t.mock.method()`, leaves that page unwritten, and the next run writes it |

Things to know when you write your own:

- **Run `ANALYZE TABLE` after a bulk load into new tables.** Until InnoDB counts the rows of each index again, its statistics describe the empty tables. Here, MySQL then read the reviews of each batch of 500 movies with a scan of the whole table instead of the index on `movieId`: 118 ms a batch instead of 7 ms, and the first export after a seed took 46 s instead of 3.4 s. `src/seed.js` ends with `ANALYZE TABLE movies, reviews`.
- **The pool needs a connection for each query in the loop.** The stream holds its connection until the loop ends, so `fetchGraph()` runs on another. `DB_POOL_MAX` is 4 here. With a pool of one, the export fails after knex's 60 seconds with "Knex: Timeout acquiring a connection".
- **Don't write in the stream's transaction.** A stream in a transaction holds the transaction's connection, so a write to the same transaction inside the loop waits for the loop to end, which then never ends (see the [streaming recipe](https://abedmurrar.github.io/objection.js/recipes/streaming#in-a-transaction)). The export only reads; the recompute job reads a page, then writes it.
- **A page is read before the transaction that writes it.** A review added between the two is counted by the next run. For values that must be exact at all times, update them in the same transaction as the reviews instead.

## Configuration

Set in the environment, or in `.env` (see `.env.example`):

| Variable | Default | |
| --- | --- | --- |
| `DB_HOST`, `DB_PORT` | 127.0.0.1, 3318 | |
| `DB_USER`, `DB_PASSWORD`, `DB_NAME` | jobs, jobs, jobs | `npm test` uses `TEST_DB_NAME`, or jobs_test |
| `DB_POOL_MAX` | 4 | Connections in the pool. The export needs two |
| `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` | false | MySQL 8.4's login needs TLS or the server's public key. Only for a database on your own machine; in production, connect over TLS |
