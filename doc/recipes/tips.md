# Tips that are easy to miss

Short answers to things that work differently than they look. For results that look wrong, see [common issues](/recipes/common-issues.md). The examples use the [example schema](/guide/example-schema.md).

## A missing row is undefined, not an error

`findById()`, `findOne()` and `first()` return `undefined` when no row matches, and a `patch()` of a missing row returns `0`. [throwIfNotFound()](/api/query-builder/other-methods.html#throwifnotfound) throws a `NotFoundError` instead, whose `statusCode` is 404:

```js
try {
  await Movie.query().findById(999).throwIfNotFound();
} catch (err) {
  console.log(err.name, err.statusCode); // NotFoundError 404
}

// Also for writes: throws when no row was patched.
await Movie.query().findById(1).patch({ runtimeMinutes: 130 }).throwIfNotFound();
```

## Counts are strings on Postgres

Postgres returns `count()` as a string, since it's a `bigint`, which JavaScript numbers can't always hold. MySQL and SQLite return a number:

```js
const [row] = await Movie.query().count('* as total');
console.log(typeof row.total); // 'string' on Postgres, 'number' on MySQL and SQLite

const total = await Movie.query().resultSize();
console.log(typeof total); // 'number' on every database
```

[resultSize()](/api/query-builder/other-methods.html#resultsize) returns a number. Or convert with `Number()`, which is exact up to 2^53.

## Counts of related rows in the same query

A subquery of [relatedQuery()](/api/model/static-methods.html#static-relatedquery) in a `select()` counts the related rows of each row, without loading them:

```js
const movies = await Movie.query()
  .select('movies.title', Movie.relatedQuery('reviews').count().as('reviewCount'))
  .orderBy('movies.id');

console.log(movies.map((movie) => `${movie.title}: ${movie.reviewCount}`));
```

```sql
select "movies"."title", (select count(*) from "reviews" where "reviews"."movieId" = "movies"."id") as "reviewCount" from "movies" order by "movies"."id" asc
```

The same works in `where()` and `orderBy()`. See [relation subqueries](/recipes/relation-subqueries.md).

## Relation names from user input

An API that takes the relations to load from a query parameter, like `?include=[actors,reviews]`, lets the client load any relation of the model, and the relations of those. Limit them with [allowGraph()](/api/query-builder/eager-methods.html#allowgraph):

::: code-group

```js [String]
const include = '[actors, director.mentor]'; // from the request

try {
  await Movie.query().allowGraph('[actors, reviews]').withGraphFetched(include);
} catch (err) {
  console.log(err.statusCode); // 400: director isn't allowed
}
```

```js [Object]
const include = '[actors, director.mentor]'; // from the request

try {
  await Movie.query().allowGraph({ actors: true, reviews: true }).withGraphFetched(include);
} catch (err) {
  console.log(err.statusCode); // 400: director isn't allowed
}
```

:::

The same goes for graphs that a client sends to `insertGraph()` and `upsertGraph()`. See [syncing a relation](/recipes/syncing-a-relation.md#graphs-from-user-input).

## Long aliases of withGraphJoined()

`withGraphJoined()` names each column of a related table by its path, like `director:directedMovies:title`. Postgres cuts identifiers at 63 characters, which would mix up the columns, so objection throws for a longer alias, on every database:

<!-- doc-test: throws: is over 63 characters long -->

::: code-group

```js [String]
// Throws: identifier director:directedMovies:actors:actedIn:director:directedMovies:id
// is over 63 characters long and would be truncated by the database engine.
await Movie.query().withGraphJoined('director.directedMovies.actors.actedIn.director.directedMovies');
```

```js [Object]
// Throws: identifier director:directedMovies:actors:actedIn:director:directedMovies:id
// is over 63 characters long and would be truncated by the database engine.
await Movie.query().withGraphJoined({
  director: {
    directedMovies: { actors: { actedIn: { director: { directedMovies: true } } } },
  },
});
```

:::

`{ minimize: true }` uses short aliases, and the result is the same:

::: code-group

```js [String]
const movies = await Movie.query().withGraphJoined(
  'director.directedMovies.actors.actedIn.director.directedMovies',
  { minimize: true },
);
```

```js [Object]
const movies = await Movie.query().withGraphJoined(
  { director: { directedMovies: { actors: { actedIn: { director: { directedMovies: true } } } } } },
  { minimize: true },
);
```

:::

Or load deep graphs with `withGraphFetched()`, which runs a query for each relation and has no aliases.

## Rows that aren't models

Aggregates return rows that aren't movies, but they're still made into `Movie` instances: the model's `$parseDatabaseJson()` and `$afterFind()` hooks run on them, and they have the model's methods. [castTo()](/api/query-builder/other-methods.html#castto) with `Object` returns the plain rows:

```js
const perYear = await Movie.query()
  .select('releaseYear')
  .count('* as movies')
  .groupBy('releaseYear')
  .orderBy('releaseYear')
  .castTo(Object);

console.log(perYear[0] instanceof Movie); // false
```

In TypeScript, `castTo<T>()` types the rows as `T`. See [castTo()](/fork/typescript.html#runafter-and-castto-t-set-the-result-type).

## What MySQL and MariaDB do differently

- MySQL has no `returning()`: knex warns and leaves it out. An insert gets the id of its row from the insert id, or reads the [UUID of a default](/fork/mysql.md#ids-that-aren-t-auto-increment) before it, and the other columns aren't read back, so read the row again for its defaults. MariaDB 10.5 and newer has `INSERT ... RETURNING`, which objection uses for the ids that the insert id doesn't give.
- knex compiles some clauses of updates and deletes only on some databases, like a limit. See [knex methods](/fork/knex.md).
- Field expressions of JSON columns, like `ref('metadata:budget')`, compile to `JSON_EXTRACT()`. See [MySQL](/fork/mysql.md) for what the fork does for MySQL and MariaDB.
