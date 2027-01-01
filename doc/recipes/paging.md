# Paging

Most of the queries can be paged using the [page](/api/query-builder/other-methods.html#page) or [range](/api/query-builder/other-methods.html#range) method.

```js
const result = await Movie.query()
  .where('releaseYear', '>', 2000)
  .orderBy('releaseYear', 'desc')
  .page(5, 100);

console.log(result.results.length); // --> 100
console.log(result.total); // --> 3341
```

The sort needs a column without equal values at its end, like the id, or rows can be on two pages or on none. See [Rows with the same value](#rows-with-the-same-value).

They run a second query that counts the rows, unless the page has fewer rows than you asked for: then it's the last page, and the total is known. A list that fits on one page takes one query.

There are some cases where [page](/api/query-builder/other-methods.html#page) and [range](/api/query-builder/other-methods.html#range) don't work.

1. In [modifyGraph](/api/query-builder/eager-methods.html#modifygraph) or modifiers:

::: code-group

```js [String]
// This doesn't work because the query `qb` fetches the
// `reviews` for all movies at once. Paging that query
// will not fetch 10 results for each movie, but
// 10 results in total.
const result = await Movie.query()
  .withGraphFetched('reviews')
  .modifyGraph('reviews', qb => qb.page(0, 10));
```

```js [Object]
// This doesn't work because the query `qb` fetches the
// `reviews` for all movies at once. Paging that query
// will not fetch 10 results for each movie, but
// 10 results in total.
const result = await Movie.query().withGraphFetched({
  reviews: { $modify: (qb) => qb.page(0, 10) },
});
```

:::

To load the first rows of each parent, use [limitPerParent](/api/query-builder/find-methods.html#limitperparent) in the modifier instead:

::: code-group

```js [String]
const movies = await Movie.query()
  .withGraphFetched('reviews')
  .modifyGraph('reviews', qb => qb.orderBy('score', 'desc').limitPerParent(10));
```

```js [Object]
const movies = await Movie.query().withGraphFetched({
  reviews: { $modify: (qb) => qb.orderBy('score', 'desc').limitPerParent(10) },
});
```

:::

2. When `withGraphJoined` is used:

::: code-group

```js [String]
// This doesn't work because of the way SQL joins work.
// Databases return the nested relations as a flattened
// list of records. Paging the query will page the
// flattened results which has alot more rows than
// the root query.
const result = await Movie.query()
  .withGraphJoined('reviews')
  .page(0, 10);
```

```js [Object]
// This doesn't work because of the way SQL joins work.
// Databases return the nested relations as a flattened
// list of records. Paging the query will page the
// flattened results which has alot more rows than
// the root query.
const result = await Movie.query()
  .withGraphJoined({ reviews: true })
  .page(0, 10);
```

:::

3. On updates and deletes, which have no rows to count. Use `limit()` and `offset()` there, which pick the rows like they do in a find:

<!-- doc-test: throws: page() and range() can only be used in a find query -->

```js
// Throws: page() and range() can only be used in a find query.
await Review.query().delete().page(2, 10);

// Deletes the third page of the bad reviews, by their ids.
await Review.query().delete().where('score', '<', 3).orderBy('id').limit(10).offset(20);
```

<!-- doc-test: run
// The block above stops at its first line, which throws: this runs the second.
await Review.query().delete().where('score', '<', 3).orderBy('id').limit(10).offset(20);
-->

To let the client filter and sort the list too, see [filtering and sorting from a request](/recipes/filtering-and-sorting.md).

## Rows with the same value

Many movies have the same `releaseYear`, and a database can give those in another order for each page. Then a movie is on two pages, and another one on none. End the sort with the id, so that every row has its own place:

```js
const result = await Movie.query()
  .where('releaseYear', '>', 2000)
  .orderBy('releaseYear', 'desc')
  .orderBy('id', 'desc')
  .page(5, 100);
```

With [orderPagesById](/api/model/static-properties.md#static-orderpagesbyid) on a base model class, `page()` and `range()` do it in every query that has an `orderBy()`:

```js
class BaseModel extends Model {
  static orderPagesById = true;
}
```

Of 35 rows with the same value, all pages of 10 together had 25 different ones on MySQL 8.4, 16 on MariaDB 10.6, and 34 on MariaDB 11.4 and 13.1. On PostgreSQL 19, pages of 7 had 34. With the id, every page has its own rows.

Sort the id in the direction of the last column. An index of MySQL and MariaDB ends with the primary key, so the index on the sort column has that order already. The third page of 20 rows, of a table of 100,000:

| MySQL 8.4, in ms                            | without the id | the id in the same direction | in the other direction |
| ------------------------------------------- | -------------- | ---------------------------- | ---------------------- |
| an index on the sort column                 | 0.4            | 0.4                          | 21.8                   |
| an index with another column after that one | 0.4            | 21.7                         | 21.7                   |
| no index                                    | 20.1           | 21.8                         | 21.5                   |

MariaDB has the same pattern: 0.3 to 0.5 ms with the index, and 10 to 18 ms where it sorts all the rows. PostgreSQL took 0.4 ms with each of the indexes, as it sorts only the rows with the same value.

[cursorPage()](#cursor-pagination) always sorts by the ids too.

## Counting at the same time

`page()` counts after its rows have arrived, as a page that isn't full needs no count. When the count is slow and most pages are full, run both at once with [resultSize](/api/query-builder/other-methods.html#resultsize), so that the request takes as long as the slower one instead of both:

```js
const query = Movie.query().where('releaseYear', '>', 2000);

const [results, total] = await Promise.all([
  query.clone().withGraphFetched('director').orderBy('id').limit(20),
  query.resultSize(),
]);
```

`resultSize()` leaves out the order, the limit and the relations of the query, and what it doesn't need of its `select()`. In a [transaction](/guide/transactions.html), which has one connection, the two queries run one after the other.

## Cursor pagination

[cursorPage](/api/query-builder/other-methods.html#cursorpage) pages by the values of the sort columns instead of an offset. It doesn't count the rows, and a page far into the result is as fast as the first one. Use it for infinite scrolling, APIs and exports, where the user goes to the next page rather than to page 2500:

<!-- doc-test: run
// A router that runs the route once, for the first page, and keeps what it
// sends.
const router = {
  get(path, route) {
    router.done = route({ query: {} }, { send: (body) => (router.sent = body) });
  },
};
-->

```js
router.get('/movies', async (req, res) => {
  const page = await Movie.query()
    .where('releaseYear', '>', 2000)
    .orderBy('title')
    .cursorPage(50, req.query.after);

  res.send({ movies: page.results, next: page.next });
});
```

<!-- doc-test: run
await router.done;
if (!Array.isArray(router.sent.movies) || router.sent.movies.length === 0) {
  throw new Error('the route sent no movies');
}
-->

The client passes `next` back as `after` until it is `null`. An invalid `after` throws a `ValidationError` with status code 400, so it becomes a 400 response like any other invalid input.

For the newest rows first, `orderBy('createdAt', 'desc')` is enough. The rows of the same date are sorted by the id, in the same direction, so an index on `createdAt` has the order of the pages on MySQL and MariaDB. On PostgreSQL, index `createdAt` and the id.

The rows whose sort column is `null` are on a page too, first or last as the database sorts them. `orderBy('runtimeMinutes', 'desc', 'last')` puts them last on every database.

Rows that are inserted or deleted between two requests don't shift the pages, as they do with an offset: no row is shown twice or skipped because another row was added before it.

With a join that finds several rows for a movie, like its reviews, a page can end between them, and the next page starts at the next movie. To page the movies with a high score, look for a review instead of joining them all:

```js
const { results, next } = await Movie.query()
  .whereExists(Movie.relatedQuery('reviews').where('score', '>=', 8))
  .orderBy('title')
  .cursorPage(50);
```

To select something from the reviews too, like their number, join them and use `groupBy('movies.id')`.

[`examples/jobs`](https://github.com/abedmurrar/objection.js/tree/main/examples/jobs) walks a table of 200,000 movies with `cursorPage()` in a batch job that saves its cursor after each page, so it carries on after a crash.

`cursorPage()` has no total and can't jump to a page. Use `page()` when you need either, or count the rows once with [resultSize](/api/query-builder/other-methods.html#resultsize).

