'use strict';

// Runs a scenario `warmup` times, collects the young generation, runs it
// `iterations` times and exits. Run by count.js under a counter of the instructions of the
// whole process.

const path = require('node:path');

async function main() {
  const [scenarioFile, caseName, lib, warmup, iterations] = process.argv.slice(2);
  const objection = require(path.resolve(lib));
  const factory = require(path.resolve(scenarioFile))[caseName];
  const run = await factory(objection);
  await runTimes(run, Number(warmup));

  // count.js measures the iterations as the difference between a process that
  // runs only the warmup and one that runs both. A scavenge costs about as much
  // as a thousand instructions per iteration of a small query, and whether
  // one fell inside the iterations depended on how full the young generation
  // was when they started, which differed between the two checkouts with
  // where their files are loaded from: the same code counted up to 2.5% more
  // or less. A scavenge empties the young generation, so that the next
  // scavenges fall on the same iterations in both. A full collection did too,
  // but tripled the counts of small queries: the iterations after it compiled
  // code again.
  global.gc({ type: 'minor' });

  await runTimes(run, Number(iterations));

  process.exit(0);
}

async function runTimes(run, n) {
  for (let i = 0; i < n; ++i) {
    const result = run();

    if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
      await result;
    }
  }
}

main().catch((err) => {
  process.stderr.write(String((err && err.stack) || err) + '\n');
  process.exit(1);
});
