# Caching the SQL of small queries

Each query is built and compiled to SQL by knex before it runs, which takes a few microseconds. For an API that runs many small queries, like loading a movie by its id on every request, that's a share of each request that the SQL cache saves. The examples use the [example schema](/guide/example-schema.md).

## Turning it on

Set [useSqlCache](/api/model/static-properties.html#static-usesqlcache) on the model classes whose queries are small and frequent, or on a base class of all your models:

```js
class CachedMovie extends Movie {
  static useSqlCache = true;
}

const movie = await CachedMovie.query().findById(1);
const sameShape = await CachedMovie.query().findById(2);
console.log(movie.title, sameShape.title);
```

The first `findById()` compiles its SQL and caches it by the shape of the query, what the query does without its values. The second one has the same shape, so it runs the cached SQL with the id `2`, and knex doesn't build the query again. Hooks, validation and the models of the rows work as without the cache.

## What it saves

On MySQL 8.4, a `findById()` with the cache took 247 µs instead of 278 µs, 12% less, and finding 100 rows 13% less. On Postgres, 8% and 2% less. The round trip to the database is most of the time of a query, so the cache saves the most for many small queries, and little for queries that return many rows or wait on the disk. See [the SQL cache](/fork/performance.md#the-sql-cache) for all the numbers.

## Keeping queries cacheable

Only plain queries are cached: `findById()`, `where()` of a column with a value, `select()` of columns, `orderBy()`, `limit()`, `offset()`, `first()`, `delete()`, and `patch()` and `update()` of plain values. A query with anything else is built as usual, with no error and no difference in its result. So the frequent queries of a class are the ones to keep plain:

```js
// Cached: a where of a column with a value, an order and a limit.
const recent = await CachedMovie.query()
  .where('releaseYear', '>=', 2020)
  .orderBy('releaseYear', 'desc')
  .limit(10);

// Built as usual: whereIn(), joins, raw() and subqueries aren't cached.
const some = await CachedMovie.query().whereIn('id', [1, 2]);
```

A `null` value makes another shape, `IS NULL`, which isn't cached either, and so does a patch with a `null`. Inserts aren't cached. The full list is in the [useSqlCache](/api/model/static-properties.html#static-usesqlcache) reference.

## Safety

The values of a query are never part of the cache key, and they're always sent as bindings, as without the cache. The first run of each shape checks that knex bound exactly the values that the cache read, in the same order, or the shape isn't cached. Each model class and knex config keeps at most 10,000 shapes, so queries built from user input can't grow the cache without end.
