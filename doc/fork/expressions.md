# Expressions

The fork can build conditions, comparisons and arithmetic without raw SQL. Every method below returns a new `FunctionBuilder`. You can chain them, and use them anywhere a `fn()` works: in `select()` with `.as()`, `where()`, `having()`, `orderBy()`, join callbacks, `patch()` and `onConflict().merge()` values, and as arguments of other functions.

## Expression methods

`ref()`, `val()`, `fn()` and `raw()`, including `Model.ref()`, have these methods:

| Method                                                      | SQL                                                                                                                 |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `eq(value)`, `ne(value)`                                    | `(a = value)`, `(a <> value)`. `eq(null)` is `IS NULL` and `ne(null)` is `IS NOT NULL`, as in `where(column, null)` |
| `collate(collation)`                                        | Compares or sorts by another collation, like `ref('title').collate('utf8mb4_bin')`. Since 5.24.0                     |
| `isDistinctFrom(value)`, `isNotDistinctFrom(value)`         | Comparisons where `null` is a value. See [null-safe comparisons](#null-safe-comparisons)                             |
| `gt(value)`, `gte(value)`, `lt(value)`, `lte(value)`        | `(a > value)`, `(a >= value)`, ...                                                                                  |
| `in(values)`, `notIn(values)`                               | `(a IN (...))`. Takes an array or a subquery. `in([])` matches nothing                                              |
| `like(pattern)`, `between(min, max)`                        | `(a LIKE pattern)`, `(a BETWEEN min AND max)`                                                                       |
| `isNull()`, `isNotNull()`                                   | `(a IS NULL)`, `(a IS NOT NULL)`                                                                                    |
| `isBlank()`, `isNotBlank()`                                 | NULL, an empty string or only spaces: `(COALESCE(TRIM(a), '') = '')`                                                |
| `and(...conditions)`, `or(...conditions)`, `not()`          | `(a AND b AND ...)`, `(a OR b OR ...)`, `(NOT a)`                                                                   |
| `plus(value)`, `minus(value)`, `times(value)`, `div(value)` | `(a + value)`, `(a - value)`, ...                                                                                   |

```js
const { fn, ref, val } = require('objection');

await Review.query()
  .select(
    'id',
    // A constant column: 'review' as "type"
    val('review').as('type'),
    // true when the review has a body that isn't blank, or the top score
    Review.ref('body')
      .isNotBlank()
      .or(Review.ref('score').eq(10))
      .as('isFeatured'),
  )
  .where(Review.ref('score').between(5, 10))
  // The reviews of the preferred movie first: true sorts after false, so
  // with desc they come first.
  .orderBy(Review.ref('movieId').eq(preferredMovieId), 'desc');
```

```sql
-- postgres, with preferredMovieId = 1
select "id", 'review' as "type",
  ((COALESCE(TRIM("reviews"."body"), '') <> '') OR ("reviews"."score" = 10)) as "isFeatured"
from "reviews"
where ("reviews"."score" BETWEEN 5 AND 10)
order by ("reviews"."movieId" = 1) desc
```

Expressions are also values in `patch()`, so the database computes the new value from the current one. Nothing is read first, so concurrent updates don't overwrite each other:

```js
// Push the releases back by a year. With fromYear = 2024:
// update "movies" set "releaseYear" = ("movies"."releaseYear" + 1) where "releaseYear" >= 2024
await Movie.query()
  .patch({ releaseYear: Movie.ref('releaseYear').plus(1) })
  .where('releaseYear', '>=', fromYear);

// Never go below the lowest score, 1. With reviewId = 4:
// update "reviews" set "score" = GREATEST(("reviews"."score" - 1), 1) where "reviews"."id" = 4
await Review.query()
  .patch({ score: fn.greatest(Review.ref('score').minus(1), 1) })
  .findById(reviewId);
```

`GREATEST()` exists on postgres and MySQL. On SQLite, use `fn.max(a, b)`, which is its scalar `max()` with two arguments.

Conditions can be combined with `and()`, `or()` and `not()`, and used in `where()`:

```js
// Movies of two hours or more, or released before 2020, of studios other than 2 and 3.
const movies = await Movie.query()
  .select('id')
  .where(Movie.ref('runtimeMinutes').gte(120).or(Movie.ref('releaseYear').lt(2020)))
  .where(Movie.ref('studioId').in([2, 3]).not());
```

```sql
select "id" from "movies"
where (("movies"."runtimeMinutes" >= 120) OR ("movies"."releaseYear" < 2020))
  and (NOT ("movies"."studioId" IN (2, 3)))
```

`isBlank()` is handy for text columns that can be `NULL`, empty or only spaces:

```js
// Reviews whose body is NULL, '' or '   '.
const empty = await Review.query().where(Review.ref('body').isBlank());
// select "reviews".* from "reviews" where (COALESCE(TRIM("reviews"."body"), '') = '')
```

- Each method's SQL is wrapped in parentheses, so nesting expressions doesn't need any thought about operator precedence.
- Strings are values, the same as `fn()` arguments. For columns, use `ref()` or `Model.ref()`.
- Conditions are booleans on postgres, and `0` or `1` on MySQL and SQLite.
- Expressions don't trigger the [where-scope grouping](./breaking-changes.md#orwhere-no-longer-escapes-the-conditions-objection-adds) unless their arguments contain raw SQL.
- In TypeScript, values are checked against the type of the column: `Movie.ref('releaseYear').eq('2024')` is an error when `releaseYear` is a number. Dates can also be compared with strings.

## Null-safe comparisons

In SQL, a comparison with `null` is `null`, so `ne(7.5)` and `whereNot('rating', 7.5)` leave out the rows where `rating` is null, and `eq(ref('b'))` doesn't match two nulls. `isDistinctFrom(value)` and `isNotDistinctFrom(value)` compare `null` as a value: two nulls are equal, and `null` differs from everything else.

| Method                       | MySQL and MariaDB   | SQLite       | PostgreSQL and others          |
| ---------------------------- | ------------------- | ------------ | ------------------------------ |
| `a.isDistinctFrom(b)`        | `(NOT (a <=> b))`   | `(a IS NOT b)` | `(a IS DISTINCT FROM b)`     |
| `a.isNotDistinctFrom(b)`     | `(a <=> b)`         | `(a IS b)`   | `(a IS NOT DISTINCT FROM b)`   |

The SQL is picked when the query is built, so the same expression works on each database.

```js
// The movies whose rating isn't 7.5, including the ones without a rating.
await Movie.query().where(Movie.ref('rating').isDistinctFrom(7.5));

// The reviews whose score didn't change, also when both are null.
await Review.query().where(ref('score').isNotDistinctFrom(ref('previousScore')));
```

## `fn.case()`

`fn.case()` builds `CASE WHEN condition THEN result ... ELSE result END`. `fn.case(value)` builds `CASE value WHEN other THEN result ... END`. Without `else()`, the result is `NULL` when nothing matches. At least one `when()` is required.

```js
await Movie.query().select(
  // CASE value WHEN ...: compares studioId with each value.
  fn
    .case(Movie.ref('studioId'))
    .when(Studios.NORTH_PICTURES, 3)
    .when(Studios.HARBOR_FILMS, 1)
    .else(0)
    .as('studioScore'),
  // CASE WHEN ...: each when() takes a condition.
  fn
    .case()
    .when(Movie.ref('id').in(featuredMovieIds), 'featured')
    .else('regular')
    .as('placement'),
);
```

```sql
-- postgres, with NORTH_PICTURES = 1, HARBOR_FILMS = 2 and featuredMovieIds = [1, 3]
select (CASE "movies"."studioId" WHEN 1 THEN 3 WHEN 2 THEN 1 ELSE 0 END) as "studioScore",
  (CASE WHEN ("movies"."id" IN (1, 3)) THEN 'featured' ELSE 'regular' END) as "placement"
from "movies"
```

In TypeScript, the result type is the union of the results. For `placement` above, that's `'featured' | 'regular'`.

`fn.case()` in `orderBy()` sorts in an order that isn't alphabetical:

```js
// Studios in Canada first, then the ones in the USA, then everything else.
const studios = await Studio.query()
  .select('id', 'country')
  .orderBy(
    fn.case(Studio.ref('country')).when('Canada', 0).when('USA', 1).else(2),
  )
  .orderBy('id');
```

```sql
select "id", "country" from "studios"
order by (CASE "studios"."country" WHEN 'Canada' THEN 0 WHEN 'USA' THEN 1 ELSE 2 END) asc, "id" asc
```

## `fn.exists()`

`fn.exists(query)` is `(EXISTS (query))`.

```js
// The static relatedQuery() as a subquery refers to the movie of each row.
await Movie.query().select(
  'id',
  fn.exists(Movie.relatedQuery('reviews')).as('hasReviews'),
);
// select "id", (EXISTS (select "reviews".* from "reviews"
//   where "reviews"."movieId" = "movies"."id")) as "hasReviews" from "movies"

// The subquery can have conditions of its own.
await Movie.query().select(
  'id',
  fn
    .exists(Movie.relatedQuery('reviews').where('score', '>=', 8))
    .as('hasGoodReviews'),
);

// Movies without any reviews.
await Movie.query().where(fn.exists(Movie.relatedQuery('reviews')).not());
// select "movies".* from "movies" where (NOT (EXISTS (select "reviews".*
//   from "reviews" where "reviews"."movieId" = "movies"."id")))
```

On SQLite and MySQL, `hasReviews` and `hasGoodReviews` are `0` or `1`. On postgres they are booleans.

## Filtered aggregates

For whole reports built from these, see [reports and totals](/recipes/reports-and-totals.md).

Aggregate functions have a `filter(condition)` method that only aggregates the rows matching the condition. This works with `fn.count()`, `fn.sum()`, `fn.avg()`, `fn.min()`, `fn.max()`, `fn.countDistinct()`, `fn.groupConcat()`, `fn.jsonArrayAgg()`, `fn.std()`, `fn.variance()`, and the others. It's written as `CASE WHEN condition THEN value END`, so it works on every database. A second `filter()` adds its condition with `AND`. On non-aggregate functions, `filter()` throws.

`fn.count()` without arguments is `COUNT(*)`.

```js
await Movie.query()
  .select(
    'directorId',
    // All movies of the director.
    fn.count().as('movies'),
    // Only the movies that have a studio.
    fn.count().filter(Movie.ref('studioId').isNotNull()).as('withStudio'),
    // The distinct studios of the movies released since 2020.
    fn
      .countDistinct(Movie.ref('studioId'))
      .filter(Movie.ref('releaseYear').gte(2020))
      .as('recentStudios'),
  )
  .groupBy('directorId')
  .having(fn.count().gt(0));
```

```sql
-- MySQL
select `directorId`,
  COUNT(*) as `movies`,
  COUNT(CASE WHEN (`movies`.`studioId` IS NOT NULL) THEN 1 END) as `withStudio`,
  COUNT(DISTINCT CASE WHEN (`movies`.`releaseYear` >= 2020) THEN `movies`.`studioId` END) as `recentStudios`
from `movies`
group by `directorId`
having (COUNT(*) > 0)
```

A report of reviews per movie, which only lists the movies with at least one good review:

```js
const isGood = Review.ref('score').gte(7);

const movies = await Review.query()
  .select(
    'movieId',
    fn.count().as('reviews'),
    fn.count().filter(isGood).as('goodReviews'),
    // SUM() of no rows is NULL, so movies without good reviews get null.
    fn.sum(Review.ref('score')).filter(isGood).as('goodScoreTotal'),
  )
  .groupBy('movieId')
  // A filtered aggregate works in having() too.
  .having(fn.count().filter(isGood).gt(0))
  .orderBy('goodScoreTotal', 'desc');
```

```sql
-- postgres
select "movieId",
  COUNT(*) as "reviews",
  COUNT(CASE WHEN ("reviews"."score" >= 7) THEN 1 END) as "goodReviews",
  SUM(CASE WHEN ("reviews"."score" >= 7) THEN "reviews"."score" END) as "goodScoreTotal"
from "reviews"
group by "movieId"
having (COUNT(CASE WHEN ("reviews"."score" >= 7) THEN 1 END) > 0)
order by "goodScoreTotal" desc
```

With these reviews:

| id  | movieId | score |
| --- | ------- | ----- |
| 1   | 1       | 9     |
| 2   | 1       | 7     |
| 3   | 1       | 4     |
| 4   | 2       | 8     |
| 5   | 2       | 6     |
| 6   | 3       | 5     |

the result on SQLite is:

```js
[
  { movieId: 1, reviews: 3, goodReviews: 2, goodScoreTotal: 16 },
  { movieId: 2, reviews: 2, goodReviews: 1, goodScoreTotal: 8 },
];
```

Movie 3 has no good reviews, so `having()` leaves it out. The rows are `Review` instances with only the selected columns. On postgres, the `pg` driver returns the counts, and the sum of an `integer` column, as strings, because they are `bigint` values there.

## Window functions

`over({ partitionBy, orderBy })` turns an aggregate or a window function into a window function call. Strings in `partitionBy` and `orderBy` are column names. `orderBy` takes a column, `[column, 'desc']`, `{ column, order: 'desc' }` (since 5.24.0), or a list of them.

`rows: [start, end]` or `range: [start, end]` sets the frame, the rows of the partition that the function sees. A negative number is that many rows before the current one (for `range`, that much less in the value of `orderBy`), 0 is the current row, a positive number is after it, and `null` is unbounded. They work on postgres, MySQL 8, MariaDB and SQLite. Only integers and `null` are accepted, because the bounds are written into the SQL.

| Option                | SQL                                                       |
| --------------------- | --------------------------------------------------------- |
| `rows: [-2, 0]`       | `ROWS BETWEEN 2 PRECEDING AND CURRENT ROW`                |
| `rows: [null, 0]`     | `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`        |
| `rows: [null, null]`  | `ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING` |
| `rows: [1, 3]`        | `ROWS BETWEEN 1 FOLLOWING AND 3 FOLLOWING`                |
| `range: [-5, 5]`      | `RANGE BETWEEN 5 PRECEDING AND 5 FOLLOWING`               |

Without a frame, the database's default applies: with an `orderBy`, every row up to the current one and the rows that sort the same as it.

The window functions are:

- `fn.rowNumber()`, `fn.rank()`, `fn.denseRank()`, `fn.percentRank()`, `fn.cumeDist()`
- `fn.ntile(buckets)`
- `fn.lag(x, offset, default)`, `fn.lead(x, offset, default)`
- `fn.firstValue(x)`, `fn.lastValue(x)`, `fn.nthValue(x, n)`

They only work with `over()`, and throw without it. They work on postgres, MySQL 8, MariaDB and SQLite 3.25 or newer. MariaDB can get the values wrong when one select has [three different windows](/fork/mysql.md#what-is-different).

```js
// The first three reviews of each movie.
await Review.query()
  // Window functions can't be used in where(), so number the rows in a
  // subquery and filter on the number outside of it. The subquery gets the
  // table's name as its alias, so the rows still read as reviews.
  .from(
    Review.query()
      .select(
        'reviews.*',
        fn
          .rowNumber()
          .over({ partitionBy: 'movieId', orderBy: ['createdAt', 'asc'] })
          .as('rn'),
      )
      .as('reviews'),
  )
  .where('rn', '<=', 3);
```

```sql
select * from (
  select "reviews".*, ROW_NUMBER() OVER (PARTITION BY "movieId" ORDER BY "createdAt" ASC) as "rn"
  from "reviews"
) as "reviews"
where "rn" <= 3
```

```js
// The total runtime of the director's movies, next to each movie.
await Movie.query().select(
  'id',
  fn
    .sum(Movie.ref('runtimeMinutes'))
    .over({ partitionBy: 'directorId' })
    .as('directorMinutes'),
);
// select "id", SUM("movies"."runtimeMinutes") OVER (PARTITION BY "directorId") as "directorMinutes" from "movies"
```

With an `orderBy`, an aggregate only covers the rows up to the current one (and the rows with the same `orderBy` value), which makes a running total. `fn.lag()` reads a column of the previous row:

```js
const reviews = await Review.query()
  .select(
    'id',
    'movieId',
    'score',
    // The score of the movie's previous review, or 0 for its first one.
    fn
      .lag(Review.ref('score'), 1, 0)
      .over({ partitionBy: 'movieId', orderBy: 'createdAt' })
      .as('previousScore'),
    // The sum of the movie's scores so far.
    fn
      .sum(Review.ref('score'))
      .over({ partitionBy: 'movieId', orderBy: 'createdAt' })
      .as('runningTotal'),
    // 1 for the movie's highest score. Ties get the same rank.
    fn
      .rank()
      .over({ partitionBy: 'movieId', orderBy: ['score', 'desc'] })
      .as('rankByScore'),
  )
  .orderBy(['movieId', 'createdAt']);
```

```sql
-- postgres
select "id", "movieId", "score",
  LAG("reviews"."score", 1, 0) OVER (PARTITION BY "movieId" ORDER BY "createdAt") as "previousScore",
  SUM("reviews"."score") OVER (PARTITION BY "movieId" ORDER BY "createdAt") as "runningTotal",
  RANK() OVER (PARTITION BY "movieId" ORDER BY "score" DESC) as "rankByScore"
from "reviews"
order by "movieId" asc, "createdAt" asc
```

With the reviews of the [report above](#filtered-aggregates), where each movie's reviews were created in the order of their ids, the result on SQLite is:

| id  | movieId | score | previousScore | runningTotal | rankByScore |
| --- | ------- | ----- | ------------- | ------------ | ----------- |
| 1   | 1       | 9     | 0             | 9            | 1           |
| 2   | 1       | 7     | 9             | 16           | 2           |
| 3   | 1       | 4     | 7             | 20           | 3           |
| 4   | 2       | 8     | 0             | 8            | 1           |
| 5   | 2       | 6     | 8             | 14           | 2           |
| 6   | 3       | 5     | 0             | 5            | 1           |

## `fn.excluded()`

`fn.excluded(column)` is the value an upsert tried to insert. That's `VALUES(column)` on MySQL, and `excluded.column` on postgres and SQLite. MySQL 8.0.19 and later have a row alias that replaces `VALUES()`, but with it, MySQL rejects a column without a table in the same update as ambiguous, so `fn.excluded()` keeps `VALUES()` and its deprecation warning. See [Upserts](./knex.md#upserts).

```js
await MovieProducer.query()
  .insert({ movieId, personId, credit })
  .onConflict(['movieId', 'personId'])
  .merge({
    // Executive producers stay executive producers.
    credit: fn
      .case()
      .when(
        MovieProducer.ref('credit').eq('executive producer'),
        MovieProducer.ref('credit'),
      )
      .else(fn.excluded('credit')),
  });
```

```sql
-- postgres, with movieId = 1, personId = 4 and credit = 'producer'
insert into "movie_producers" ("credit", "movieId", "personId") values ('producer', 1, 4)
on conflict ("movieId", "personId") do update set
  "credit" = (CASE WHEN ("movie_producers"."credit" = 'executive producer') THEN "movie_producers"."credit" ELSE excluded."credit" END)
returning "movieId", "personId"

-- MySQL
insert into `movie_producers` (`credit`, `movieId`, `personId`) values ('producer', 1, 4)
on duplicate key update
  `credit` = (CASE WHEN (`movie_producers`.`credit` = 'executive producer') THEN `movie_producers`.`credit` ELSE VALUES(`credit`) END)
```

Combined with the expression methods, `fn.excluded()` adds to the existing value instead of replacing it:

```js
// Add an extended cut: insert the movie, or add to its runtime if the id exists.
await Movie.query()
  .insert({ id: 1, title: 'The Long Night', runtimeMinutes: 13 })
  .onConflict('id')
  .merge({ runtimeMinutes: Movie.ref('runtimeMinutes').plus(fn.excluded('runtimeMinutes')) });
```

```sql
-- postgres
insert into "movies" ("id", "runtimeMinutes", "title") values (1, 13, 'The Long Night')
on conflict ("id") do update set "runtimeMinutes" = ("movies"."runtimeMinutes" + excluded."runtimeMinutes")
returning "id"
```

On SQLite, a movie with `runtimeMinutes: 128` has `runtimeMinutes: 141` after an upsert with `runtimeMinutes: 13`. The model the query returns has the values that were passed to `insert()`, not the merged ones. See [Upserts](./knex.md#upserts) for how to get the stored row.

## `none()`

`none()` makes a query match no rows by adding `where (1 = 0)`. It's useful in modifiers when there's nothing to match:

```js
function forMovies(query, movieIds) {
  if (movieIds.length === 0) {
    return query.none();
  }

  query.whereIn('movieId', movieIds);
}
```

```js
// select "reviews".* from "reviews" where (1 = 0)
await Review.query().modify(forMovies, []); // []
await Review.query().modify(forMovies, []).resultSize(); // 0
```

On relation queries the owner condition is kept: `where "reviews"."movieId" in (1) and (1 = 0)`.
