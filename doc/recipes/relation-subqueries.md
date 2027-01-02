# Relation subqueries

A `Movie` has a `HasManyRelation` named `reviews` to `Review`. Let's say you'd like to fetch movies with the number of reviews of each, without fetching the reviews. `withGraphFetched` can't do that, since it fetches the related rows in a query of their own (you can read more [here](/api/query-builder/eager-methods.html#withgraphfetched)). Use a subquery with the [relatedQuery](/api/model/static-methods.html#static-relatedquery) helper:

```js
const movies = await Movie.query().select(
  'movies.*',
  Movie.relatedQuery('reviews').count().as('reviewCount')
);

console.log(movies[0].reviewCount);
```

The generated SQL:

```sql
select "movies".*, (select count(*) from "reviews" where "reviews"."movieId" = "movies"."id") as "reviewCount" from "movies"
```

You can add as many subquery selects as you like, for example the average score next to the count. [relatedQuery](/api/model/static-methods.html#static-relatedquery) works with every relation type, not just `HasManyRelation`:

```js
const movies = await Movie.query().select(
  'movies.*',
  Movie.relatedQuery('reviews').count().as('reviewCount'),
  Movie.relatedQuery('reviews').avg('score').as('averageScore'),
  Movie.relatedQuery('actors').count().as('castSize')
);
```

```sql
select "movies".*, (select count(*) from "reviews" where "reviews"."movieId" = "movies"."id") as "reviewCount", (select avg("score") from "reviews" where "reviews"."movieId" = "movies"."id") as "averageScore", (select count(*) from "people" as "actors" inner join "movie_actors" on "actors"."id" = "movie_actors"."personId" where "movie_actors"."movieId" = "movies"."id") as "castSize" from "movies"
```

Another common use for subqueries is selecting the movies that have one or more reviews. Joins could do that too, but a subquery is often simpler, and modern databases run both just as fast:

```js
const movies = await Movie.query().whereExists(Movie.relatedQuery('reviews'));
```

```sql
select "movies".* from "movies" where exists (select "reviews".* from "reviews" where "reviews"."movieId" = "movies"."id")
```

The `select 1` of an `exists` subquery works too, though databases don't need it anymore:

```js
const movies = await Movie.query().whereExists(Movie.relatedQuery('reviews').select(1));
```

```sql
select "movies".* from "movies" where exists (select 1 from "reviews" where "reviews"."movieId" = "movies"."id")
```

The count can be filtered too, like the movies with at least two reviews:

```js
const movies = await Movie.query().where(Movie.relatedQuery('reviews').count(), '>=', 2);
```

```sql
select "movies".* from "movies" where (select count(*) from "reviews" where "reviews"."movieId" = "movies"."id") >= 2
```

## A relation in itself

The subquery has the name of its relation, like `people as mentor`. When a relation is used in itself, the inner subquery needs another name, so that it can read the columns of the outer one:

```js
const people = await Person.query().whereExists(
  Person.relatedQuery('mentor').whereExists(
    Person.relatedQuery('mentor').alias('mentor2').where('mentor2.name', 'like', 'A%'),
  ),
);
```

```sql
select "people".* from "people" where exists (select "mentor".* from "people" as "mentor" where "mentor"."id" = "people"."mentorId" and exists (select "mentor2".* from "people" as "mentor2" where "mentor2"."id" = "mentor"."mentorId" and "mentor2"."name" like 'A%'))
```

Without the `alias()`, the query throws an error. Before 5.28.0, it compared the inner mentors with themselves and found the wrong people.
