'use strict';

// Runs a benchmark for two checkouts of objection, `--base` and `--head`, in
// `--rounds` rounds. Each round runs each checkout in its own process, one
// after the other, so that a change in the load of the machine affects both
// alike. The benchmarks of the manual `benchmark` workflow use it: `real-db.js`,
// `cold.js`, `graph.js`, `in-lists.js` and `stream.js`.

const { execFileSync } = require('node:child_process');
const { Session } = require('node:inspector/promises');
const path = require('node:path');

// `worker(lib, isFirst)` measures the checkout in the folder `lib` and resolves
// to its results, where `isFirst` is true for the first run of the head, for what
// is needed once, like a profile. `report({ base, head }, rounds)` prints those of every round.
function compareCheckouts({ file, rounds, worker, report }) {
  const args = parseArgs(process.argv.slice(2));

  if (args.worker) {
    worker(args.lib, args.first === true).then(
      (result) => process.stdout.write(JSON.stringify(result)),
      (err) => {
        console.error(err);
        process.exit(1);
      },
    );
    return;
  }

  const count = Number(args.rounds || rounds);
  const results = { base: [], head: [] };

  for (let round = 0; round < count; round++) {
    for (const name of ['base', 'head']) {
      const lib = path.resolve(args[name]);
      const first = round === 0 && name === 'head' ? ['--first'] : [];
      const out = execFileSync(process.execPath, [file, '--worker', '--lib', lib, ...first], {
        encoding: 'utf8',
        maxBuffer: 64 << 20,
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      results[name].push(JSON.parse(out));
    }
  }

  report(results, count);
}

// The medians of the `times` of each round, as a Markdown table, and then the
// times of each round.
function printTimes(results) {
  const ops = Object.keys(results.base[0].times);

  console.log('| query | base | head | head - base |');
  console.log('| --- | ---: | ---: | ---: |');

  for (const op of ops) {
    const base = median(results.base.map((it) => it.times[op]));
    const head = median(results.head.map((it) => it.times[op]));
    console.log(
      `| ${op} | ${base.toFixed(1)} | ${head.toFixed(1)} | ${(head - base).toFixed(1)} |`,
    );
  }

  console.log('\nEach round, base / head:\n');

  for (const op of ops) {
    const cells = results.base.map(
      (it, i) => `${it.times[op].toFixed(1)} / ${results.head[i].times[op].toFixed(1)}`,
    );
    console.log(`- ${op}: ${cells.join(', ')}`);
  }
}

function printStatements(statements) {
  console.log('\nThe statements of one run of each, head:\n');

  for (const [op, sql] of Object.entries(statements)) {
    console.log(`- ${op}: ${sql.map((it) => `\`\` ${it} \`\``).join(', ')}`);
  }
}

// The mean time of each of `ops`, in µs, run `count` times one after the other
// after `warmup` runs.
async function timeOps(ops, { warmup, count }) {
  const times = {};

  for (const op of Object.values(ops)) {
    for (let i = 0; i < warmup; i++) await op();
  }

  for (const [name, op] of Object.entries(ops)) {
    const start = process.hrtime.bigint();
    for (let i = 0; i < count; i++) await op();
    times[name] = Number(process.hrtime.bigint() - start) / count / 1000;
  }

  return times;
}

// The SQL that knex sends for one run of each of `ops`.
async function statementsOf(knex, ops) {
  const statements = {};

  for (const [name, op] of Object.entries(ops)) {
    const seen = [];
    const listener = (query) => seen.push(query.sql);
    knex.on('query', listener);
    await op();
    knex.off('query', listener);
    statements[name] = seen;
  }

  return statements;
}

// The functions with the most CPU time of their own in `count` runs of `op`,
// in µs per run, and the total by package. The idle time is in it, which is
// mostly the wait for the database, and the profiler's own calls aren't.
// `steps` has objection's functions with the time of everything they call, once
// for a function that calls itself. What runs after an `await` is a call of its
// own, so an async function has only its part up to the first one, plus the
// parts that V8 lists under its name.
async function profileOf(op, count) {
  const session = new Session();
  session.connect();
  await session.post('Profiler.enable');
  await session.post('Profiler.setSamplingInterval', { interval: 100 });
  await session.post('Profiler.start');
  for (let i = 0; i < count; i++) await op();
  const { profile } = await session.post('Profiler.stop');
  session.disconnect();

  const nodes = new Map(profile.nodes.map((node) => [node.id, node.callFrame]));
  const functions = {};
  const packages = {};
  const steps = {};
  const parents = new Map();

  for (const node of profile.nodes) {
    for (const child of node.children || []) {
      parents.set(child, node.id);
    }
  }

  profile.samples.forEach((id, i) => {
    const { functionName, url, lineNumber } = nodes.get(id);

    if (url === 'node:inspector') {
      return;
    }

    const time = profile.timeDeltas[i] / count;
    const name = `${functionName || '(anonymous)'} ${shortPath(url)}:${lineNumber + 1}`;
    functions[name] = (functions[name] || 0) + time;
    const owner = packageOf(functionName, url);
    packages[owner] = (packages[owner] || 0) + time;

    const seen = new Set();

    for (let at = id; at !== undefined; at = parents.get(at)) {
      const frame = nodes.get(at);

      if (packageOf(frame.functionName, frame.url) === 'objection') {
        seen.add(
          `${frame.functionName || '(anonymous)'} ${shortPath(frame.url)}:${frame.lineNumber + 1}`,
        );
      }
    }

    for (const step of seen) {
      steps[step] = (steps[step] || 0) + time;
    }
  });

  const top = (times, length) =>
    Object.entries(times)
      .sort((a, b) => b[1] - a[1])
      .slice(0, length);
  return { packages: top(packages, 12), functions: top(functions, 30), steps: top(steps, 60) };
}

// The CPU time of each query by package, side by side, and the functions with
// the most time of their own.
function printPackages(profiles) {
  const ops = Object.keys(profiles);
  const packages = new Set(ops.flatMap((op) => profiles[op].packages.map(([name]) => name)));
  const row = (cells) => console.log(`| ${cells.join(' | ')} |`);

  console.log('\nThe CPU time by package, head, µs per query:\n');
  row(['package', ...ops]);
  row(['---', ...ops.map(() => '---:')]);

  for (const name of packages) {
    const times = ops.map((op) => profiles[op].packages.find((it) => it[0] === name)?.[1] ?? 0);
    row([name, ...times.map((time) => time.toFixed(1))]);
  }

  for (const op of ops) {
    const functions = profiles[op].functions.slice(0, 15);
    console.log(`\nThe functions of ${op}, µs of their own:\n`);
    console.log(functions.map(([name, time]) => `- ${time.toFixed(1)} ${name}`).join('\n'));
  }
}

function shortPath(url) {
  return url.replace(/^.*\/node_modules\//, '').replace(/^.*\/lib\//, 'lib/');
}

function packageOf(functionName, url) {
  const inPackage = /\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(url);

  if (inPackage) {
    return inPackage[1];
  }

  if (url === '') {
    return /^\(.*\)$/.test(functionName) ? functionName : 'V8 and Node.js built-ins';
  }

  return url.startsWith('node:') ? 'node' : url.includes('/lib/') ? 'objection' : 'the benchmark';
}

// knex of the checkout, on the MySQL 8.4 of docker-compose.yml, with the
// database of setup-test-db.js.
function mysqlKnex(lib) {
  return require(path.join(lib, 'node_modules/knex'))({
    client: 'mysql2',
    connection: { host: '127.0.0.1', user: 'objection', database: 'objection_test' },
    pool: { min: 1, max: 4 },
  });
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

function parseArgs(argv) {
  const out = {};

  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, '');
    const next = argv[i + 1];
    out[key] = next === undefined || next.startsWith('--') ? true : argv[++i];
  }

  return out;
}

module.exports = {
  compareCheckouts,
  printTimes,
  printStatements,
  printPackages,
  timeOps,
  statementsOf,
  mysqlKnex,
  profileOf,
  median,
};
