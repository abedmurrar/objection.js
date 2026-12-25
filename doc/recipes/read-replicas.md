# Read replicas

A read replica is a copy of the database that the primary keeps up to date, like a MySQL or MariaDB replica, an Aurora or RDS reader endpoint, or a PostgreSQL standby. Reads on replicas leave the primary free for writes. [Model.replicas()](/api/model/static-methods.md#static-replicas) gives a model class the knex instances of its replicas: a query that only reads runs on a replica, and everything else on the primary.

## Setting up

Create a knex instance for each database, and give the replicas to the model classes, next to the primary:

<!-- doc-test: skip: needs the URLs of two databases -->
```js
const Knex = require('knex');
const { Model } = require('objection');

const primary = Knex({ client: 'mysql2', connection: process.env.DATABASE_URL });
const replica = Knex({ client: 'mysql2', connection: process.env.REPLICA_URL });

Model.knex(primary);
Model.replicas(replica);
```

<!-- doc-test: run
// The replica is a knex instance of its own on the same database, so the checks
// see which knex instance ran each query.
const replica = require('knex')(knex.client.config);
Model.replicas(replica);

const ranOn = [];
const onPrimary = (query) => ranOn.push(`primary ${query.sql}`);
const onReplica = (query) => ranOn.push(`replica ${query.sql}`);
knex.on('query', onPrimary);
replica.on('query', onReplica);

// Where the queries on the tables of the examples ran, without the query that
// finds the JSON functions of MariaDB.
const where = () =>
  ranOn
    .filter((sql) => /[`"](movies|people|reviews)[`"]/.test(sql))
    .map((sql) => sql.slice(0, sql.indexOf(' ')));
const expectRanOn = (...expected) => {
  const actual = where();
  ranOn.length = 0;
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`expected ${expected.join(', ')}, the queries ran on ${actual.join(', ')}`);
  }
};
-->

Subclasses inherit them, like they inherit the knex instance, unless they have a knex instance of their own, of another database. A replica must be the same kind of database as the primary, with the same tables. With the examples' [schema](/guide/example-schema.md):

```js
const movies = await Movie.query()
  .where('releaseYear', '>', 1990)
  .withGraphFetched('[director, reviews]');

await Review.query().insert({ movieId: movies[0].id, score: 9, body: 'Again!' });
```

<!-- doc-test: run
expectRanOn('replica', 'replica', 'replica', 'primary');
-->

The movies, their directors and their reviews come from the replica, and the review goes to the primary.

## What runs where

| Query | Runs on |
| --- | --- |
| Queries that only read: `find`, `findById()`, `first()`, `resultSize()`, both queries of `page()`, `stream()`, `$relatedQuery()`, `fetchGraph()`, and the queries of `withGraphFetched()` and `withGraphJoined()` | A replica |
| Writes: `insert()`, `update()`, `patch()`, `delete()`, `relate()`, `unrelate()`, `insertGraph()`, `upsertGraph()` | The primary |
| The queries that a write starts: the fetch of `insertAndFetch()` and `patchAndFetchById()`, the reads of `upsertGraph()` | The primary |
| Reads that lock rows: `forUpdate()`, `forShare()`, `forNoKeyUpdate()`, `forKeyShare()`, also when an `onBuild()` hook adds the lock | The primary |
| Queries of a transaction, of `query(trx)`, of `knex(knex)`, and of subclasses with a knex instance of their own, like classes bound with `bindKnex()` | Their knex instance |
| Queries of `usePrimary()`, inside `withPrimary()`, and the queries they start | The primary |
| The columns of the tables that `withGraphJoined()` reads, once per table | The primary |

A transaction runs on the primary: a replica can't take writes, and the reads of a transaction must see its writes.

```js
await Movie.transaction(async (trx) => {
  const movie = await Movie.query(trx).findById(1);
  await movie.$query(trx).patch({ title: `${movie.title} (Director's Cut)` });
});
```

<!-- doc-test: run
expectRanOn('primary', 'primary');
-->

## Reading your own writes

A replica gets the writes of the primary a moment later, usually milliseconds, longer when it's busy. A read right after a write can miss it. `insertAndFetch()`, `patchAndFetchById()` and the other methods that write and then read do both on the primary. For a read of your own, [usePrimary()](/api/query-builder/other-methods.md#useprimary) runs a query, and the queries it starts, on the primary:

```js
await Movie.query().findById(2).patch({ title: 'Aliens (Special Edition)' });

const movie = await Movie.query().findById(2).withGraphFetched('reviews').usePrimary();
```

<!-- doc-test: run
if (movie.title !== 'Aliens (Special Edition)') {
  throw new Error(`unexpected title: ${movie.title}`);
}
expectRanOn('primary', 'primary', 'primary');
-->

[withPrimary()](/api/objection/#withprimary) runs a function, and every query that it runs goes to the primary, also after an `await` and in callbacks. Node's [AsyncLocalStorage](https://nodejs.org/api/async_context.html#class-asynclocalstorage) carries it. A middleware can send every request that changes data to the primary, so that the page it shows next has the change:

```js
// With Express: `app.use(readYourWrites)`.
function readYourWrites(req, res, next) {
  return req.method === 'GET' ? next() : withPrimary(next);
}

async function addReview(req, res) {
  await Review.query().insert({ movieId: req.params.id, score: 8, body: req.body.text });
  res.json(await Movie.query().findById(req.params.id).withGraphFetched('reviews'));
}
```

<!-- doc-test: run
const res = { json(body) { this.body = body; } };
const req = { method: 'POST', params: { id: 1 }, body: { text: 'Still good.' } };
await readYourWrites(req, res, () => addReview(req, res));
if (!res.body.reviews.some((review) => review.body === 'Still good.')) {
  throw new Error('the new review is missing');
}
expectRanOn('primary', 'primary', 'primary');

await readYourWrites({ method: 'GET' }, res, () => Movie.query().findById(1));
expectRanOn('replica');
-->

A user who comes back with another request reads from a replica again. When that's too soon, keep a cookie with the time of the user's last write, and wrap the requests of the next few seconds in `withPrimary()` too.

## Several replicas

An array of knex instances takes turns, one query each:

<!-- doc-test: run
const replica2 = require('knex')(knex.client.config);
replica2.on('query', (query) => ranOn.push(`replica2 ${query.sql}`));
-->

```js
Model.replicas([replica, replica2]);
```

```js
// The movies of three requests: the first on `replica`, the next on
// `replica2`, the last on `replica` again.
for (const id of [1, 2, 3]) {
  await Movie.query().findById(id);
}
```

<!-- doc-test: run
expectRanOn('replica', 'replica2', 'replica');
if (Model.replicas().length !== 2) {
  throw new Error('expected 2 replicas');
}
-->

A load balancer in front of the replicas, like an Aurora reader endpoint, ProxySQL or MariaDB MaxScale, is one knex instance: give that one.

`Model.replicas()` without an argument returns the replicas, and `Model.replicas(null)` or `Model.replicas([])` removes them.

<!-- doc-test: run
Model.replicas(null);
await Movie.query().findById(1);
expectRanOn('primary');
knex.off('query', onPrimary);
await replica.destroy();
await replica2.destroy();
-->

## What to know

- A read whose SQL changes something, like `select get_lock('report', 10)`, `nextval()` in PostgreSQL, or a `with()` that deletes rows, looks like a read to objection. Run it with `usePrimary()`.
- The two queries of `page()` can run on different replicas, so the total and the rows can be a moment apart.
- Classes bound with [bindKnex()](/api/model/static-methods.md#static-bindknex) run every query on their knex instance. Give a bound class replicas of its own with `BoundModel.replicas(...)`; its related classes don't get them.
- Queries that objection doesn't run, like `knex('movies')` or `Model.knex().raw(...)`, run on the knex instance you call.
- objection doesn't watch how far behind a replica is or whether it's up. A replica that's down fails the reads sent to it.
