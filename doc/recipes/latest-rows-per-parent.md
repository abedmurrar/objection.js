# The latest rows of each parent

A list page often shows a few related rows of each item: the three latest reviews of each movie, or the two top-billed actors. `limit()` can't do it in a query of many owners, and [limitPerParent()](/api/query-builder/find-methods.html#limitperparent) can. The examples use the [example schema](/guide/example-schema.md).

## Why limit() isn't enough

In a modifier of `withGraphFetched()`, the related rows of all the movies are read with one query, so `limit()` limits them all together:

::: code-group

```js [String]
// Wrong: 3 reviews in all, not 3 of each movie.
const movies = await Movie.query()
  .withGraphFetched('reviews(latest)')
  .modifiers({
    latest: (query) => query.orderBy('createdAt', 'desc').limit(3),
  });
```

```js [Object]
// Wrong: 3 reviews in all, not 3 of each movie.
const movies = await Movie.query()
  .withGraphFetched({ reviews: { $modify: 'latest' } })
  .modifiers({
    latest: (query) => query.orderBy('createdAt', 'desc').limit(3),
  });
```

```js [Function]
// Wrong: 3 reviews in all, not 3 of each movie.
const latestThree = (query) => query.orderBy('createdAt', 'desc').limit(3);

const movies = await Movie.query().withGraphFetched({
  reviews: { $modify: latestThree },
});
```

:::

## limitPerParent()

`limitPerParent(n)` keeps the first `n` rows of each owner, in the order of the query:

::: code-group

```js [String]
const movies = await Movie.query()
  .withGraphFetched('reviews(latest)')
  .modifiers({
    latest: (query) => query.orderBy('createdAt', 'desc').orderBy('id', 'desc').limitPerParent(3),
  });

for (const movie of movies) {
  console.log(movie.title, movie.reviews.map((review) => review.score));
}
```

```js [Object]
const movies = await Movie.query()
  .withGraphFetched({ reviews: { $modify: 'latest' } })
  .modifiers({
    latest: (query) => query.orderBy('createdAt', 'desc').orderBy('id', 'desc').limitPerParent(3),
  });

for (const movie of movies) {
  console.log(movie.title, movie.reviews.map((review) => review.score));
}
```

```js [Function]
const latestThreeOfEach = (query) =>
  query.orderBy('createdAt', 'desc').orderBy('id', 'desc').limitPerParent(3);

const movies = await Movie.query().withGraphFetched({
  reviews: { $modify: latestThreeOfEach },
});

for (const movie of movies) {
  console.log(movie.title, movie.reviews.map((review) => review.score));
}
```

:::

The database numbers the reviews of each movie with `row_number()` in a subquery, and the query returns only the first three of each, so the other reviews aren't sent or made into models:

```sql
select "reviews".* from "reviews"
where "reviews"."movieId" in (1, 2, 3)
and "reviews"."id" in (
  select "objectiontmpnumbered"."objectiontmpkey0" from (
    select "reviews"."id" as "objectiontmpkey0",
      row_number() over (partition by "reviews"."movieId" order by "reviews"."createdAt" desc, "reviews"."id" desc) as "objectiontmprownum"
    from "reviews" where "reviews"."movieId" in (1, 2, 3)
  ) as "objectiontmpnumbered"
  where "objectiontmpnumbered"."objectiontmprownum" <= 3
)
order by "createdAt" desc, "id" desc
```

Order by a column that tells the rows apart, here `id` after `createdAt`: rows with the same `createdAt` come in any order, and the first three could change from one query to the next.

## For some movies

The same works with [relatedQuery()](/api/model/static-methods.html#static-relatedquery) and `for()`, when you have the ids, and returns the reviews without their movies:

```js
const reviews = await Movie.relatedQuery('reviews')
  .for([1, 2])
  .orderBy('score', 'desc')
  .orderBy('id')
  .limitPerParent(1);

console.log(reviews.map((review) => `${review.movieId}: ${review.score}`));
```

## For one movie

The reviews of a single movie don't need numbers, so `limit()` finds them too:

```js
const movie = await Movie.query().findById(1);
const latest = await movie
  .$relatedQuery('reviews')
  .orderBy('createdAt', 'desc')
  .orderBy('id', 'desc')
  .limit(3);

console.log(latest.map((review) => review.score));
```

With an index on `movieId`, `createdAt` and `id` together, the database reads only these three rows of it: 0.5 instead of 0.7 to 1 ms with `limitPerParent(3)` on MySQL 8.4 for a movie with 1,000 reviews, and 0.4 instead of 1.9 ms on MariaDB 10.6.

Without that index, `limitPerParent(3)` is the safe one. When `movieId` and `createdAt` have an index each, the database can choose to read the reviews of all movies from the latest one on, until it has three of this movie. For a movie with the 5,000 oldest of 200,000 reviews, that took 132 instead of 4 ms on MySQL 8.4, 156 instead of 9 ms on MariaDB 10.6 and 18 instead of 2.4 ms on Postgres.

## With columns of another table

To show the director of each movie too, load it as a relation of the movies. Its query runs for the movies that are kept, so it reads at most two directors for each studio:

::: code-group

```js [String]
const studios = await Studio.query()
  .withGraphFetched('movies(latest).director')
  .modifiers({
    latest: (query) => query.orderBy('releaseYear', 'desc').orderBy('id').limitPerParent(2),
  });

for (const studio of studios) {
  console.log(studio.name, studio.movies.map((movie) => `${movie.title} by ${movie.director?.name}`));
}
```

```js [Object]
const studios = await Studio.query()
  .withGraphFetched({ movies: { $modify: 'latest', director: true } })
  .modifiers({
    latest: (query) => query.orderBy('releaseYear', 'desc').orderBy('id').limitPerParent(2),
  });

for (const studio of studios) {
  console.log(studio.name, studio.movies.map((movie) => `${movie.title} by ${movie.director?.name}`));
}
```

```js [Function]
const latestTwo = (query) => query.orderBy('releaseYear', 'desc').orderBy('id').limitPerParent(2);

const studios = await Studio.query().withGraphFetched({
  movies: { $modify: latestTwo, director: true },
});

for (const studio of studios) {
  console.log(studio.name, studio.movies.map((movie) => `${movie.title} by ${movie.director?.name}`));
}
```

:::

A join in the modifier can leave rows out, so it runs before the rows are numbered. `query.innerJoinRelated('director').where('director.name', 'like', 'A%')` finds the two latest movies whose director has a name with an A, and the database reads the director of every movie of the studio for it. Use a join for conditions like that, and not only to show a column.

For 3 of the 5,000 rows of each of 10 owners, loading the other table as a relation took 26 ms on MySQL 8.4, and joining it in the modifier 101 ms. On MariaDB 10.6 it was 37 and 75 ms, and on Postgres 24 and 51 ms.

## Many-to-many relations

In a many-to-many relation, the query can order by the extra columns of the join table. The two top-billed actors of each movie:

::: code-group

```js [String]
const movies = await Movie.query()
  .withGraphFetched('actors(topBilled)')
  .modifiers({
    topBilled: (query) => query.orderBy('movie_actors.billingOrder').limitPerParent(2),
  });

for (const movie of movies) {
  console.log(movie.title, movie.actors.map((actor) => `${actor.name} as ${actor.characterName}`));
}
```

```js [Object]
const movies = await Movie.query()
  .withGraphFetched({ actors: { $modify: 'topBilled' } })
  .modifiers({
    topBilled: (query) => query.orderBy('movie_actors.billingOrder').limitPerParent(2),
  });

for (const movie of movies) {
  console.log(movie.title, movie.actors.map((actor) => `${actor.name} as ${actor.characterName}`));
}
```

```js [Function]
const firstTwoBilled = (query) => query.orderBy('movie_actors.billingOrder').limitPerParent(2);

const movies = await Movie.query().withGraphFetched({
  actors: { $modify: firstTwoBilled },
});

for (const movie of movies) {
  console.log(movie.title, movie.actors.map((actor) => `${actor.name} as ${actor.characterName}`));
}
```

:::

Each row of the join table counts: an actor with two characters in a movie takes both places, if they are billed first.

A person who acts in several of the movies counts for each of them.

## What it needs

- A query of a relation: a modifier of `withGraphFetched()`, `$relatedQuery()`, or `relatedQuery()` with `for()`. It throws in a query of a model class, or a modifier of `withGraphJoined()`, whose rows aren't one per model.
- Window functions: MySQL 8, MariaDB 10.2, SQLite 3.25 or Postgres.
- Order by columns, not by the names of computed selections, which the numbering doesn't have.
