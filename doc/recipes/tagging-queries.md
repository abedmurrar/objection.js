# Tagging queries with the request

A slow query in the database doesn't say which page of the app ran it. [withSqlTags()](/api/objection/#withsqltags) and [sqlTags()](/api/query-builder/other-methods.md#sqltags) add tags to the end of the SQL, as a comment in the [sqlcommenter](https://google.github.io/sqlcommenter/spec/) format, which some monitoring tools read:

```sql
select `movies`.* from `movies` where `movies`.`id` = ? /*action='show-movie',route='%2Fmovies%2F%3Aid'*/
```

The database keeps the comment with the query: MySQL shows it in the process list and in the statement history of the Performance Schema, and PostgreSQL in `pg_stat_activity`. MySQL's statement digest leaves it out, so the same query with other tags still counts as one query in its statistics.

<!-- doc-test: run
const ranSql = [];
const recordSql = (query) => ranSql.push(query.sql);
knex.on('query', recordSql);
-->

## Every query of a request

`withSqlTags(tags, fn)` runs a function, and every query that it runs gets the tags, also after an `await`, in a callback or in a transaction. Node's [AsyncLocalStorage](https://nodejs.org/api/async_context.html#class-asynclocalstorage) carries them. Wrap the handlers of the routes, with the examples' [schema](/guide/example-schema.md):

```js
// With Express: `router.get('/movies/:id', tagged('show-movie', showMovie))`.
function tagged(action, handler) {
  return (req, res, next) =>
    withSqlTags({ route: req.route.path, action }, () => handler(req, res, next));
}

async function showMovie(req, res) {
  const movie = await Movie.query()
    .findById(req.params.id)
    .withGraphFetched('[director, reviews]');

  res.json(movie);
}
```

<!-- doc-test: run
ranSql.length = 0;
const res = { json(body) { this.body = body; } };
await tagged('show-movie', showMovie)({ route: { path: '/movies/:id' }, params: { id: 1 } }, res);
if (!res.body || res.body.id !== 1 || !Array.isArray(res.body.reviews)) {
  throw new Error(`unexpected response: ${JSON.stringify(res.body).slice(0, 200)}`);
}
// Leaves out the query that finds the JSON functions of MariaDB.
const movieSql = ranSql.filter((sql) => /from [`"](movies|people|reviews)[`"]/.test(sql));
if (movieSql.length !== 3) {
  throw new Error(`expected 3 queries, got ${movieSql.length}`);
}
for (const sql of movieSql) {
  if (!sql.endsWith(" /*action='show-movie',route='%2Fmovies%2F%3Aid'*/")) {
    throw new Error(`untagged query: ${sql}`);
  }
}
-->

All three queries carry the tags: the movie, its director and its reviews. Use the pattern of the route, `/movies/:id`, and not the URL: `/movies/1` and `/movies/2` run the same code, and one tag value for both keeps them together in the tools that group by tags.

A `withSqlTags()` inside another adds its tags to the outer ones, and wins for the keys that both have.

## One query

`sqlTags()` tags one query, and the queries that it starts:

```js
const movies = await Movie.query()
  .withGraphFetched('reviews')
  .orderBy('id')
  .sqlTags({ report: 'monthly' });
```

<!-- doc-test: run
const monthly = ranSql.slice(-2);
if (!monthly.every((sql) => sql.endsWith(" /*report='monthly'*/"))) {
  throw new Error(`untagged queries: ${monthly.join('\n')}`);
}
-->

Its tags join those of `withSqlTags()`, and win for the keys that both have.

## Trace ids

With [OpenTelemetry](https://opentelemetry.io/docs/languages/js/), a `traceparent` tag ties a query to the trace of its request, in the format of the [W3C trace context](https://www.w3.org/TR/trace-context/#traceparent-header):

<!-- doc-test: skip: needs @opentelemetry/api -->
```js
const { trace } = require('@opentelemetry/api');

function traceTags() {
  const span = trace.getActiveSpan();

  if (!span) {
    return {};
  }

  const { traceId, spanId, traceFlags } = span.spanContext();
  return { traceparent: `00-${traceId}-${spanId}-${traceFlags.toString(16).padStart(2, '0')}` };
}

const people = await withSqlTags({ ...traceTags(), job: 'nightly-export' }, () => Person.query());
```

A tag that's different for each request, like a trace id, makes the SQL of each query different. With [usePreparedStatements](/recipes/sql-cache.md), the driver then prepares each query again, so leave such tags out there.

## What a tag can be

A value is a string, a number or a boolean, and a `null` or `undefined` one leaves its tag out. Anything else throws a `TypeError`. The keys come out sorted, and the keys and values percent-encoded: everything but letters, digits and `-_.~`. So a tag can't end the comment, or turn it into SQL that MySQL runs (`/*! ... */`) or an optimizer hint (`/*+ ... */`), whatever text it has:

```js
await Movie.query()
  .where('title', 'like', 'The%')
  .sqlTags({ search: "*/ drop table movies; /*" });
// ... /*search='%2A%2F%20drop%20table%20movies%3B%20%2F%2A'*/
```

<!-- doc-test: run
if (!ranSql.at(-1).endsWith(" /*search='%2A%2F%20drop%20table%20movies%3B%20%2F%2A'*/")) {
  throw new Error(`unexpected comment: ${ranSql.at(-1)}`);
}
if ((await Movie.query().resultSize()) === 0) {
  throw new Error('the movies are gone');
}
knex.off('query', recordSql);
-->

The people who read the database's logs see the tags too, so keep personal data, like an email address, out of them.

The comment is added when the query runs: knex's `query` events, the [tracing](/recipes/tracing.md) events and the database see it, but [toKnexQuery()](/api/query-builder/other-methods.md#toknexquery) and `toString()` don't. Queries that objection doesn't run, like `knex('movies')` or the `begin` and `commit` of a transaction, have no tags.
