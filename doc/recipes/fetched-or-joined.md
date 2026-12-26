# Fetched or joined

[withGraphFetched()](/api/query-builder/eager-methods.html#withgraphfetched) loads each relation with a query of its own, for all the rows at once. [withGraphJoined()](/api/query-builder/eager-methods.html#withgraphjoined) joins the relations into the main query and builds the graph from the joined rows. Both give the same models. This page says which one to use, with times measured on MySQL, MariaDB and PostgreSQL. The examples use the [example schema](/guide/example-schema.md).

## In short

- Use `withGraphFetched()` by default. It reads each row once, and `limit()` and `page()` count the main rows.
- Use `withGraphJoined()` to filter or sort the main rows by a column of a relation, like the movies whose director is Ada Brook.
- Never join two to-many relations side by side, like `[reviews, actors]`: the rows multiply. Objection warns when a query does.
- Joined is a little faster for to-one relations and for one row, like a detail page. The difference is a fraction of a millisecond.

## The times

Medians of 15 runs after 5 warmups, on one connection to a local database: MySQL 8.4, MariaDB 10.6 and PostgreSQL 18. 1,000 movies, each with 10 reviews of 200 characters and 10 actors, and a director and a studio.

| Query | MySQL fetched | MySQL joined | MariaDB fetched | MariaDB joined | PostgreSQL fetched | PostgreSQL joined | Joined rows |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 movies, `[director, studio]` | 1.74 ms | 1.47 ms | 1.94 ms | 1.34 ms | 1.99 ms | 1.51 ms | 100 |
| 100 movies, `reviews` | 3.62 ms | 3.35 ms | 4.12 ms | 3.58 ms | 3.69 ms | 4.45 ms | 1,000 |
| 100 movies, `[reviews, actors]` | 7.25 ms | 18.46 ms | 8.31 ms | 17.54 ms | 6.95 ms | 39.23 ms | 10,000 |
| 1 movie, `[director, studio, reviews, actors]` | 1.91 ms | 1.03 ms | 1.57 ms | 1.31 ms | 2.44 ms | 2.62 ms | 100 |
| 1,000 movies, `director` | 3.82 ms | 4.08 ms | 2.96 ms | 3.58 ms | 3.96 ms | 4.00 ms | 1,000 |

`[reviews, actors]` joined returns a row for each pair of a review and an actor: 100 rows for each movie, each with the review's body again. It took 2.5 times as long on MySQL and 5.6 times as long on PostgreSQL. Over a network, where each row also costs transfer time, the gap grows.

## Filtering by a relation

To keep only the movies directed by Ada Brook, the director has to be in the main query. `withGraphJoined()` joins it under the relation's name:

```js
const movies = await Movie.query()
  .withGraphJoined('director')
  .where('director.name', 'Ada Brook')
  .orderBy('movies.releaseYear');

console.log(movies.map((movie) => movie.title)); // [ 'Northern Lights', 'The Long Night' ]
```

<!-- doc-test: run
const assert = require('node:assert/strict');
assert.deepEqual(movies.map((movie) => movie.title), ['Northern Lights', 'The Long Night']);
assert.ok(movies.every((movie) => movie.director.name === 'Ada Brook'));
-->

To filter without loading the relation, [whereExists()](/api/query-builder/find-methods.html#whereexists) with a relation subquery reads no extra columns, and keeps `withGraphFetched()` for what you load:

```js
const movies = await Movie.query()
  .whereExists(Movie.relatedQuery('director').where('name', 'Ada Brook'))
  .withGraphFetched('reviews')
  .orderBy('releaseYear');

console.log(movies.map((movie) => [movie.title, movie.reviews.length])); // [ [ 'Northern Lights', 1 ], [ 'The Long Night', 2 ] ]
```

<!-- doc-test: run
const assert = require('node:assert/strict');
assert.deepEqual(movies.map((movie) => [movie.title, movie.reviews.length]), [['Northern Lights', 1], ['The Long Night', 2]]);
assert.equal(movies[0].director, undefined);
-->

## Joining one relation and fetching another

A query that uses `withGraphJoined()` joins every relation it loads. To filter by one relation and load a to-many one without multiplying the rows, load the second one on the result with [fetchGraph()](/api/model/static-methods.html#static-fetchgraph):

```js
const movies = await Movie.query()
  .withGraphJoined('director')
  .where('director.name', 'Ada Brook');

await Movie.fetchGraph(movies, '[reviews, actors]');

for (const movie of movies.sort((a, b) => a.id - b.id)) {
  console.log(movie.title, movie.reviews.length, movie.actors.length);
}
// The Long Night 2 2
// Northern Lights 1 1
```

<!-- doc-test: run
const assert = require('node:assert/strict');
assert.deepEqual(
  movies.map((movie) => [movie.title, movie.director.name, movie.reviews.length, movie.actors.length]),
  [['The Long Night', 'Ada Brook', 2, 2], ['Northern Lights', 'Ada Brook', 1, 1]],
);
-->

## Limits and pages

With `withGraphJoined()`, `limit()` and `page()` limit the joined rows, not the movies. The Long Night has two reviews, so its two rows fill a limit of 2:

```js
const joined = await Movie.query().withGraphJoined('reviews').orderBy('movies.id').limit(2);

console.log(joined.map((movie) => [movie.title, movie.reviews.length])); // [ [ 'The Long Night', 2 ] ]
```

<!-- doc-test: run
const assert = require('node:assert/strict');
assert.deepEqual(joined.map((movie) => [movie.title, movie.reviews.length]), [['The Long Night', 2]]);
-->

With `withGraphFetched()`, they count the movies:

```js
const fetched = await Movie.query().withGraphFetched('reviews').orderBy('id').limit(2);

console.log(fetched.map((movie) => [movie.title, movie.reviews.length])); // [ [ 'The Long Night', 2 ], [ 'Northern Lights', 1 ] ]
```

<!-- doc-test: run
const assert = require('node:assert/strict');
assert.deepEqual(fetched.map((movie) => [movie.title, movie.reviews.length]), [['The Long Night', 2], ['Northern Lights', 1]]);
-->

To limit the related rows of each movie, like its latest review, use [limitPerParent()](/recipes/latest-rows-per-parent.md) in a modifier of `withGraphFetched()`.

## Many parents

`withGraphFetched()` loads a relation of up to [maxBatchSize](/api/types/#type-graphoptions) parents with one query, 10,000 on MySQL and MariaDB. Above that, it sends one query for each batch, 4 at a time. When the pool has a connection for each, smaller batches can be faster: on MySQL 8.4, the children of 10,000 parents took half the time in batches of 2,500. See [Batch size](/fork/performance.md#batch-size).

## Related recipes

- [The latest rows of each parent](/recipes/latest-rows-per-parent.md): `limitPerParent()`.
- [Finding N+1 queries](/recipes/n-plus-one-queries.md): a query for each row, which neither method sends.
- [Relation subqueries](/recipes/relation-subqueries.md): counts and sums of relations, without loading them.
