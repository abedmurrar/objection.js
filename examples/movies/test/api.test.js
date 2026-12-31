'use strict';

// The API against a real MySQL: `npm test` runs it on the movies_test
// database, which it migrates from scratch and seeds first.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { knex } = require('../src/db');
const { createApp } = require('../src/app');

let server;
let baseUrl;

before(async () => {
  await knex.migrate.rollback(undefined, true);
  await knex.migrate.latest();
  await knex.seed.run();

  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }

  await knex.destroy();
});

async function api(method, path, body) {
  const res = await fetch(baseUrl + path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function personId(name) {
  return (await knex('people').where({ name }).first('id')).id;
}

async function movieId(title) {
  return (await knex('movies').where({ title }).first('id')).id;
}

test('GET /health', async () => {
  assert.deepEqual(await api('GET', '/health'), { status: 200, body: { ok: true } });
});

test('GET /movies pages through the movies with their average score', async () => {
  const { status, body } = await api('GET', '/movies?page=1&pageSize=2');

  assert.equal(status, 200);
  assert.equal(body.total, 5);
  assert.deepEqual(
    body.results.map((it) => [it.title, it.averageScore, it.reviewCount]),
    [
      ['Glass Weather', 5, 1],
      ['Northern Lights at Noon', 7, 2],
    ],
  );

  const last = await api('GET', '/movies?page=3&pageSize=2');
  assert.deepEqual(
    last.body.results.map((it) => [it.title, it.averageScore]),
    [['The Quiet Harbor', 8]],
  );
});

test('GET /movies filters by actor, title and release year', async () => {
  const byActor = await api('GET', '/movies?actor=lena');
  assert.deepEqual(
    byActor.body.results.map((it) => it.title),
    ['Paper Orchards', 'The Long Field', 'The Quiet Harbor'],
  );

  const byTitle = await api('GET', '/movies?title=field');
  assert.deepEqual(
    byTitle.body.results.map((it) => it.title),
    ['The Long Field'],
  );

  const byYear = await api('GET', '/movies?from=2000&to=2015');
  assert.deepEqual(
    byYear.body.results.map((it) => it.releaseYear),
    [2004, 2011],
  );
});

test('the values of a filter are bound, never part of the SQL', async () => {
  const { status, body } = await api('GET', `/movies?title=${encodeURIComponent("' OR 1=1 -- ")}`);

  assert.equal(status, 200);
  assert.equal(body.total, 0);

  // `%` and `_` are matched as text, not as wildcards.
  assert.equal((await api('GET', '/movies?title=%25')).body.total, 0);
});

test('GET /movies/:id returns the movie with its relations', async () => {
  const { status, body } = await api('GET', `/movies/${await movieId('The Quiet Harbor')}`);

  assert.equal(status, 200);
  assert.equal(body.director.name, 'Ada Marlowe');
  assert.equal(body.studio.name, 'Meridian Pictures');
  assert.equal(body.poster.url, 'https://example.com/posters/quiet-harbor.jpg');
  assert.deepEqual(body.metadata.genres, ['drama']);
  // The cast in the order of the credits, with the columns of the join table.
  assert.deepEqual(
    body.actors.map((it) => [it.name, it.characterName, it.billingOrder]),
    [
      ['Lena Okafor', 'Mara', 1],
      ['Rui Castillo', 'Tom', 2],
      ['Owen Hale', 'The harbor master', 3],
    ],
  );
  assert.deepEqual(body.producers.map((it) => it.credit).sort(), [
    'executive producer',
    'producer',
  ]);
  assert.equal(body.reviews.length, 3);
});

test('GET /movies/:id answers 400 for an id that is not a number, and 404 for a missing movie', async () => {
  assert.equal((await api('GET', '/movies/abc')).status, 400);
  assert.equal((await api('GET', '/movies/999999')).status, 404);
});

test('GET /movies/top ranks the movies with enough reviews', async () => {
  const { body } = await api('GET', '/movies/top?minReviews=2');

  assert.deepEqual(
    body.map((it) => [it.title, it.averageScore, it.reviewCount]),
    [
      ['Paper Orchards', 9, 4],
      ['The Quiet Harbor', 8, 3],
      ['Northern Lights at Noon', 7, 2],
    ],
  );
});

test('POST /movies creates a movie and relates the people given by id', async () => {
  const { status, body } = await api('POST', '/movies', {
    title: 'Salt Roads',
    releaseYear: 2025,
    director: { id: await personId('Tomas Rhee') },
    actors: [
      { id: await personId('Mina Sato'), characterName: 'Noor', billingOrder: 1 },
      { id: await personId('Jonah Weller'), characterName: 'Abe', billingOrder: 2 },
    ],
    poster: { url: 'https://example.com/posters/salt-roads.jpg' },
  });

  assert.equal(status, 201);
  assert.equal(body.director.name, 'Tomas Rhee');
  assert.deepEqual(
    body.actors.map((it) => [it.name, it.characterName]),
    [
      ['Mina Sato', 'Noor'],
      ['Jonah Weller', 'Abe'],
    ],
  );
  // The people were related, not created again.
  assert.equal((await knex('people').where({ name: 'Mina Sato' })).length, 1);
});

test('POST /movies validates the movie and the relations a client may write', async () => {
  const invalid = await api('POST', '/movies', { releaseYear: 'soon' });
  assert.equal(invalid.status, 400);
  assert.ok(invalid.body.data.title);

  // Reviews aren't part of the graph a client may send.
  const withReviews = await api('POST', '/movies', { title: 'X', reviews: [{ score: 10 }] });
  assert.equal(withReviews.status, 400);
  assert.equal(await knex('movies').where({ title: 'X' }).first(), undefined);

  assert.equal((await api('POST', '/movies', ['not', 'an', 'object'])).status, 400);
});

test('PATCH /movies/:id changes only the given columns', async () => {
  const id = await movieId('Glass Weather');
  const { status, body } = await api('PATCH', `/movies/${id}`, { runtimeMinutes: 106 });

  assert.equal(status, 200);
  assert.equal(body.runtimeMinutes, 106);
  assert.equal(body.title, 'Glass Weather');

  assert.equal((await api('PATCH', `/movies/${id}`, { releaseYear: 1500 })).status, 400);
  assert.equal((await api('PATCH', '/movies/999999', { runtimeMinutes: 1 })).status, 404);

  // The id of the path counts.
  const withId = await api('PATCH', `/movies/${id}`, { id: 999999, runtimeMinutes: 107 });
  assert.equal(withId.body.id, id);
  assert.equal(withId.body.runtimeMinutes, 107);
});

test('PUT /movies/:id/actors replaces the cast without changing the people', async () => {
  const id = await movieId('The Long Field');
  const people = await knex('people').count({ count: '*' }).first();
  const { status, body } = await api('PUT', `/movies/${id}/actors`, [
    { id: await personId('Lena Okafor'), characterName: 'Ruth', billingOrder: 1 },
    { id: await personId('Owen Hale'), characterName: 'The farmer', billingOrder: 2 },
  ]);

  assert.equal(status, 200);
  assert.deepEqual(
    body.map((it) => [it.name, it.characterName, it.billingOrder]),
    [
      ['Lena Okafor', 'Ruth', 1],
      ['Owen Hale', 'The farmer', 2],
    ],
  );
  assert.deepEqual(await knex('people').count({ count: '*' }).first(), people);
  assert.equal((await knex('people').where({ name: 'Rui Castillo' })).length, 1);
});

test('POST /movies/:id/reviews adds a review to an existing movie only', async () => {
  const id = await movieId('The Long Field');
  const created = await api('POST', `/movies/${id}/reviews`, {
    score: 9,
    body: 'Worth the length.',
  });

  assert.equal(created.status, 201);
  assert.equal(created.body.movieId, id);
  assert.equal((await api('POST', `/movies/${id}/reviews`, { score: 11 })).status, 400);

  // A column that a client may not set.
  const dated = await api('POST', `/movies/${id}/reviews`, { score: 5, createdAt: '2001-01-01' });
  assert.equal(dated.status, 400);
  assert.ok(dated.body.data.createdAt);
  assert.equal((await api('POST', '/movies/999999/reviews', { score: 5 })).status, 422);
});

test('DELETE /movies/:id deletes the movie and its reviews', async () => {
  const id = await movieId('Northern Lights at Noon');

  assert.equal((await api('DELETE', `/movies/${id}`)).status, 204);
  assert.equal((await api('GET', `/movies/${id}`)).status, 404);
  assert.equal((await knex('reviews').where({ movieId: id })).length, 0);
  assert.equal((await api('DELETE', `/movies/${id}`)).status, 404);
});

test('GET /people, /people/:id and /people/:id/movies', async () => {
  const list = await api('GET', '/people?name=ma');
  assert.deepEqual(
    list.body.results.map((it) => it.name),
    ['Ada Marlowe', 'Tomas Rhee'],
  );

  const ada = await api('GET', `/people/${await personId('Ada Marlowe')}`);
  assert.deepEqual(ada.body.awards, ['Silver Reel 2009']);
  assert.deepEqual(
    ada.body.mentees.map((it) => it.name),
    ['Tomas Rhee'],
  );
  assert.equal(ada.body.directedMovies.length, 3);

  const lena = await api('GET', `/people/${await personId('Lena Okafor')}/movies`);
  assert.deepEqual(
    lena.body.map((it) => [it.title, it.characterName]),
    [
      ['The Long Field', 'Ruth'],
      ['Paper Orchards', 'June'],
      ['The Quiet Harbor', 'Mara'],
    ],
  );
});

test('POST /people relates the agency given by id', async () => {
  const agency = await knex('agencies').where({ name: 'Harbor Artists' }).first('id');
  const { status, body } = await api('POST', '/people', {
    name: 'Sol Ferreira',
    birthDate: '1999-02-03',
    agency: { id: agency.id },
  });

  assert.equal(status, 201);
  assert.equal(body.agency.name, 'Harbor Artists');
  assert.equal(
    (await api('POST', '/people', { name: 'Bad Date', birthDate: 'March' })).status,
    400,
  );
});

test('GET /studios counts the movies of each studio', async () => {
  const { body } = await api('GET', '/studios');

  assert.deepEqual(
    body.map((it) => [it.name, it.movieCount]),
    [
      ['Blue Fern Films', 1],
      ['Kestrel Studios', 1],
      ['Meridian Pictures', 2],
    ],
  );
});
