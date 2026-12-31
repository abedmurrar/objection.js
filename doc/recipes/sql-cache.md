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

Only plain queries are cached: `findById()`, `where()`, `whereIn()`, `whereNull()`, `whereBetween()` and their variants of columns with values, `select()` of columns, `count()`, `max()` and the other aggregates of a column, `groupBy()`, `orderBy()`, `limit()`, `offset()`, `first()`, `delete()`, `patch()` and `update()` of plain values, and `insert()` of one row. The queries that `withGraphFetched()` loads the relations with are such queries too, when the class of the related rows uses the cache, and so are `withGraphJoined()` and `joinRelated()` of relations without modifiers. The count that `resultSize()` and `page()` run is cached along with them. A query with anything else is built as usual, with no error and no difference in its result. So the frequent queries of a class are the ones to keep plain:

```js
// Cached: a where of a column with a value, an order and a limit.
const recent = await CachedMovie.query()
  .where('releaseYear', '>=', 2020)
  .orderBy('releaseYear', 'desc')
  .limit(10);

// Cached too: an object of columns, a list and an or.
const some = await CachedMovie.query()
  .where({ title: 'Heat', releaseYear: 1995 })
  .orWhereIn('id', [1, 2]);

// Cached too: an aggregate of a column for each group.
const perYear = await CachedMovie.query()
  .select('releaseYear')
  .count('id as movieCount')
  .groupBy('releaseYear');

// Cached too: columns given with ref(), since 5.22.0.
const newest = await CachedMovie.query()
  .where(CachedMovie.ref('releaseYear'), '>=', 2020)
  .orderBy(CachedMovie.ref('releaseYear'), 'desc');

// Cached too: a joined relation, also with a where of its columns.
const byDirector = await CachedMovie.query()
  .withGraphJoined('director')
  .where('director.name', 'Ada Brook');

// Built as usual: callbacks, a join() of your own, raw() and subqueries aren't
// cached.
const others = await CachedMovie.query().where((query) => {
  query.where('id', 1).orWhere('title', 'Heat');
});
```

A `null` makes another shape than a value: `IS NULL` in a `where()`, and a row of its own in an insert or a patch. Both are cached. The order of the columns of an insert doesn't matter. An insert through a relation, like `movie.$relatedQuery('reviews').insert()`, is cached too, when the class of the related rows has the setting. Inserts of several rows aren't cached, since each number of rows is SQL of its own:

```js
// Two inserts of one shape: the second runs the SQL of the first.
await CachedMovie.query().insert({ title: 'Heat', releaseYear: 1995 });
await CachedMovie.query().insert({ releaseYear: 1999, title: 'The Insider' });
```

The full list is in the [useSqlCache](/api/model/static-properties.html#static-usesqlcache) reference.

### Finding the queries that aren't cached

Each query is published on the [tracing channel](/recipes/tracing.md), and since 5.24.0 `sqlFromCache` says whether its SQL came from the cache. This counts the runs of each query, and how many of them the cache served:

```js
const diagnosticsChannel = require('node:diagnostics_channel');

const queries = new Map();

diagnosticsChannel.subscribe('tracing:objection:query:start', ({ modelClass, sql, sqlFromCache }) => {
  if (modelClass.useSqlCache) {
    const query = queries.get(sql) ?? { runs: 0, fromCache: 0 };
    query.runs += 1;
    query.fromCache += sqlFromCache ? 1 : 0;
    queries.set(sql, query);
  }
});

for (const id of [1, 2, 3]) {
  await CachedMovie.query().findById(id);
  await CachedMovie.query().where((query) => query.where('id', id).orWhere('title', 'Heat'));
}

for (const [sql, { runs, fromCache }] of queries) {
  if (runs > 1 && fromCache === 0) {
    console.log(`built ${runs} times: ${sql}`);
  }
}

// built 3 times: select `movies`.* from `movies` where (`id` = ? or `title` = ?)
```

The first run of a query is never from the cache, so look at the ones that ran more than once.

## Prepared statements

On MySQL and MariaDB, [usePreparedStatements](/api/model/static-properties.html#static-usepreparedstatements) runs the queries that the cache runs again as prepared statements, with the driver's `execute()`. The server then parses and plans each shape once for each connection, and later runs only get the values:

```js
class PreparedMovie extends Movie {
  static useSqlCache = true;
  static usePreparedStatements = true;
}

const first = await PreparedMovie.query().findById(1);
const prepared = await PreparedMovie.query().findById(2);
console.log(first.title, prepared.title);
```

It needs `useSqlCache`, and the `mysql2` or `mariadb` driver. Other databases and drivers ignore it, and so does the first run of each shape, which compiles the SQL. Measured on 2026-12-25 against MySQL 8.4 and MariaDB 10.6 on the same machine, the median of 7 rounds of 5,000 queries:

| Driver and server | `findById()` | `where()`, `orderBy()`, `limit(20)` | `patch()` by id |
| --- | --- | --- | --- |
| `mysql2`, MySQL 8.4 | 110 → 103 µs | 143 → 135 µs | 109 → 107 µs |
| `mariadb`, MariaDB 10.6 | 125 → 113 µs | 162 → 149 µs | 110 → 99 µs |
| `mysql2`, MariaDB 10.6 | 119 → 111 µs | 154 → 141 µs | 111 → 105 µs |

The results are the same as without it, except for a zero date and three comparisons on MySQL, listed below. Every column type tested returned the same values with `execute()` as with `query()`, on both drivers and both servers: integers, `BIGINT`, `DECIMAL` (a string), floats, `BIT`, `YEAR`, dates and times, strings, binary, `ENUM`, `SET`, `JSON` and `NULL`. Values of every type that the cache takes were also bound alike, in `where()`, `limit()` and `offset()`, and an `insert()` and a `patch()` stored them alike in columns of every type. Hooks, transactions, the `query` events of knex and the errors of the database work as without it.

The SQL of a prepared statement ends with the types of its values, like `/* number string */`, which you see in the logs of the server. MySQL keeps the type of a parameter from one run of a statement to the next, so without the comment a string would be compared as a number after a run with a number. A query with an integer of 1e15 or more, a `Date`, or a `bigint` with `mysql2` runs without a prepared statement, because the drivers send those in a way that a text or a `BIT` column stores or compares differently.

The drivers also read some rows differently, and these queries keep running without a prepared statement:

- All queries of a connection with a `typeCast` function, or `typeCast: false`. With `mysql2`, `field.string()` can't read a number from the row of a prepared statement.
- A query that selects a `FLOAT` column, which would be `0.10000000149011612` instead of `0.1`. With `mariadb`, also one that selects a `TIME` column with fractions of a second, like `TIME(3)`.

A zero date in a `DATE` column, `0000-00-00`, is an invalid `Date` in the row of a prepared statement with `mysql2`, and `1899-11-30` without one.

MySQL takes the type of the column for some values, which makes three differences. MariaDB has none of them:

- A date column compared with something that isn't a date, like `where('seenAt', 'x')` or `where('seenAt', '>', 5)`, finds no rows. Without prepared statements, the text is an error and the number is compared with the date as a number.
- A `YEAR` column isn't compared with a year of two digits: `where('year', 26)` finds no rows of 2026. `where('year', 2026)` does.
- A JSON column is ordered in another way against a boolean, like `where('json', '<', true)`. `where('json', true)` finds the same rows.

Each connection keeps its statements until the driver drops the least used ones, and the server limits the statements of all its connections together with `max_prepared_stmt_count`, 16,382 by default. The drivers keep up to 16,000 statements a connection with `mysql2` (`maxPreparedStatements`) and 256 with `mariadb` (`prepareCacheLength`). So with `mysql2`, set its limit in the connection config so that the connections of all your apps stay below the server's:

<!-- doc-test: skip: a knex config -->

```js
const knex = require('knex')({
  client: 'mysql2',
  connection: { host: '127.0.0.1', user: 'app', database: 'app', maxPreparedStatements: 500 },
  pool: { min: 2, max: 10 },
});
```

When the server has no room for another statement, the query runs without one instead of failing. It then takes a round trip more, since the server is asked first, so raise the limit or lower the drivers' if you see `Prepared_stmt_count` close to it.

## Safety

The values of a query are never part of the cache key, and they're always sent as bindings, as without the cache. The first run of each shape checks that knex bound exactly the values that the cache read, in the same order, or the shape isn't cached. A query whose SQL has the values in another order than its clauses, like `where(...).findById(id).orWhere(...)`, isn't cached. Each model class and knex config keeps at most 10,000 shapes, so queries built from user input can't grow the cache without end.
