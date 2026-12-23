'use strict';

// The API against a real MySQL. `npm test` uses the tenants_test control
// database and test_tenant_ databases for the tenants, and drops those first.

process.env.ADMIN_TOKEN = 'test-admin-token';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { config } = require('../src/config');
const { controlKnex, destroyAll } = require('../src/db');
const { Movie } = require('../src/models');
const { createApp } = require('../src/app');

const ADMIN = 'test-admin-token';

let server;
let baseUrl;

async function dropTenantDatabases() {
  const rows = await controlKnex('information_schema.SCHEMATA')
    .where('SCHEMA_NAME', 'like', `${config.tenantDbPrefix.replaceAll('_', '\\_')}%`)
    .pluck('SCHEMA_NAME');

  for (const name of rows) {
    await controlKnex.raw('DROP DATABASE ??', [name]);
  }
}

before(async () => {
  assert.equal(config.tenantDbPrefix, 'test_tenant_', 'run the tests with npm test');

  await dropTenantDatabases();
  await controlKnex.migrate.rollback(undefined, true);
  await controlKnex.migrate.latest();

  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }

  await destroyAll();
});

async function api(method, path, { token, body } = {}) {
  const headers = {};

  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }

  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }

  const res = await fetch(baseUrl + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const keys = {};

test('GET /health', async () => {
  assert.deepEqual(await api('GET', '/health'), { status: 200, body: { ok: true } });
});

test('the /tenants routes need the admin token', async () => {
  assert.equal((await api('GET', '/tenants')).status, 401);
  assert.equal((await api('GET', '/tenants', { token: 'wrong' })).status, 401);
  assert.equal((await api('GET', '/tenants', { token: ADMIN })).status, 200);
});

test('POST /tenants creates a tenant and its database, and shows its key once', async () => {
  for (const [slug, name] of [
    ['north', 'North Cinema'],
    ['harbor', 'Harbor Films'],
  ]) {
    const { status, body } = await api('POST', '/tenants', { token: ADMIN, body: { slug, name } });

    assert.equal(status, 201);
    assert.equal(body.slug, slug);
    assert.equal(body.databaseName, `test_tenant_${slug}`);
    assert.equal(body.apiKeyHash, undefined);
    assert.match(body.apiKey, /^[\w-]{32}$/);
    keys[slug] = body.apiKey;
  }

  const tables = await controlKnex('information_schema.TABLES')
    .where('TABLE_SCHEMA', 'test_tenant_north')
    .orderBy('TABLE_NAME')
    .pluck('TABLE_NAME');
  assert.deepEqual(tables, [
    'knex_migrations',
    'knex_migrations_lock',
    'movie_actors',
    'movies',
    'people',
    'reviews',
  ]);

  // Only the hash is stored.
  const stored = await controlKnex('tenants').where('slug', 'north').first();
  assert.notEqual(stored.apiKeyHash, keys.north);
  assert.equal(stored.apiKeyHash.length, 64);
});

test('POST /tenants refuses a slug that is not a safe database name', async () => {
  for (const slug of [
    'North',
    'x',
    'a-b',
    'a; drop database tenants',
    '1abc',
    `a${'b'.repeat(31)}`,
  ]) {
    const { status } = await api('POST', '/tenants', { token: ADMIN, body: { slug, name: 'Bad' } });
    assert.equal(status, 400, slug);
  }
});

test('the tenant routes need a known API key', async () => {
  assert.equal((await api('GET', '/movies')).status, 401);
  assert.equal((await api('GET', '/movies', { token: 'not-a-key' })).status, 401);
  assert.equal((await api('GET', '/movies', { token: ADMIN })).status, 401);
});

let northMovieId;

test('a movie written in one tenant is in its database only', async () => {
  const created = await api('POST', '/movies', {
    token: keys.north,
    body: {
      title: 'The Quiet Harbor',
      releaseYear: 2019,
      actors: [
        { name: 'Lena Holm', characterName: 'Mara' },
        { name: 'Ida Brandt', characterName: 'Tove' },
      ],
    },
  });

  assert.equal(created.status, 201);
  northMovieId = created.body.id;

  const north = await api('GET', '/movies', { token: keys.north });
  assert.deepEqual(
    north.body.map((movie) => [
      movie.title,
      movie.actors.map((actor) => [actor.name, actor.characterName]),
    ]),
    [
      [
        'The Quiet Harbor',
        [
          ['Ida Brandt', 'Tove'],
          ['Lena Holm', 'Mara'],
        ],
      ],
    ],
  );

  const harbor = await api('GET', '/movies', { token: keys.harbor });
  assert.deepEqual(harbor, { status: 200, body: [] });

  // The same id in the other tenant's database is a movie that isn't there.
  assert.equal((await api('GET', `/movies/${northMovieId}`, { token: keys.harbor })).status, 404);

  assert.equal((await controlKnex('test_tenant_north.movies').count({ n: '*' }))[0].n, 1);
  assert.equal((await controlKnex('test_tenant_north.people').count({ n: '*' }))[0].n, 2);
  assert.equal((await controlKnex('test_tenant_harbor.movies').count({ n: '*' }))[0].n, 0);
  assert.equal((await controlKnex('test_tenant_harbor.people').count({ n: '*' }))[0].n, 0);
});

test('a movie relates the people of its own tenant by id, and rolls back where the id is no one', async () => {
  const lena = await controlKnex('test_tenant_north.people').where('name', 'Lena Holm').first('id');

  const created = await api('POST', '/movies', {
    token: keys.north,
    body: { title: 'Paper Orchards', actors: [{ id: lena.id, characterName: 'June' }] },
  });
  assert.equal(created.status, 201);

  const movie = await api('GET', `/movies/${created.body.id}`, { token: keys.north });
  assert.deepEqual(
    movie.body.actors.map((actor) => [actor.id, actor.characterName]),
    [[lena.id, 'June']],
  );

  // The same id in harbor's database is no one: the relate fails there.
  const elsewhere = await api('POST', '/movies', {
    token: keys.harbor,
    body: { title: 'Paper Orchards', actors: [{ id: lena.id }] },
  });
  assert.equal(elsewhere.status, 422);
  assert.equal((await controlKnex('test_tenant_harbor.movies').count({ n: '*' }))[0].n, 0);
});

test('a graph that fails validation writes nothing', async () => {
  const before = (await controlKnex('test_tenant_north.people').count({ n: '*' }))[0].n;

  const { status, body } = await api('POST', '/movies', {
    token: keys.north,
    body: { title: 'Glass Weather', actors: [{ name: '' }] },
  });

  assert.equal(status, 400);
  assert.ok(body.data['actors[0].name']);
  assert.equal(
    (
      await controlKnex('test_tenant_north.movies')
        .where('title', 'Glass Weather')
        .count({ n: '*' })
    )[0].n,
    0,
  );
  assert.equal((await controlKnex('test_tenant_north.people').count({ n: '*' }))[0].n, before);
});

test('reviews are written to the tenant of the key', async () => {
  const added = await api('POST', `/movies/${northMovieId}/reviews`, {
    token: keys.north,
    body: { score: 8, body: 'Slow and lovely.' },
  });
  assert.equal(added.status, 201);

  assert.equal(
    (
      await api('POST', `/movies/${northMovieId}/reviews`, {
        token: keys.harbor,
        body: { score: 3 },
      })
    ).status,
    404,
  );

  const movie = await api('GET', `/movies/${northMovieId}`, { token: keys.north });
  assert.deepEqual(
    movie.body.reviews.map((review) => [review.score, review.body]),
    [[8, 'Slow and lovely.']],
  );
});

test('a second tenant with the same slug is refused, and the first keeps its database', async () => {
  const { status } = await api('POST', '/tenants', {
    token: ADMIN,
    body: { slug: 'north', name: 'Again' },
  });
  assert.equal(status, 409);

  assert.equal((await controlKnex('test_tenant_north.movies').count({ n: '*' }))[0].n, 2);
  assert.equal((await api('GET', '/movies', { token: keys.north })).body.length, 2);
});

test('a tenant whose database is already there is refused, and that database is kept', async () => {
  await controlKnex.raw('CREATE DATABASE test_tenant_left_over');
  await controlKnex.raw('CREATE TABLE test_tenant_left_over.notes (id int)');

  const { status, body } = await api('POST', '/tenants', {
    token: ADMIN,
    body: { slug: 'left_over', name: 'Left' },
  });
  assert.deepEqual(
    [status, body.error],
    [409, 'The database test_tenant_left_over already exists'],
  );

  assert.equal(await controlKnex('tenants').where('slug', 'left_over').first(), undefined);
  const tables = await controlKnex('information_schema.TABLES')
    .where('TABLE_SCHEMA', 'test_tenant_left_over')
    .pluck('TABLE_NAME');
  assert.deepEqual(tables, ['notes']);
});

test('GET /tenants counts the movies in each database', async () => {
  const { body } = await api('GET', '/tenants', { token: ADMIN });

  assert.deepEqual(
    body.map((tenant) => [tenant.slug, tenant.movieCount, tenant.apiKeyHash]),
    [
      ['harbor', 0, undefined],
      ['north', 2, undefined],
    ],
  );
});

test('the unbound models have no database', async () => {
  await assert.rejects(Movie.query(), /no database connection available/);
});
