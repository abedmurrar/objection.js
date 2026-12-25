// Runs the code of a page of the docs, so that a page whose code stops working
// fails the tests.
//
// The ```js blocks of a page run in order, as one program, on the example
// schema of the docs (doc/examples/movies.js) with the rows of `seedMovies()`.
// A block can use what an earlier block of the page declares at its top level.
// Every tab of a `::: code-group`, like ```js [String] and ```js [Object], runs,
// in order, and a marker before the group applies to each of its tabs.
// Comments that the site doesn't show tell the test what else to do:
//
//   <!-- doc-test: skip-page: why -->  The page isn't run.
//   <!-- doc-test: only-page postgres mysql -->
//                                      The page runs only on these databases.
//   <!-- doc-test: skip: why -->       The next block isn't run.
//   <!-- doc-test: throws: text -->    The next block must throw an error whose
//                                      message has the text, if one is given.
//   <!-- doc-test: only postgres mysql -->
//                                      The next block runs only on these
//                                      databases: sqlite, mysql (MySQL and
//                                      MariaDB), mariadb and postgres.
//   <!-- doc-test: run
//   code
//   -->                                Code that runs at this point of the
//                                      page, like data that a block expects.

const fs = require('node:fs');
const path = require('node:path');
const Knex = require('knex');

const AsyncFunction = (async () => {}).constructor;
const repo = path.join(__dirname, '..');
const moviesPath = path.join(repo, 'doc/examples/movies.js');
const Marker = /<!--\s*doc-test:\s*([\w-]+)(?::?[ \t]*([^\n]*?))?(?:\n([\s\S]*?))?\s*-->/y;

// The steps of a page: its ```js blocks and the code of its `run` markers, with
// what the markers before each block say about it.
function parsePage(markdown) {
  const steps = [];
  let skipPage = null;
  let onlyPage = null;
  let pending = {};
  let inGroup = false;
  const token =
    /```js(?:[ \t]+\[[^\]\n]*\])?\n([\s\S]*?)```|^:::[ \t]*code-group[ \t]*$|^:::[ \t]*$|<!--\s*doc-test:/gm;

  for (let match = token.exec(markdown); match; match = token.exec(markdown)) {
    if (match[1] !== undefined) {
      steps.push({ code: match[1], ...pending });

      if (!inGroup) {
        pending = {};
      }

      continue;
    }

    if (match[0].startsWith(':::')) {
      inGroup = match[0].includes('code-group');

      if (!inGroup) {
        pending = {};
      }

      continue;
    }

    Marker.lastIndex = match.index;
    const marker = Marker.exec(markdown);

    if (!marker) {
      throw new Error(
        `a doc-test marker that can't be read: ${markdown.slice(match.index, match.index + 80)}`,
      );
    }

    const [, kind, args = '', body] = marker;
    token.lastIndex = Marker.lastIndex;

    if (kind === 'skip-page') {
      skipPage = args || 'skipped';
    } else if (kind === 'only-page') {
      onlyPage = args.split(/\s+/).filter(Boolean);
    } else if (kind === 'skip') {
      pending.skip = args || 'skipped';
    } else if (kind === 'throws') {
      pending.throws = args || true;
    } else if (kind === 'only') {
      pending.only = args.split(/\s+/).filter(Boolean);
    } else if (kind === 'run') {
      steps.push({ code: [args, body].filter(Boolean).join('\n'), hidden: true });
    } else {
      throw new Error(`unknown doc-test marker "${kind}"`);
    }
  }

  return { skipPage, onlyPage, steps };
}

// The block as a statement of the page's program. Its top-level declarations
// become `var`s of the program, so that later blocks can use them, and declaring
// a name again, as pages do from one example to the next, is no error. The
// rest of the block stays in its own scope.
function blockStatement(code) {
  const shared = code
    .replace(/^class (\w+)/gm, 'var $1 = class $1')
    .replace(/^(async function\*?|function\*) ?(\w+)/gm, 'var $2 = $1 $2')
    .replace(/^(const|let) /gm, 'var ');

  return `{\n${shared}\n}`;
}

function dialectsOf(knex) {
  const client = knex.client.config.client;

  if (client === 'sqlite3' || client === 'better-sqlite3') {
    return ['sqlite'];
  }

  if (client === 'mariadb') {
    return ['mysql', 'mariadb'];
  }

  if (client === 'mysql' || client === 'mysql2') {
    return ['mysql'];
  }

  return ['postgres'];
}

// The tables, or with `type` 'view' the views, of the database.
async function listTables(knex, type = 'table') {
  const [dialect] = dialectsOf(knex);

  if (dialect === 'sqlite') {
    const rows = await knex.raw(
      "select name from sqlite_master where type = ? and name not like 'sqlite_%'",
      [type],
    );
    return rows.map((it) => it.name);
  }

  if (dialect === 'mysql') {
    const rows = await knex('information_schema.tables')
      .select('table_name as name')
      .whereRaw('table_schema = database()')
      // MariaDB's system-versioned tables are 'SYSTEM VERSIONED', not 'BASE TABLE'.
      .where('table_type', type === 'view' ? '=' : '<>', 'VIEW');
    return rows.map((it) => it.name ?? it.NAME);
  }

  const { rows } = await knex.raw(
    type === 'view'
      ? 'select viewname as name from pg_views where schemaname = current_schema()'
      : 'select tablename as name from pg_tables where schemaname = current_schema()',
  );
  return rows.map((it) => it.name);
}

// Drops the tables, in as many passes as their foreign keys need.
async function dropTables(knex, tables) {
  let left = [...tables];

  for (let pass = 0; pass < tables.length + 1 && left.length > 0; ++pass) {
    const failed = [];

    for (const table of left) {
      try {
        await knex.schema.dropTableIfExists(table);
      } catch {
        failed.push(table);
      }
    }

    left = failed;
  }

  if (left.length > 0) {
    throw new Error(`couldn't drop the tables ${left.join(', ')}`);
  }
}

// The example schema's models, loaded again for each page, so that what a
// page changes on them, like their modifiers, stays in that page.
function freshMovies() {
  delete require.cache[require.resolve(moviesPath)];
  return require(moviesPath);
}

async function runPage(knex, file) {
  const objection = require(repo);
  const { onlyPage, steps } = parsePage(fs.readFileSync(file, 'utf8'));
  const dialects = dialectsOf(knex);

  if (onlyPage && !onlyPage.some((it) => dialects.includes(it))) {
    return [];
  }

  const tablesBefore = new Set(await listTables(knex));
  const viewsBefore = new Set(await listTables(knex, 'view'));
  const knexBefore = objection.Model.knex();
  const replicasBefore = objection.Model.replicas();
  const movies = freshMovies();
  const logs = [];
  const subscriptions = [];

  await movies.down(knex);
  await movies.up(knex);
  await seedMovies(knex);
  objection.Model.knex(knex);

  const scope = {
    ...objection,
    ...movies,
    objection,
    knex,
    console: { ...console, log: (...args) => logs.push(args.join(' ')) },
    require: (name) => {
      if (name === 'objection' || name === '@abedmurrar/objection') {
        return objection;
      }

      if (name === 'knex') {
        return Knex;
      }

      if (name === 'node:diagnostics_channel' || name === 'diagnostics_channel') {
        return recordingDiagnosticsChannel(subscriptions);
      }

      return require(name);
    },
  };

  // One program of the steps that run on this database, each step in a
  // `try`, so that a failure names its step.
  const program = steps
    .map((step, i) => ({ step, i }))
    .filter(
      ({ step }) => !step.skip && !(step.only && !step.only.some((it) => dialects.includes(it))),
    )
    .map(
      ({ step, i }) =>
        `__thrown = null;\ntry ${blockStatement(step.code)} catch (err) { __thrown = err; }\n__check(${i}, __thrown);`,
    )
    .join('\n');

  const check = (i, thrown) => {
    const step = steps[i];
    const where = `${path.relative(repo, file)}, ${step.hidden ? 'the hidden code' : 'the code block'} at step ${i + 1}`;

    if (step.throws && !thrown) {
      throw new Error(`${where} should throw, and didn't:\n${step.code}`);
    }

    if (typeof step.throws === 'string' && !thrown.message.includes(step.throws)) {
      thrown.message = `${where} should throw an error with "${step.throws}": ${thrown.message}\n${step.code}`;
      throw thrown;
    }

    if (!step.throws && thrown) {
      thrown.message = `${where}: ${thrown.message}\n${step.code}`;
      throw thrown;
    }
  };

  try {
    let fn;

    try {
      // The program is the body of the function whose parameters are the
      // names of the scope, so that a `var` of the same name, like
      // `const { Model } = require('objection')` in a later block, keeps the
      // value until the block sets it.
      fn = new AsyncFunction(...Object.keys(scope), '__check', `let __thrown;\n${program}`);
    } catch (err) {
      throw syntaxErrorOf(file, steps) || err;
    }

    await fn(...Object.values(scope), check);
  } finally {
    for (const unsubscribe of subscriptions) {
      unsubscribe();
    }

    objection.Model.knex(knexBefore);
    objection.Model.replicas(replicasBefore.slice());
    // The views first: PostgreSQL doesn't drop a table that a view reads,
    // so a page that fails before it drops its view would fail the next ones.
    for (const view of await listTables(knex, 'view')) {
      if (!viewsBefore.has(view)) {
        await knex.schema.dropViewIfExists(view);
      }
    }

    const created = (await listTables(knex)).filter((it) => !tablesBefore.has(it));
    await dropTables(knex, created);
    await movies.down(knex);
  }

  return logs;
}

// `diagnostics_channel`, whose subscriptions end with the page, so that a page
// that traces its queries doesn't trace the tests after it.
function recordingDiagnosticsChannel(subscriptions) {
  const diagnosticsChannel = require('node:diagnostics_channel');

  return {
    ...diagnosticsChannel,
    tracingChannel(name) {
      const channel = diagnosticsChannel.tracingChannel(name);

      return {
        ...channel,
        subscribe(handlers) {
          channel.subscribe(handlers);
          subscriptions.push(() => channel.unsubscribe(handlers));
        },
      };
    },
    subscribe(name, onMessage) {
      diagnosticsChannel.subscribe(name, onMessage);
      subscriptions.push(() => diagnosticsChannel.unsubscribe(name, onMessage));
    },
  };
}

// The step whose code doesn't parse, as an error that names it.
function syntaxErrorOf(file, steps) {
  for (let i = 0; i < steps.length; ++i) {
    try {
      new AsyncFunction(blockStatement(steps[i].code));
    } catch (err) {
      return new SyntaxError(
        `${path.relative(repo, file)}, step ${i + 1}: ${err.message}\n${steps[i].code}`,
      );
    }
  }

  return null;
}

// The rows that the examples of the docs use: people 1 to 6 (Ada Brook, Sam
// Reed, Lia Park, Omar Hale, Nina Cole, Theo Grant), the movies The Long Night,
// Northern Lights and Paper Moons, their cast, producers, reviews and posters.
async function seedMovies(knex) {
  const json = (value) => JSON.stringify(value);

  await knex('agencies').insert([{ name: 'Bright Talent' }, { name: 'Star Agency' }]);
  await knex('people').insert([
    {
      name: 'Ada Brook',
      birthDate: '1970-03-02',
      awards: json(['Best Director']),
      contact: json({ email: 'ada@example.com', phone: '555-0101' }),
    },
    {
      name: 'Sam Reed',
      birthDate: '1985-07-19',
      mentorId: 1,
      awards: json([]),
      contact: json({ email: 'sam@example.com' }),
    },
    {
      name: 'Lia Park',
      birthDate: '1992-11-05',
      awards: json(['Best Actress']),
      contact: json({ email: 'lia@example.com' }),
    },
    {
      name: 'Omar Hale',
      birthDate: '1966-01-30',
      mentorId: null,
      awards: json([]),
      contact: json({}),
    },
    {
      name: 'Nina Cole',
      birthDate: '1999-05-12',
      mentorId: 2,
      awards: json([]),
      contact: json({}),
    },
    {
      name: 'Theo Grant',
      birthDate: '1978-09-23',
      mentorId: null,
      awards: json([]),
      contact: json({}),
    },
  ]);
  await knex('representations').insert([
    { personId: 1, agencyId: 1 },
    { personId: 2, agencyId: 1 },
    { personId: 3, agencyId: 2 },
  ]);
  await knex('studios').insert([
    { name: 'North Pictures', country: 'Canada' },
    { name: 'Harbor Films', country: 'USA' },
  ]);
  await knex('movies').insert([
    {
      title: 'The Long Night',
      releaseYear: 2024,
      runtimeMinutes: 128,
      studioId: 1,
      directorId: 1,
      metadata: json({ budget: 40000000, boxOffice: 95000000, genres: ['drama', 'thriller'] }),
    },
    {
      title: 'Northern Lights',
      releaseYear: 2019,
      runtimeMinutes: 102,
      studioId: 2,
      directorId: 1,
      metadata: json({ budget: 12000000, boxOffice: 30000000, genres: ['drama'] }),
    },
    {
      title: 'Paper Moons',
      releaseYear: 2021,
      runtimeMinutes: 95,
      studioId: 2,
      directorId: 6,
      metadata: json({ budget: 8000000, boxOffice: 5000000, genres: ['comedy'] }),
    },
  ]);
  await knex('movie_actors').insert([
    { movieId: 1, personId: 2, characterName: 'Jonah', billingOrder: 1 },
    { movieId: 1, personId: 3, characterName: 'Mara', billingOrder: 2 },
    { movieId: 2, personId: 3, characterName: 'Elsa', billingOrder: 1 },
    { movieId: 3, personId: 5, characterName: 'Kit', billingOrder: 1 },
    { movieId: 3, personId: 2, characterName: 'Ben', billingOrder: 2 },
  ]);
  await knex('movie_producers').insert([
    { movieId: 1, personId: 4, credit: 'executive producer' },
    { movieId: 2, personId: 4, credit: 'producer' },
    { movieId: 3, personId: 1, credit: 'producer' },
  ]);
  await knex('reviews').insert([
    { movieId: 1, score: 9, body: 'Gripping.' },
    { movieId: 1, score: 7, body: 'Slow start.' },
    { movieId: 2, score: 8, body: 'Beautiful.' },
    { movieId: 3, score: 4, body: 'Not funny.' },
  ]);
  await knex('posters').insert([
    { movieId: 1, url: 'https://example.com/long-night.jpg' },
    { movieId: 2, url: 'https://example.com/northern-lights.jpg' },
  ]);
}

module.exports = { parsePage, runPage, seedMovies };
