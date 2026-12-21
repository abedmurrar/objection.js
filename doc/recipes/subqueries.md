# Subqueries

Subqueries can be written just like in knex: by passing a function in place of a value. A bunch of query building methods accept a function. See the knex.js documentation or just try it out. A function is accepted in most places you would expect. You can also pass [QueryBuilder](/api/query-builder/) instances or knex queries instead of functions.

Using a function:

```js
const longerThanAverage = await Movie.query().where(
  'runtimeMinutes',
  '>',
  builder => {
    builder.avg('runtimeMinutes').from('movies');
  }
);

console.log(longerThanAverage);
```

Using a [QueryBuilder](/api/query-builder/):

```js
const longerThanAverage = await Movie.query().where(
  'runtimeMinutes',
  '>',
  Movie.query().avg('runtimeMinutes')
);

console.log(longerThanAverage);
```

You can use [ref](/api/objection/#ref) to reference the parent query in subqueries:

```js
const { ref } = require('objection');

const moviesWithReviewCount = await Movie.query().select([
  'movies.*',
  Review.query()
    .where('movieId', ref('movies.id'))
    .count()
    .as('reviewCount')
]);

console.log(moviesWithReviewCount[0].reviewCount);
```

The above query can also be written using the [relatedQuery](/api/model/static-methods.html#static-relatedquery) (assuming a relation `reviews` has been defined for `Movie`):

```js
const moviesWithReviewCount = await Movie.query().select([
  'movies.*',
  Movie.relatedQuery('reviews')
    .count()
    .as('reviewCount')
]);

console.log(moviesWithReviewCount[0].reviewCount);
```
