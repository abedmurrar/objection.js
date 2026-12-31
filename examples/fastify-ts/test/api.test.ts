import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { buildApp } from '../src/app.ts';
import { knex } from '../src/db.ts';

// The API against a real PostgreSQL, through `inject()`: no port, no server.
// `npm test` sets DB_NAME to the test database, migrated from scratch here.
const app = buildApp();

before(async () => {
  await knex.migrate.rollback(undefined, true);
  await knex.migrate.latest();
});

after(async () => {
  await app.close();
  await knex.destroy();
});

async function request(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  payload?: unknown,
) {
  const response = await app.inject({ method, url, payload: payload as object | undefined });
  return { status: response.statusCode, body: response.body === '' ? undefined : response.json() };
}

// The SQL that `fn` sends, to check how many statements a request takes.
async function sqlOf(fn: () => Promise<unknown>): Promise<string[]> {
  const sql: string[] = [];
  const listener = (query: { sql: string }) => sql.push(query.sql);
  knex.on('query', listener);

  try {
    await fn();
  } finally {
    knex.removeListener('query', listener);
  }

  return sql;
}

describe('the movie list', () => {
  before(() => knex.seed.run());

  test('a page of movies, with their scores and the total as numbers', async () => {
    const { status, body } = await request('GET', '/movies?pageSize=3');

    assert.equal(status, 200);
    // A number, not '8': count() is a bigint, parsed in src/db.ts.
    assert.equal(body.total, 8);
    assert.deepEqual(
      body.results.map((movie: { title: string }) => movie.title),
      ['100% Cotton', 'Glass Harbor', 'Night Shift'],
    );
    assert.deepEqual(body.results[1], {
      id: 5,
      title: 'Glass Harbor',
      releaseYear: 2022,
      averageScore: 10,
      reviewCount: 1,
    });
    // A movie without reviews.
    assert.equal(body.results[0].averageScore, null);
    assert.equal(body.results[0].reviewCount, 0);
  });

  test('the title filter ignores case, and a % in it is a %', async () => {
    const night = await request('GET', '/movies?title=NIGHT');
    assert.deepEqual(
      night.body.results.map((movie: { title: string }) => movie.title),
      ['Night Shift', 'The Long Night'],
    );

    const percent = await request('GET', '/movies?title=%25');
    assert.deepEqual(
      percent.body.results.map((movie: { title: string }) => movie.title),
      ['100% Cotton'],
    );
  });

  test('the genre filter is a jsonb containment, and the years a range', async () => {
    const { body } = await request('GET', '/movies?genre=Drama&from=2020&to=2024');

    assert.deepEqual(
      body.results.map((movie: { title: string }) => movie.title),
      ['Paper Boats', 'The Last Ferry', 'The Long Night'],
    );
    assert.equal(body.total, 3);
  });

  test('the query string is checked before any SQL', async () => {
    const sql = await sqlOf(async () => {
      assert.equal((await request('GET', '/movies?pageSize=500')).status, 400);
      assert.equal((await request('GET', '/movies?page=abc')).status, 400);
      assert.equal((await request('GET', '/movies?sort=title')).status, 400);
    });

    assert.deepEqual(sql, []);
  });
});

describe('one movie', () => {
  before(() => knex.seed.run());

  test('a movie with its director, its cast in order and its reviews, newest first', async () => {
    const { status, body } = await request('GET', '/movies/1');

    assert.equal(status, 200);
    assert.equal(body.title, 'The Long Night');
    assert.deepEqual(body.metadata, { genres: ['Drama', 'Thriller'] });
    assert.deepEqual(body.director, { id: 1, name: 'Ada Brook' });
    assert.deepEqual(
      body.actors.map((actor: { name: string; characterName: string }) => [
        actor.name,
        actor.characterName,
      ]),
      [
        ['Dev Patel', 'Mara'],
        ['Ena Sato', 'Jonas'],
        ['Finn Wolfe', 'The Driver'],
      ],
    );
    assert.deepEqual(
      body.reviews.map((review: { score: number }) => review.score),
      [7, 9],
    );
    assert.equal(body.reviews[0].createdAt, '2024-03-05T10:00:00.000Z');
  });

  test('a movie without a director has director null', async () => {
    const { body } = await request('GET', '/movies/7');
    assert.equal(body.director, null);
    assert.deepEqual(body.actors, []);
  });

  test('404 for a movie that does not exist, 400 for an id that is not one', async () => {
    assert.deepEqual(await request('GET', '/movies/999'), {
      status: 404,
      body: { error: 'Not found' },
    });
    assert.equal((await request('GET', '/movies/abc')).status, 400);
    assert.equal((await request('GET', '/movies/0')).status, 400);
  });
});

describe('writing movies', () => {
  before(() => knex.seed.run());

  test('creates a movie with an existing director and cast, in one transaction', async () => {
    const { status, body } = await request('POST', '/movies', {
      title: 'Winter Garden',
      releaseYear: 2025,
      metadata: { genres: ['Drama'] },
      director: { id: 3 },
      actors: [
        { id: 4, characterName: 'Ilse', billingOrder: 1 },
        { id: 2, characterName: 'The Gardener', billingOrder: 2 },
      ],
    });

    assert.equal(status, 201);
    assert.equal(body.title, 'Winter Garden');
    assert.deepEqual(body.director, { id: 3, name: 'Cora Lind' });
    assert.deepEqual(
      body.actors.map((actor: { name: string; characterName: string }) => [
        actor.name,
        actor.characterName,
      ]),
      [
        ['Dev Patel', 'Ilse'],
        ['Ben Ortiz', 'The Gardener'],
      ],
    );
    // The people were related, not created.
    assert.equal(Number((await knex('people').count({ count: '*' }))[0]?.count), 6);
  });

  test('an invalid movie is a 400 that names the property, and nothing is written', async () => {
    const before = await knex('movies').count({ count: '*' });

    const missingTitle = await request('POST', '/movies', { releaseYear: 2025 });
    assert.equal(missingTitle.status, 400);
    assert.ok(missingTitle.body.data.title);

    const unknownColumn = await request('POST', '/movies', { title: 'X', rating: 5 });
    assert.equal(unknownColumn.status, 400);

    // Reviews aren't in the graph a client may write.
    const reviews = await request('POST', '/movies', { title: 'X', reviews: [{ score: 10 }] });
    assert.equal(reviews.status, 400);

    // An array would insert many movies: the route takes an object.
    assert.equal((await request('POST', '/movies', [{ title: 'X' }])).status, 400);

    assert.deepEqual(await knex('movies').count({ count: '*' }), before);
  });

  test('an actor that does not exist is a 422, and the movie is rolled back', async () => {
    const before = await knex('movies').count({ count: '*' });

    const { status } = await request('POST', '/movies', {
      title: 'Ghost Cast',
      actors: [{ id: 999, characterName: 'Nobody' }],
    });

    assert.equal(status, 422);
    assert.deepEqual(await knex('movies').count({ count: '*' }), before);
  });

  test('a patch changes the columns it has, in one UPDATE ... RETURNING', async () => {
    let response: Awaited<ReturnType<typeof request>> | undefined;
    const sql = await sqlOf(async () => {
      response = await request('PATCH', '/movies/2', { releaseYear: 2020 });
    });

    assert.equal(response?.status, 200);
    assert.deepEqual(response?.body, {
      id: 2,
      title: 'Night Shift',
      releaseYear: 2020,
      directorId: 1,
      metadata: { genres: ['Comedy'] },
    });
    assert.equal(sql.length, 1);
    assert.match(sql[0] ?? '', /^update "movies" set .* returning \*$/);
  });

  test('an invalid patch is a 400, a patch of a missing movie a 404', async () => {
    assert.equal((await request('PATCH', '/movies/2', { releaseYear: 1500 })).status, 400);
    assert.equal((await request('PATCH', '/movies/2', { title: '' })).status, 400);
    assert.equal((await request('PATCH', '/movies/999', { releaseYear: 2020 })).status, 404);
  });

  test('a patch keeps the id of the path', async () => {
    const { status, body } = await request('PATCH', '/movies/2', { id: 999, releaseYear: 2020 });

    assert.equal(status, 200);
    assert.equal((body as { id: number }).id, 2);
  });

  test('a delete takes the cast and the reviews with it', async () => {
    assert.deepEqual(await request('DELETE', '/movies/1'), { status: 204, body: undefined });
    assert.equal((await request('GET', '/movies/1')).status, 404);
    assert.deepEqual(await knex('reviews').where('movieId', 1), []);
    assert.deepEqual(await knex('movie_actors').where('movieId', 1), []);
    assert.equal((await request('DELETE', '/movies/1')).status, 404);
  });
});

describe('reviews', () => {
  before(() => knex.seed.run());

  test('adds a review and returns it with the time the database set', async () => {
    const { status, body } = await request('POST', '/movies/3/reviews', {
      score: 9,
      body: 'Lovely.',
    });

    assert.equal(status, 201);
    assert.equal(body.movieId, 3);
    assert.equal(body.score, 9);
    assert.ok(Date.now() - Date.parse(body.createdAt) < 60_000);
  });

  test('a review is checked, and a movie that does not exist is a 422', async () => {
    assert.equal((await request('POST', '/movies/3/reviews', { score: 11 })).status, 400);
    // A client can't set the time.
    assert.equal(
      (await request('POST', '/movies/3/reviews', { score: 5, createdAt: '2000-01-01' })).status,
      400,
    );
    assert.equal((await request('POST', '/movies/999/reviews', { score: 5 })).status, 422);
  });
});

describe('people', () => {
  before(() => knex.seed.run());

  test('a person with the movies they directed and acted in', async () => {
    const director = await request('GET', '/people/2');
    assert.equal(director.status, 200);
    assert.deepEqual(
      director.body.directedMovies.map((movie: { title: string }) => movie.title),
      ['Paper Boats', 'The Last Ferry', 'Salt and Iron'],
    );
    assert.deepEqual(director.body.filmography, { directed: 3, roles: [] });

    const actor = await request('GET', '/people/6');
    assert.deepEqual(actor.body.filmography, {
      directed: 0,
      roles: ['The Driver in The Long Night', 'Kai in Glass Harbor'],
    });
  });

  test('404 for a person who does not exist', async () => {
    assert.equal((await request('GET', '/people/999')).status, 404);
  });
});

test('an unknown route is a JSON 404', async () => {
  assert.deepEqual(await request('GET', '/studios'), { status: 404, body: { error: 'Not found' } });
});
