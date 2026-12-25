# Rows from JSON arrays

A JSON array can be read as a table: one row per item, which can then be joined, grouped and filtered like any other rows. Each database has its own function for it:

| Database | Function |
| --- | --- |
| MySQL 8.0.4+ and MariaDB 10.6+ | `JSON_TABLE()` |
| PostgreSQL 17+ | `JSON_TABLE()`, and `jsonb_array_elements_text()` on any version |
| SQLite | `json_each()` |

The examples use the [example schema](/guide/example-schema.md), where `movies.metadata` holds an array of genres, like `{ "genres": ["drama", "thriller"] }`.

## One row per item of a column

The number of movies of each genre. `JSON_TABLE()` takes the JSON, a path to the items, and the columns to make of each item. As a join, it reads the `metadata` of each movie:

<!-- doc-test: only mysql postgres -->

```js
const genres = await Movie.query()
  .select('genres.genre')
  .count('* as movies')
  .crossJoin(
    raw(`json_table(movies.metadata, '$.genres[*]' columns (genre varchar(50) path '$')) as genres`),
  )
  .groupBy('genres.genre')
  .orderBy('genres.genre');

// [ { genre: 'comedy', movies: 1 }, { genre: 'drama', movies: 2 }, { genre: 'thriller', movies: 1 } ]
```

<!-- doc-test: run
const assert = require('node:assert/strict');
const counts = (rows) => rows.map((row) => `${row.genre}:${Number(row.movies)}`);
if (typeof genres !== 'undefined') {
  assert.deepEqual(counts(genres), ['comedy:1', 'drama:2', 'thriller:1']);
}
-->

- A movie whose array is empty, or whose `metadata` is `NULL`, has no rows, so the cross join leaves it out. `leftJoin(raw('json_table(...) as genres'), raw('true'))` keeps it, with a `NULL` genre.
- The order of the items isn't kept: MariaDB gave them in another order than MySQL. A column `n for ordinality` numbers them from 1.
- The path and the columns are SQL, not bindings: write them in the code, never from a request.

On PostgreSQL before 17, `jsonb_array_elements_text()` gives the items of an array as text:

<!-- doc-test: only postgres -->

```js
const genreCounts = await Movie.query()
  .select('genres.genre')
  .count('* as movies')
  .crossJoin(raw(`lateral jsonb_array_elements_text(movies.metadata -> 'genres') as genres(genre)`))
  .groupBy('genres.genre')
  .orderBy('genres.genre');
```

<!-- doc-test: run
if (typeof genreCounts !== 'undefined') {
  assert.deepEqual(counts(genreCounts), ['comedy:1', 'drama:2', 'thriller:1']);
}
-->

On SQLite, `json_each()` has a row for each item, with the item in `value`:

<!-- doc-test: only sqlite -->

```js
const genreRows = await Movie.query()
  .select('genres.value as genre')
  .count('* as movies')
  .crossJoin(raw(`json_each(movies.metadata, '$.genres') as genres`))
  .groupBy('genres.value')
  .orderBy('genres.value');
```

<!-- doc-test: run
if (typeof genreRows !== 'undefined') {
  assert.deepEqual(counts(genreRows), ['comedy:1', 'drama:2', 'thriller:1']);
}
-->

## A list of ids as one value

`whereIn('id', ids)` writes one `?` for each id, so each length of the list is another SQL statement, for the database and for the [SQL cache](/recipes/sql-cache.md). A JSON array is one value, whatever its length:

<!-- doc-test: only mysql -->

```js
const ids = [1, 3];

const movies = await Movie.query().whereIn(
  'id',
  raw(`select ids.id from json_table(?, '$[*]' columns (id int path '$')) as ids`, [
    JSON.stringify(ids),
  ]),
);
```

<!-- doc-test: run
if (typeof movies !== 'undefined') {
  assert.deepEqual(movies.map((movie) => movie.id).sort(), [1, 3]);
}
-->

MySQL and MariaDB still find the movies by their primary key: `EXPLAIN` shows `eq_ref` on `PRIMARY` for `movies`.

Check that the ids are numbers first. An item that isn't one becomes `NULL` on MySQL and `0` on MariaDB, which ignores `error on error` there:

<!-- doc-test: only mysql -->

```js
if (!ids.every(Number.isInteger)) {
  throw new Error('the ids must be integers');
}
```

On PostgreSQL, `= any(?)` with a JavaScript array is one value too. On SQLite, `json_each(?)` reads a JSON array, and finds the movies by their primary key:

<!-- doc-test: only postgres -->

```js
const pgMovies = await Movie.query().whereRaw('id = any(?)', [[1, 3]]);
```

<!-- doc-test: run
if (typeof pgMovies !== 'undefined') {
  assert.deepEqual(pgMovies.map((movie) => movie.id).sort(), [1, 3]);
}
-->

<!-- doc-test: only sqlite -->

```js
const sqliteMovies = await Movie.query().whereIn(
  'id',
  raw('select value from json_each(?)', [JSON.stringify([1, 3])]),
);
```

<!-- doc-test: run
if (typeof sqliteMovies !== 'undefined') {
  assert.deepEqual(sqliteMovies.map((movie) => movie.id).sort(), [1, 3]);
}
-->

## Related recipes

- [JSON queries](/recipes/json-queries.md): fields of JSON columns, and the `whereJson*` methods
- [Raw queries](/recipes/raw-queries.md): `raw()` and its bindings
- [Reports and totals](/recipes/reports-and-totals.md): counts and groups
