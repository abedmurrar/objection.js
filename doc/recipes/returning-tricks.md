# PostgreSQL "returning" tricks

<!-- doc-test: only-page postgres -->

Because PostgreSQL (and some others) support [returning('\*')](/api/query-builder/find-methods.html#returning) chaining, you can actually `insert` a row, or `update` / `patch` / `delete` existing rows, **and** receive the affected rows as Model instances in a single query, thus improving efficiency. See the examples for more clarity.

# Examples

Insert and return a Model instance in 1 query:

```js
const review = await Review.query()
  .insert({ movieId: 1, score: 8, body: 'Tense and well made.' })
  .returning('*');

console.log(review.createdAt); // NOW()-ish
console.log(review.id); // Sequence ID
```

Update a single row by ID and return the updated Model instance in 1 query:

```js
const movie = await Movie.query()
  .patch({ title: 'The Long Night (Director\'s Cut)', runtimeMinutes: 151 })
  .where('id', 1)
  .returning('*')
  .first();

console.log(movie.releaseYear); // 2024, from the database
console.log(movie.title); // "The Long Night (Director's Cut)"
```

Patch a Model instance and receive DB updates to Model instance in 1 query:

```js
const updatedMovie = await movie
  .$query()
  .patch({ runtimeMinutes: 149 })
  .returning('*');

console.log(updatedMovie.title); // from the database
console.log(updatedMovie.runtimeMinutes); // 149
```

Delete all reviews with a score below 5 and return the deleted rows as Model instances in 1 query:

```js
const deletedReviews = await Review.query()
  .delete()
  .where('score', '<', 5)
  .returning('*');

console.log(deletedReviews.length); // How many low scores there were
console.log(deletedReviews[0].body); // Maybe "Not funny."
```

Delete the reviews of a movie with a score below 8 and return the deleted Model instances in 1 query:

```js
const deletedReviews = await movie
  .$relatedQuery('reviews')
  .delete()
  .where('score', '<', 8)
  .returning('*');

console.log(deletedReviews.length); // How many such reviews the movie had
console.log(deletedReviews[0].score); // Maybe 7
```
