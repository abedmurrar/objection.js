# Finding N+1 queries

An N+1 is a query that runs once for each row of another query, where one query for all the rows would do. Objection never loads a relation on its own when a property is read, so an N+1 is always code that runs a query in a loop:

```js
const movies = await Movie.query().orderBy('id');

for (const movie of movies) {
  // One query for each movie.
  movie.reviews = await movie.$relatedQuery('reviews');
}
```

With 100 movies, that's 101 queries. [withGraphFetched()](/api/query-builder/eager-methods.md#withgraphfetched) loads the same reviews with 2:

```js
const moviesWithReviews = await Movie.query().orderBy('id').withGraphFetched('reviews');
```

A loop like the first one is easy to miss when the query is in a function that the loop calls. Every query objection runs is published on the [tracing channel](/recipes/tracing.md), with its SQL, so a few lines can count the queries of a test or of a request and point at the repeated ones.

## Counting the queries of a piece of code

`AsyncLocalStorage`, built into Node.js, gives each call of `countQueries()` its own counts, so queries that other code runs at the same time, like other requests, aren't counted:

```js
const diagnosticsChannel = require('node:diagnostics_channel');
const { AsyncLocalStorage } = require('node:async_hooks');

const queryCounts = new AsyncLocalStorage();

const countingHandlers = {
  start(query) {
    const counts = queryCounts.getStore();

    if (counts !== undefined) {
      const key = query.relation ? `${query.relation.name}: ${query.sql}` : query.sql;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  },
};

diagnosticsChannel.tracingChannel('objection:query').subscribe(countingHandlers);

// Runs `fn` and returns what it returns, with how many times each query ran.
async function countQueries(fn) {
  const counts = new Map();
  const result = await queryCounts.run(counts, fn);
  return { result, counts };
}
```

The key is the SQL with placeholders, so the query of `$relatedQuery('reviews')` is the same key for every movie, whatever its id. The values are never in the message of the tracing channel. Queries that run inside `fn`, and inside anything it starts and awaits, are counted, including the queries of `withGraphFetched()` and of a transaction.

```js
const { counts } = await countQueries(async () => {
  const movies = await Movie.query().orderBy('id');

  for (const movie of movies) {
    await movie.$relatedQuery('reviews');
  }
});

console.log(counts);
// Map(2) {
//   'select `movies`.* from `movies` order by `id` asc' => 1,
//   'reviews: select `reviews`.* from `reviews` where `reviews`.`movieId` in (?)' => 3
// }
```

<!-- doc-test: run
const movieCount = (await Movie.query().resultSize());
if (counts.size !== 2 || ![...counts.values()].includes(movieCount)) {
  throw new Error(`unexpected counts: ${JSON.stringify([...counts])}`);
}
-->

## Failing a test on a repeated query

A test can then fail when a query runs more often than it should:

```js
// Runs `fn` and throws if a query of it runs more than `max` times.
async function expectNoRepeatedQueries(fn, { max = 1 } = {}) {
  const { result, counts } = await countQueries(fn);
  const repeated = [...counts].filter(([, count]) => count > max);

  if (repeated.length !== 0) {
    const lines = repeated.map(([sql, count]) => `  ${count} times: ${sql}`);
    const limit = max === 1 ? 'once' : `${max} times`;
    throw new Error(`queries that ran more than ${limit}:\n${lines.join('\n')}`);
  }

  return result;
}

const checked = await expectNoRepeatedQueries(() =>
  Movie.query().orderBy('id').withGraphFetched('[reviews, actors]'),
);
```

<!-- doc-test: throws: queries that ran more than once -->

```js
await expectNoRepeatedQueries(async () => {
  for (const movie of await Movie.query()) {
    await movie.$relatedQuery('reviews');
  }
});
// Error: queries that ran more than once:
//   3 times: reviews: select `reviews`.* from `reviews` where `reviews`.`movieId` in (?)
```

Some repeats are fine. `withGraphFetched()` loads a relation for at most 10,000 owners a query by default, fewer on some databases (see [defaultGraphOptions](/api/model/static-properties.md#static-defaultgraphoptions)), so a large result repeats its relation query, and a job that works in batches repeats its query on purpose. Give those a larger `max`, or leave them out of the check.

## A warning in development

The same counts can warn about each request of a running app. With Express, for example, a middleware gives each request its own counts and reports them when the response is sent:

<!-- doc-test: skip: needs an Express app -->

```js
app.use((req, res, next) => {
  const counts = new Map();

  res.on('finish', () => {
    for (const [sql, count] of counts) {
      if (count > 5) {
        console.warn(`${req.method} ${req.path}: ${count} times: ${sql}`);
      }
    }
  });

  queryCounts.run(counts, next);
});
```

Subscribe only in development and in tests. With a subscriber, objection compiles the SQL of each query once more for the message: a `findById()` on MySQL took 122 to 127 µs instead of 119 to 121 µs (see [Tracing](/recipes/tracing.md)).

## Related recipes

- [Tracing](/recipes/tracing.md): the message of each query, and spans in OpenTelemetry.
- [Testing](/recipes/testing-sql.md): the SQL of a query, and tests against a real database.
- [Eager loading methods](/api/query-builder/eager-methods.md): `withGraphFetched()` and `withGraphJoined()`.
