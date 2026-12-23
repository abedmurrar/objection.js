'use strict';

// npm run export -- movies.ndjson [fromYear]
const fs = require('node:fs');
const { finished } = require('node:stream/promises');
const { knex } = require('../src/db');
const { exportMovies } = require('../src/jobs/export');

const [file, fromYear] = process.argv.slice(2);

if (!file) {
  console.error('Usage: npm run export -- <file> [fromYear]');
  process.exit(2);
}

async function main() {
  const started = performance.now();
  const out = fs.createWriteStream(file);
  const count = await exportMovies(out, {
    fromYear: fromYear === undefined ? undefined : Number(fromYear),
  });

  out.end();
  await finished(out);

  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  console.error(`${count} movies written to ${file} in ${seconds} s`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => knex.destroy());
