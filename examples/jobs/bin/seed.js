'use strict';

// npm run seed -- 100000
const { knex } = require('../src/db');
const { seed } = require('../src/seed');

const count = Number(process.argv[2] ?? 100_000);

if (!Number.isSafeInteger(count) || count < 0) {
  console.error('Usage: npm run seed -- <number of movies>');
  process.exit(2);
}

seed(count, { log: (line) => process.stderr.write(`\r${line}`) })
  .then(() => process.stderr.write('\n'))
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => knex.destroy());
