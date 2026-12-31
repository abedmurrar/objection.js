# Testing

Test the SQL of a query without a database, and what your code does to the rows with a real one. The examples use the [example schema](/guide/example-schema.md).

## The SQL of a query

A query that builds its where clauses from options, like a search with filters, is easy to get subtly wrong. Its SQL can be tested without a database: [toKnexQuery()](/api/query-builder/other-methods.html#toknexquery) builds the knex query, and knex's `toSQL()` compiles it.

### Without a database

knex compiles SQL without connecting, so a knex instance with only a `client` is enough for a unit test:

```js
const assert = require('node:assert');
const Knex = require('knex');

const pg = Knex({ client: 'pg' });

function searchMovies(filters) {
  const query = Movie.query(pg).select('id', 'title');

  if (filters.title) {
    query.where('title', 'like', `%${filters.title}%`);
  }

  if (filters.after) {
    query.where('releaseYear', '>', filters.after);
  }

  return query.orderBy('id');
}

const { sql, bindings } = searchMovies({ title: 'Night', after: 2020 }).toKnexQuery().toSQL();

assert.strictEqual(
  sql,
  'select "id", "title" from "movies" where "title" like ? and "releaseYear" > ? order by "id" asc',
);
assert.deepStrictEqual(bindings, ['%Night%', 2020]);
```

`toSQL()` gives the SQL with `?` where each value goes, and the values in `bindings`. Test both: the values are where the bugs of a filter usually are, and a value in the SQL text instead of the bindings would be an injection hole. `toSQL().toNative()` gives the SQL as the driver gets it, with `$1` on Postgres.

### Not toString()

`toKnexQuery().toString()` puts the values into the SQL. Use it to read a query in a log, never to run one, and don't compare it in tests where a value could hide a missing binding:

```js
console.log(searchMovies({ title: 'Night' }).toKnexQuery().toString());
// select "id", "title" from "movies" where "title" like '%Night%' order by "id" asc
```

### Queries that toKnexQuery() doesn't show

`toKnexQuery()` gives the main query only. `withGraphFetched()` runs one more query for each relation, after the main one, which needs a database. And `withGraphJoined()` needs the columns of the tables, which objection reads from the database once: call `toKnexQuery()` on it after [initialize()](/api/objection/#initialize), or after one query of it has run.

To see every query that a test runs on a real database, listen to knex's `query` event:

::: code-group

```js [String]
const queries = [];
knex.on('query', (query) => queries.push(query.sql));

await Movie.query().findById(1).withGraphFetched('reviews');

console.log(queries.length); // 2: the movie, then its reviews
```

```js [Object]
const queries = [];
knex.on('query', (query) => queries.push(query.sql));

await Movie.query().findById(1).withGraphFetched({ reviews: true });

console.log(queries.length); // 2: the movie, then its reviews
```

:::

Or subscribe to objection's [tracing](/recipes/tracing.md) channel, which also tells the model and the relation of each query.

## Against a real database

Constraints, transactions and what a query returns only show up in a database. Use the same one as in production, at the same version: SQLite is quick to start, but it has other types, functions and locks than MySQL or Postgres.

Run the migrations once before the tests, against a database that's only for tests. With Node's built-in test runner:

<!-- doc-test: skip: connects with its own knex instance -->

```js
const { before, after } = require('node:test');
const { Model } = require('objection');
const Knex = require('knex');

const url = process.env.TEST_DATABASE_URL;

// The tests change and delete rows, so never run them on another database.
if (!new URL(url).pathname.endsWith('_test')) {
  throw new Error('TEST_DATABASE_URL must be a database whose name ends with _test');
}

const knex = Knex({ client: 'mysql2', connection: url });
Model.knex(knex);

before(() => knex.migrate.latest());
after(() => knex.destroy());
```

### Rolling back each test

Run each test in a transaction, and roll it back at the end. No test sees the rows of another, and it's faster than emptying the tables:

```js
async function rolledBack(test) {
  const trx = await knex.transaction();
  const before = Model.knex();
  // The queries of all models run in the transaction, without passing it.
  Model.knex(trx);

  try {
    return await test(trx);
  } finally {
    Model.knex(before);
    await trx.rollback();
  }
}
```

The code that you test doesn't have to know about it. A transaction of its own becomes a savepoint in the one of the test:

```js
async function publishMovie({ review, ...movie }) {
  return Movie.transaction(async (trx) => {
    const inserted = await Movie.query(trx).insert(movie);
    await inserted.$relatedQuery('reviews', trx).insert(review);
    return inserted;
  });
}
```

<!-- doc-test: run
const moviesBefore = await Movie.query().resultSize();
const reviewsBefore = await Review.query().resultSize();
-->

::: code-group

```js [String]
const assert = require('node:assert');

// it('publishes a movie with its first review', () => rolledBack(...))
await rolledBack(async () => {
  const { id } = await publishMovie({ title: 'Silver Coast', review: { score: 8 } });

  const movie = await Movie.query().findById(id).withGraphFetched('reviews');
  assert.strictEqual(movie.title, 'Silver Coast');
  assert.strictEqual(movie.reviews[0].score, 8);
});

assert.strictEqual(await Movie.query().findOne({ title: 'Silver Coast' }), undefined);
```

```js [Object]
const assert = require('node:assert');

// it('publishes a movie with its first review', () => rolledBack(...))
await rolledBack(async () => {
  const { id } = await publishMovie({ title: 'Silver Coast', review: { score: 8 } });

  const movie = await Movie.query().findById(id).withGraphFetched({ reviews: true });
  assert.strictEqual(movie.title, 'Silver Coast');
  assert.strictEqual(movie.reviews[0].score, 8);
});

assert.strictEqual(await Movie.query().findOne({ title: 'Silver Coast' }), undefined);
```

:::

<!-- doc-test: run
assert.strictEqual(await Movie.query().resultSize(), moviesBefore);
assert.strictEqual(await Review.query().resultSize(), reviewsBefore);
-->

`rolledBack()` changes the connection of every model, so run the tests of one process one after the other. Test runners like `node --test` run each file in a process of its own, which is fine.

### Testing that a query fails

On Postgres, a failed query ends the whole transaction, and every query after it fails with `current transaction is aborted`. Run the one that should fail in a transaction of its own, which is a savepoint here:

```js
const { UniqueViolationError } = require('objection');

await rolledBack(async () => {
  await assert.rejects(
    Movie.transaction((trx) =>
      Poster.query(trx).insert({ movieId: 1, url: 'https://example.com/second.jpg' }),
    ),
    UniqueViolationError,
  );

  // The transaction of the test still works.
  assert.strictEqual(await Poster.query().where('movieId', 1).resultSize(), 1);
});
```

### Rows for a test

Let each test create the rows it needs, with a function that fills in what the test doesn't care about:

```js
let count = 0;

function createMovie(properties = {}) {
  return Movie.query().insertGraph({
    title: `Movie ${++count}`,
    releaseYear: 2020,
    ...properties,
  });
}

await rolledBack(async () => {
  const movie = await createMovie({ reviews: [{ score: 3 }, { score: 9 }] });

  const good = await movie.$relatedQuery('reviews').where('score', '>=', 7);
  assert.strictEqual(good.length, 1);
});
```

### In Jest

Jest gives each test file its own copies of classes like `Date`, `Object` and `Error`. The `sqlite3` driver is native code and only knows the ones of Node.js. With plain knex too:

- **It stores a `Date` as the text `[object Object]`**, without an error. Use `client: 'better-sqlite3'` in the tests, which stores it as knex does outside of Jest. `mysql2`, `mariadb` and `pg` have no such problem.
- `error.nativeError instanceof Error` is `false`. The errors of objection are the usual ones, so `error instanceof UniqueViolationError` works.

Vitest has the same with `pool: 'vmThreads'`. With `pool: 'forks'` or `'threads'`, a `Date` is stored as usual.

### What a rollback doesn't cover

- **Ids aren't given back.** The next insert skips the ids that the test used, so compare with the id that an insert returned, not with a number like 1.
- **Changes of tables, and `truncate()`, commit on MySQL and MariaDB.** They end the transaction of the test, so its rows stay.
- **[Locks](/recipes/locking-and-concurrent-updates.md) need two connections.** Here every query shares one, so nothing ever waits. Test those with committed rows, and delete the rows afterwards.

## Related recipes

- [Error handling](/recipes/error-handling.md): the error classes that a test can expect
- [Tracing](/recipes/tracing.md): see the queries that a test runs
