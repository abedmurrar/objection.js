'use strict';

// Lists the functions whose CPU instructions per operation differ most between
// two checkouts, for scenarios whose totals in `bench/count.js` differ and it
// isn't clear why. Counts each function with valgrind's callgrind, in processes
// run exactly like those of count.js, so that V8 compiles the same code:
//
//   node bench/count-functions.js --baseline ../main --filter 'find 1 row'
//
// Run in CI by the `count-functions` workflow
// (.github/workflows/count-functions.yml), where valgrind is installed and its
// counts repeat.
//
// V8 compiles JavaScript while it runs, into memory that has no symbols, so
// Node writes the address and name of each piece of code it compiles to
// /tmp/perf-<pid>.map (`--perf-basic-prof`), and the instructions callgrind
// counts at those addresses are given to that name. A function's name keeps
// the tier V8 compiled it to: `~` interpreted, `^` baseline (Sparkplug), `+`
// Maglev and `*` TurboFan. The bytecode of interpreted functions runs in V8's
// bytecode handlers (`Builtins_*Handler`), which are counted as such. A first
// table adds up the JavaScript of each file and the parts of V8.
//
// Like count.js, each scenario runs `warmup` times, and `warmup + iterations`
// times, in new processes, and a function's count per operation is the
// difference divided by `iterations`.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const { listCases, parseArgs, table } = require('./harness');

const opt = parseArgs(process.argv.slice(2), {
  baseline: '',
  lib: path.join(__dirname, '..'),
  filter: '',
  target: 3e8,
  top: 30,
  jobs: os.availableParallelism(),
});

// The checkouts' paths, removed from the names of their files.
let roots = [];

// Runs a scenario under callgrind, with the flags of count.js, and returns the
// instructions of each function.
async function profile(testCase, lib, warmup, iterations) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'profile-'));
  const outFile = path.join(dir, 'callgrind.out');
  const args = [
    '--tool=callgrind',
    `--callgrind-out-file=${outFile}`,
    // An instruction's address, to find the JavaScript function it's in.
    '--dump-instr=yes',
    // Names and positions in full on every line, which is simpler to read.
    '--compress-strings=no',
    '--compress-pos=no',
    process.execPath,
    '--single-threaded',
    '--hash-seed=1',
    '--random-seed=1',
    '--initial-old-space-size=512',
    '--no-allocation-site-pretenuring',
    '--expose-gc',
    '--perf-basic-prof',
    // A copy of the interpreter's entry for each interpreted function, in the
    // map under the function's name, instead of one for all of them.
    '--interpreted-frames-native-stack',
    // Code stays where it was compiled, at the address in the map.
    '--no-compact-code-space',
    path.join(__dirname, 'count-worker.js'),
    testCase.scenarioFile,
    testCase.name,
    path.resolve(lib),
    String(warmup),
    String(iterations),
  ];

  const pid = await new Promise((resolve, reject) => {
    // In `dir`, where `--perf-basic-prof` also writes V8's log.
    const proc = spawn('valgrind', args, { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';

    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (data) => {
      stderr += data;
    });
    proc.on('error', reject);
    proc.on('close', (status) => {
      if (status === 0) {
        resolve(proc.pid);
      } else {
        reject(new Error(`${testCase.name} failed:\n${stderr}`));
      }
    });
  });

  // valgrind runs the program in its own process, whose pid Node writes in the
  // map's name.
  const mapFile = `/tmp/perf-${pid}.map`;

  try {
    return await readCallgrind(outFile, readPerfMap(mapFile));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(mapFile, { force: true });
  }
}

// The pieces of code in a map of lines `<start> <size> <name>`, in hex, sorted
// by their start. Code that V8 freed can be reused by code compiled later,
// which comes later in the map: `index` tells which is newer.
function readPerfMap(file) {
  const entries = [];
  let maxSize = 0;

  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const match = /^([0-9a-f]+) ([0-9a-f]+) (.*)$/.exec(line);

      if (match) {
        const size = Number.parseInt(match[2], 16);
        entries.push({
          start: BigInt(`0x${match[1]}`),
          end: BigInt(`0x${match[1]}`) + BigInt(size),
          name: match[3],
          index: entries.length,
        });
        maxSize = Math.max(maxSize, size);
      }
    }
  }

  entries.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.index - b.index));
  return { entries, maxSize: BigInt(maxSize), cache: new Map() };
}

// The name of the newest piece of code at `address`, or null.
function lookUp(map, address) {
  const cached = map.cache.get(address);

  if (cached !== undefined) {
    return cached;
  }

  const addr = BigInt(address);
  const { entries } = map;
  let lo = 0;
  let hi = entries.length;

  // The first entry that starts after `addr`.
  while (lo < hi) {
    const mid = (lo + hi) >> 1;

    if (entries[mid].start <= addr) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  let found = null;

  for (let i = lo - 1; i >= 0 && entries[i].start + map.maxSize > addr; --i) {
    if (entries[i].end > addr && (!found || entries[i].index > found.index)) {
      found = entries[i];
    }
  }

  const name = found ? found.name : null;
  map.cache.set(address, name);
  return name;
}

// `JS:*'createModels /…/lib/queryBuilder/QueryBuilder.js:1735:22` becomes
// `createModels lib/queryBuilder/QueryBuilder.js [*']`, the same in both
// checkouts, whose lines differ.
function normalize(name) {
  let rest = name;

  for (const root of roots) {
    rest = rest.split(`${root}/`).join('');
  }

  const js = /^JS:([~^+*'"]*)(.*?) (\S+?)(?::\d+)*$/.exec(rest);

  if (js) {
    return `${js[2] || '(anonymous)'} ${js[3]} [${js[1]}]`;
  }

  // V8 copies its builtins next to the code it compiles, where they have no
  // symbol, and names the copies `Builtin:<name>` in the map.
  return rest.replace(/^Builtin:/, 'Builtins_').replace(/(:\d+)+$/, '');
}

// The instructions of each function in a callgrind file written with
// `--dump-instr=yes --compress-strings=no --compress-pos=no`. A cost line is
// `<address> <line> <instructions>`. The line after `calls=` is the cost of the
// call, which callgrind also counts in the function called: it's skipped.
async function readCallgrind(file, map) {
  const counts = new Map();
  const lines = readline.createInterface({ input: fs.createReadStream(file) });
  let object = '';
  let fn = '';
  let unnamed = false;
  let skipNext = false;
  let total = 0;

  for await (const line of lines) {
    if (line.startsWith('0x')) {
      if (skipNext) {
        skipNext = false;
        continue;
      }

      const [address, , ir] = line.split(' ');
      const count = Number(ir || 0);
      let key = fn;

      if (unnamed) {
        const name = lookUp(map, address);
        key = name ? normalize(name) : `(code without a name in ${path.basename(object)})`;
      }

      counts.set(key, (counts.get(key) || 0) + count);
      total += count;
    } else if (line.startsWith('fn=')) {
      // Without the `'2` that callgrind adds to a function called by itself.
      fn = line.slice(3).replace(/'\d+$/, '');
      // callgrind names code without a symbol by its address.
      unnamed = /^0x[0-9a-f]+$/.test(fn);
    } else if (line.startsWith('ob=')) {
      object = line.slice(3);
    } else if (line.startsWith('calls=')) {
      skipNext = true;
    } else if (line.startsWith('totals:')) {
      const totals = Number(line.split(/\s+/)[1]);

      if (totals !== total) {
        throw new Error(`${file}: the functions add up to ${total} instructions, not ${totals}`);
      }
    }
  }

  counts.set(TOTAL, total);
  return counts;
}

const TOTAL = '(all)';

// Where a function's instructions go: the JavaScript of a file, or a part of V8.
function areaOf(key) {
  const js = / (\S+\.[cm]?js|node:\S+) \[[^\]]*\]$/.exec(key);

  if (js) {
    return `JavaScript in ${js[1]}`;
  }

  if (/^(Builtins_|BytecodeHandler:)/.test(key)) return 'V8 builtins and bytecode handlers';
  if (/^v8::internal::(compiler|turboshaft)::/.test(key)) return 'V8 compiling, TurboFan';
  if (/^v8::internal::maglev::/.test(key)) return 'V8 compiling, Maglev';
  if (/^v8::internal::baseline::/.test(key)) return 'V8 compiling, baseline';
  if (/Scaveng|MarkCompact|Sweep|heap::|::Heap::|::Factory::|Allocat/.test(key)) {
    return 'V8 allocating and collecting garbage';
  }
  if (/^v8::/.test(key)) return 'V8, other';
  return 'other native code';
}

// A C++ name without its arguments and template arguments, which make it long.
function shortName(key) {
  if (!/^[\w:<>]*::/.test(key)) {
    return key.length > 120 ? `${key.slice(0, 119)}…` : key;
  }

  let name = key;
  let previous;

  do {
    previous = name;
    name = name.replace(/<[^<>]*>/g, '').replace(/\([^()]*\)/g, '');
  } while (name !== previous);

  return name
    .replace(/ \[clone [^\]]*\]/g, '')
    .replace(/^.* (?=\S+$)/, '')
    .replaceAll('::::', '::');
}

// The instructions per operation of each function.
function perOp(warm, full, iterations) {
  const result = new Map();

  for (const key of new Set([...warm.keys(), ...full.keys()])) {
    result.set(key, ((full.get(key) || 0) - (warm.get(key) || 0)) / iterations);
  }

  return result;
}

// Runs `fns`, at most `opt.jobs` at a time.
async function all(fns) {
  const results = new Array(fns.length);
  let next = 0;

  async function work() {
    while (next < fns.length) {
      const i = next++;
      results[i] = await fns[i]();
    }
  }

  await Promise.all(Array.from({ length: Math.min(opt.jobs, fns.length) }, work));
  return results;
}

function format(n) {
  const abs = Math.abs(n);
  if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return n.toFixed(0);
}

function signed(n) {
  return `${n >= 0 ? '+' : ''}${format(n)}`;
}

// The functions whose counts differ most, by `keyOf`.
function rows(before, after, keyOf) {
  const sums = new Map();

  for (const [side, counts] of [
    ['before', before],
    ['after', after],
  ]) {
    for (const [key, value] of counts) {
      if (key === TOTAL) continue;
      const k = keyOf(key);
      const sum = sums.get(k) || { before: 0, after: 0 };
      sum[side] += value;
      sums.set(k, sum);
    }
  }

  return [...sums]
    .map(([key, { before, after }]) => ({ key, before, after, change: after - before }))
    .filter((row) => Math.abs(row.change) >= 0.5)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
    .slice(0, Number(opt.top))
    .map((row) => [shortName(row.key), format(row.before), format(row.after), signed(row.change)]);
}

async function measure(testCase) {
  // As in count.js: the iterations for about `target` instructions, the same
  // for both checkouts.
  const [short, shorter] = await all([
    () => profile(testCase, opt.baseline, 100, 200),
    () => profile(testCase, opt.baseline, 100, 0),
  ]);
  const estimate = (short.get(TOTAL) - shorter.get(TOTAL)) / 200;
  const iterations = Math.min(
    20000,
    Math.max(300, Math.round(Number(opt.target) / Math.max(estimate, 1))),
  );
  const warmup = Math.round(iterations / 2);

  const [beforeWarm, beforeFull, afterWarm, afterFull] = await all([
    () => profile(testCase, opt.baseline, warmup, 0),
    () => profile(testCase, opt.baseline, warmup, iterations),
    () => profile(testCase, opt.lib, warmup, 0),
    () => profile(testCase, opt.lib, warmup, iterations),
  ]);

  const before = perOp(beforeWarm, beforeFull, iterations);
  const after = perOp(afterWarm, afterFull, iterations);
  const totalBefore = before.get(TOTAL);
  const totalAfter = after.get(TOTAL);
  const change = ((totalAfter - totalBefore) / totalBefore) * 100;
  const header = [['function', 'before', 'after', 'change']];

  return [
    `## ${testCase.name}`,
    '',
    `${iterations} iterations after ${warmup}. Instructions per operation: ${format(totalBefore)} before, ${format(totalAfter)} after (${change >= 0 ? '+' : ''}${change.toFixed(1)}%).`,
    '',
    'Where they changed:',
    '',
    '```',
    table([['area', 'before', 'after', 'change'], ...rows(before, after, areaOf)]),
    '```',
    '',
    'The functions whose instructions per operation changed most, with the tier V8 compiled them to:',
    '',
    '```',
    table([...header, ...rows(before, after, (key) => key)]),
    '```',
    '',
    'The same, whatever the tier:',
    '',
    '```',
    table([...header, ...rows(before, after, (key) => key.replace(/ \[[^\]]*\]$/, ''))]),
    '```',
    '',
  ].join('\n');
}

async function main() {
  if (!opt.baseline || !opt.filter) {
    console.error(
      'Usage: node bench/count-functions.js --baseline <path to an objection checkout> --filter <scenarios>',
    );
    process.exit(1);
  }

  // With the checkout this runs in, where the checkouts' node_modules may link.
  roots = [opt.baseline, opt.lib, path.join(__dirname, '..')].flatMap((dir) => [
    path.resolve(dir),
    fs.realpathSync(dir),
  ]);
  const cases = listCases(new RegExp(opt.filter));

  if (!cases.length) {
    throw new Error(`No scenario matches ${opt.filter}`);
  }

  console.log(
    `# Instructions per function\n\nBefore: ${opt.baseline}. After: ${opt.lib}. Tiers: \`~\` interpreted, \`^\` baseline, \`+\` Maglev, \`*\` TurboFan.\n`,
  );

  for (const testCase of cases) {
    console.log(await measure(testCase));
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { readCallgrind, readPerfMap, lookUp, normalize, areaOf, shortName };
