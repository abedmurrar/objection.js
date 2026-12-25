# Reports and totals

Averages per movie, counts by category, the best of each group and running totals, with the numbers computed by the database. The examples use the [example schema](/guide/example-schema.md).

They all end with `castTo(Object)`, which returns plain rows instead of models: a row of a report isn't a movie. Postgres and MySQL return some totals as strings, to keep digits that a JavaScript number would lose, so convert the ones you calculate with, using `Number()`.

## A total for each row

The average score and the number of reviews of each movie. The left join keeps the movies without reviews:

::: code-group

```js [String]
const scores = await Movie.query()
  .leftJoinRelated('reviews')
  .select(
    'movies.id',
    'movies.title',
    fn.count(ref('reviews.id')).as('reviewCount'),
    fn.avg(ref('reviews.score')).as('averageScore'),
  )
  .groupBy('movies.id', 'movies.title')
  .orderBy('movies.id')
  .castTo(Object);

for (const row of scores) {
  console.log(row.title, Number(row.reviewCount), Number(row.averageScore));
  // The Long Night 2 8
  // Northern Lights 1 8
  // Paper Moons 1 4
}
```

```js [Object]
const scores = await Movie.query()
  .leftJoinRelated({ reviews: true })
  .select(
    'movies.id',
    'movies.title',
    fn.count(ref('reviews.id')).as('reviewCount'),
    fn.avg(ref('reviews.score')).as('averageScore'),
  )
  .groupBy('movies.id', 'movies.title')
  .orderBy('movies.id')
  .castTo(Object);

for (const row of scores) {
  console.log(row.title, Number(row.reviewCount), Number(row.averageScore));
  // The Long Night 2 8
  // Northern Lights 1 8
  // Paper Moons 1 4
}
```

:::

Count `reviews.id`, not `*`: a movie without reviews still has one row in a left join, and `count(*)` would say 1.

Join one relation at a time. With the actors joined too, each review would be counted once for every actor. For totals of several relations, use a [subquery for each](/recipes/tips.md#counts-of-related-rows-in-the-same-query).

## Only some groups

`where()` filters the rows before they're grouped, and `having()` filters the groups:

```js
const wellReviewed = await Review.query()
  .select('movieId', fn.avg(Review.ref('score')).as('averageScore'))
  .where('score', '>', 1)
  .groupBy('movieId')
  .having(fn.count().gte(2))
  .castTo(Object);

console.log(wellReviewed.map((row) => row.movieId)); // [ 1 ]
```

## Several counts in one query

`filter()` gives each aggregate its own condition, so a dashboard needs one query instead of one per number:

```js
const summary = await Review.query()
  .select(
    fn.count().as('all'),
    fn.count().filter(Review.ref('score').gte(7)).as('good'),
    fn.count().filter(Review.ref('score').lt(5)).as('bad'),
  )
  .first()
  .castTo(Object);

console.log(Number(summary.all), Number(summary.good), Number(summary.bad)); // 4 3 1
```

## Groups that aren't a column

[fn.case()](/fork/expressions.html#fn-case) puts the rows into groups you name:

```js
const length = fn
  .case()
  .when(Movie.ref('runtimeMinutes').lt(100), 'short')
  .when(Movie.ref('runtimeMinutes').lt(120), 'normal')
  .else('long');

const lengths = await Movie.query()
  .from(Movie.query().select('movies.*', length.as('length')).as('movies'))
  .select('length', fn.count().as('movies'))
  .groupBy('length')
  .orderBy('length')
  .castTo(Object);

console.log(lengths.map((row) => `${row.length}: ${row.movies}`)); // [ 'long: 1', 'normal: 1', 'short: 1' ]
```

The subquery names the group, and the outer query groups by that name. It gets the name of the table as its alias, so the outer query reads it like the table.

## The best of each group

The longest movie of each studio. `fn.rowNumber()` numbers the movies of a studio in a subquery, and the outer query keeps the first:

```js
const longest = await Movie.query()
  .from(
    Movie.query()
      .select(
        'movies.*',
        fn
          .rowNumber()
          .over({ partitionBy: 'studioId', orderBy: ['runtimeMinutes', 'desc'] })
          .as('position'),
      )
      .as('movies'),
  )
  .where('position', '<=', 1)
  .orderBy('studioId')
  .castTo(Object);

console.log(longest.map((row) => row.title)); // [ 'The Long Night', 'Northern Lights' ]
```

Use `<= 3` for the top three. With `fn.rank()` instead of `fn.rowNumber()`, movies of the same length share a place.

To load the first rows of a relation, like the latest reviews of each movie, [limitPerParent()](/recipes/latest-rows-per-parent.md) does this for you.

## Running totals and shares

An aggregate with `over()` keeps every row, and adds a total next to it. With an `orderBy`, it's the total so far. With `{}`, it's the total of all the rows:

```js
const catalog = await Movie.query()
  .select(
    'title',
    'runtimeMinutes',
    fn.sum(Movie.ref('runtimeMinutes')).over({ orderBy: 'releaseYear' }).as('minutesSoFar'),
    fn.sum(Movie.ref('runtimeMinutes')).over({}).as('allMinutes'),
  )
  .orderBy('releaseYear')
  .castTo(Object);

for (const row of catalog) {
  const share = Math.round((100 * row.runtimeMinutes) / Number(row.allMinutes));
  console.log(row.title, Number(row.minutesSoFar), `${share}%`);
  // Northern Lights 102 31%
  // Paper Moons 197 29%
  // The Long Night 325 39%
}
```

A frame picks the rows that each total sees. `rows: [-1, 0]` is the row before and the current one, for a moving average:

```js
const trend = await Movie.query()
  .select(
    'title',
    fn.avg(Movie.ref('runtimeMinutes')).over({ orderBy: 'releaseYear', rows: [-1, 0] }).as('average'),
  )
  .orderBy('releaseYear')
  .castTo(Object);

for (const row of trend) {
  console.log(row.title, Number(row.average));
  // Northern Lights 102
  // Paper Moons 98.5
  // The Long Night 111.5
}
```

`fn.lag()` reads the row before, for the change since last month. See [window functions](/fork/expressions.html#window-functions) for all of them.

## Keeping reports fast

- Index the columns that you filter and group by, and check that the database uses them: `await query.explain()` resolves to the plan. See [explain()](/api/query-builder/other-methods.md#explain).
- Let the database add. Loading 100,000 reviews to average them in JavaScript sends and builds 100,000 models.
- To send a long report as a file, [stream](/recipes/streaming.md) its rows.

## Related recipes

- [Expressions](/fork/expressions.md): every method that this page uses
- [Relation subqueries](/recipes/relation-subqueries.md)
- [Raw queries](/recipes/raw-queries.md): for what the query builder can't express
