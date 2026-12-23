'use strict';

// The API against a real MySQL: `npm test` runs it on the admin_test database,
// which it migrates from scratch and seeds first.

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

async function api(method, path) {
  const res = await fetch(baseUrl + path, { method });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const COLUMNS = ['title', 'genre', 'releaseYear', 'director.name', 'id'];

// The query string that DataTables sends for the table of public/index.html.
function tableQuery({
  draw = 1,
  start = 0,
  length = 10,
  search = '',
  order = [[0, 'asc']],
  columns = COLUMNS,
} = {}) {
  const params = new URLSearchParams({
    draw,
    start,
    length,
    'search[value]': search,
    'search[regex]': 'false',
  });

  columns.forEach((data, i) => {
    params.set(`columns[${i}][data]`, data);
    params.set(`columns[${i}][searchable]`, String(data !== 'id'));
    params.set(`columns[${i}][orderable]`, String(data !== 'id'));
  });

  order.forEach(([column, dir], i) => {
    params.set(`order[${i}][column]`, column);
    params.set(`order[${i}][dir]`, dir);
  });

  return params.toString();
}

async function table(options, path = '/api/movies') {
  const { status, body } = await api('GET', `${path}?${tableQuery(options)}`);
  assert.equal(status, 200);
  return body;
}

test('GET /health', async () => {
  assert.deepEqual(await api('GET', '/health'), { status: 200, body: { ok: true } });
});

test('the page is served', async () => {
  const res = await fetch(`${baseUrl}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /new DataTable\('#movies'/);
});

test('a page of the table, in the reply of DataTables', async () => {
  const reply = await table({ draw: 3, start: 10, length: 5, order: [[2, 'desc']] });

  assert.equal(reply.draw, 3);
  assert.equal(reply.recordsTotal, 30);
  assert.equal(reply.recordsFiltered, 30);
  assert.deepEqual(
    reply.data.map((movie) => movie.releaseYear),
    [2010, 2009, 2008, 2007, 2006],
  );
  assert.deepEqual(Object.keys(reply.data[0]).sort(), [
    'director',
    'directorId',
    'genre',
    'id',
    'releaseYear',
    'title',
  ]);
  assert.equal(typeof reply.data[0].director.name, 'string');
});

test('the search covers the columns of the director too', async () => {
  const reply = await table({ search: 'lena', length: 50 });
  const expected = (
    await knex('movies')
      .join('people', 'people.id', 'movies.directorId')
      .where('people.name', 'Lena Holm')
      .count({ n: '*' })
  )[0].n;

  assert.equal(reply.recordsTotal, 30);
  assert.equal(reply.recordsFiltered, expected);
  assert.ok(reply.data.every((movie) => movie.director.name === 'Lena Holm'));

  const twoWords = await table({ search: 'lena drama', length: 50 });
  assert.ok(twoWords.recordsFiltered < expected);
  assert.ok(
    twoWords.data.every((movie) => movie.director.name === 'Lena Holm' && movie.genre === 'drama'),
  );
});

test('the rows can be ordered by the name of the director', async () => {
  const reply = await table({ order: [[3, 'asc']], length: 50 });
  const names = reply.data.map((movie) => movie.director.name);

  assert.deepEqual(names, [...names].sort());
});

test('a column that the model does not list is left out, also when the request names it', async () => {
  const reply = await table({ columns: [...COLUMNS, 'internalNote'], search: 'Licence' });

  assert.equal(reply.recordsFiltered, 0);

  const all = await table({ columns: [...COLUMNS, 'internalNote'] });
  assert.ok(all.data.every((movie) => !('internalNote' in movie)));
});

test('a deleted movie leaves the table, is in the deleted ones, and comes back', async () => {
  const [movie] = (await table({ length: 1 })).data;

  assert.equal((await api('DELETE', `/api/movies/${movie.id}`)).status, 204);

  const listed = await table({ length: 50 });
  assert.equal(listed.recordsTotal, 29);
  assert.ok(!listed.data.some((it) => it.id === movie.id));
  assert.equal((await api('GET', `/api/movies/${movie.id}`)).status, 404);

  const deleted = await table({}, '/api/movies/deleted');
  assert.deepEqual(
    deleted.data.map((it) => it.id),
    [movie.id],
  );

  // The row is still there, with the time of the delete.
  assert.notEqual((await knex('movies').where('id', movie.id).first()).deletedAt, null);

  assert.equal((await api('POST', `/api/movies/${movie.id}/restore`)).status, 204);
  assert.equal((await table({})).recordsTotal, 30);
  assert.equal((await table({}, '/api/movies/deleted')).recordsTotal, 0);

  assert.equal((await api('POST', `/api/movies/${movie.id}/restore`)).status, 404);
  assert.equal((await api('DELETE', '/api/movies/9999')).status, 404);
});

test('a hidden review leaves the movie, comes back, and an erased one is gone', async () => {
  const movie = await api('GET', '/api/movies/3');
  assert.equal(movie.body.reviews.length, 2);
  assert.equal(movie.body.internalNote, undefined);
  const [first, second] = movie.body.reviews;

  assert.equal((await api('DELETE', `/api/reviews/${first.id}`)).status, 204);
  assert.deepEqual(
    (await api('GET', '/api/movies/3')).body.reviews.map((review) => review.id),
    [second.id],
  );

  assert.equal((await api('POST', `/api/reviews/${first.id}/restore`)).status, 204);
  assert.equal((await api('GET', '/api/movies/3')).body.reviews.length, 2);

  // Erased: a hidden review too, and the row is gone.
  assert.equal((await api('DELETE', `/api/reviews/${second.id}`)).status, 204);
  assert.equal((await api('DELETE', `/api/reviews/${second.id}/erase`)).status, 204);
  assert.equal(await knex('reviews').where('id', second.id).first(), undefined);
  assert.equal((await api('DELETE', `/api/reviews/${second.id}/erase`)).status, 404);
});

test('draw comes back as a number, so it cannot carry a script', async () => {
  const { body } = await api(
    'GET',
    `/api/movies?${tableQuery().replace('draw=1', 'draw=%3Cscript%3E')}`,
  );
  assert.equal(typeof body.draw, 'number');
});
