# Named filters

Some conditions belong on every query of a request, not just the first one: the rows of the user's company, of a studio, or only the published ones. A model declares such conditions by name in its static `filters`, and a query turns them on with [filters()](/api/query-builder/other-methods.md#filters), with their arguments. They then apply to that query and to every query it starts: eager loading, joins, the reads and writes of graph operations, and its subqueries. Nothing is on unless a query asks for it.

The examples use the [example schema](/guide/example-schema.md), where each movie belongs to a studio.

## Declaring filters

A filter is a function that gets the query and the argument that `filters()` gives its name, and adds its conditions:

<!-- doc-test: skip: the run marker below gives the example schema's classes these filters -->

```js
class Movie extends Model {
  static tableName = 'movies';

  static filters = {
    // The table or its alias, which joins and subqueries change.
    studio: (query, studioId) => query.where(`${query.tableRef()}.studioId`, studioId),
    released: (query) => query.whereNotNull(`${query.tableRef()}.releaseYear`),
  };
}

class Review extends Model {
  static tableName = 'reviews';

  static filters = {
    minScore: (query, score) => query.where(`${query.tableRef()}.score`, '>=', score),
  };
}
```

<!-- doc-test: run
const assert = require('node:assert');
Movie.filters = {
  studio: (query, studioId) => query.where(`${query.tableRef()}.studioId`, studioId),
  released: (query) => query.whereNotNull(`${query.tableRef()}.releaseYear`),
};
Review.filters = {
  minScore: (query, score) => query.where(`${query.tableRef()}.score`, '>=', score),
};
-->

Use `query.tableRef()` for the table, not its name: inside a join or a relation subquery the table has an alias, like `directedMovies`.

## Turning them on

`filters()` takes the names of the filters and their arguments:

```js
const movies = await Movie.query().filters({ studio: 1 });
console.log(movies.map((movie) => movie.title)); // ['The Long Night']
```

<!-- doc-test: run
assert.deepStrictEqual(movies.map((movie) => movie.title), ['The Long Night']);
-->

A filter without an argument, like `released`, is turned on with `true`:

```js
const released = await Movie.query().filters({ studio: 2, released: true });
console.log(released.length); // 2
```

<!-- doc-test: run
assert.strictEqual(released.length, 2);
-->

A filter is added in its own parentheses, so an `orWhere()` of the query can't get around it:

```js
const found = await Movie.query()
  .filters({ studio: 1 })
  .where('title', 'Northern Lights')
  .orWhere('releaseYear', '>', 2020);
// select ... where ("title" = ? or "releaseYear" > ?) and "movies"."studioId" = ?

console.log(found.length); // 1, The Long Night
```

<!-- doc-test: run
assert.deepStrictEqual(found.map((movie) => movie.id), [1]);
-->

The arguments are bound like the values of `where()`, so they can come from a request.

## Where they reach

Each query that the filtered query starts applies the filters of its model class. A model class without a filter of that name is left alone: `Person` has no `studio` filter, so the people aren't filtered, but the movies of a person are.

::: code-group

```js [String]
const ada = await Person.query()
  .findById(1)
  .withGraphFetched('directedMovies.reviews')
  .filters({ studio: 1, minScore: 8 });

console.log(ada.directedMovies.map((movie) => movie.title)); // ['The Long Night']
console.log(ada.directedMovies[0].reviews.map((review) => review.score)); // [9]
```

```js [Object]
const ada = await Person.query()
  .findById(1)
  .withGraphFetched({ directedMovies: { reviews: true } })
  .filters({ studio: 1, minScore: 8 });

console.log(ada.directedMovies.map((movie) => movie.title)); // ['The Long Night']
console.log(ada.directedMovies[0].reviews.map((review) => review.score)); // [9]
```

:::

<!-- doc-test: run
assert.deepStrictEqual(ada.directedMovies.map((movie) => movie.title), ['The Long Night']);
assert.deepStrictEqual(ada.directedMovies[0].reviews.map((review) => review.score), [9]);
-->

The same with `withGraphJoined()`, `joinRelated()` and the subqueries of a query, like `relatedQuery()`. Since 5.24.0, that includes a subquery in a callback, like `where((group) => group.whereExists(Person.relatedQuery('directedMovies')))`. A table that a query names itself isn't filtered, as in `join('movies', ...)` or `whereExists((query) => query.from('movies'))`.

```js
const [joined] = await Person.query()
  .where('people.id', 1)
  .withGraphJoined('directedMovies')
  .filters({ studio: 2 });

console.log(joined.directedMovies.map((movie) => movie.title)); // ['Northern Lights']

const directors = await Person.query()
  .joinRelated('directedMovies')
  .filters({ studio: 2 })
  .distinct('people.name')
  .orderBy('people.name');

console.log(directors.map((person) => person.name)); // ['Ada Brook', 'Theo Grant']

const counts = await Person.query()
  .select('name', Person.relatedQuery('directedMovies').count().as('movieCount'))
  .whereIn('id', [1, 6])
  .orderBy('id')
  .filters({ studio: 2 });

console.log(counts.map((person) => Number(person.movieCount))); // [1, 1]
```

<!-- doc-test: run
assert.deepStrictEqual(joined.directedMovies.map((movie) => movie.title), ['Northern Lights']);
assert.deepStrictEqual(directors.map((person) => person.name), ['Ada Brook', 'Theo Grant']);
assert.deepStrictEqual(counts.map((person) => Number(person.movieCount)), [1, 1]);
-->

`$relatedQuery()` and `relatedQuery()` are queries of their own, which take `filters()` like any other:

```js
const ownMovies = await Person.relatedQuery('directedMovies').for(1).filters({ studio: 1 });
console.log(ownMovies.length); // 1
```

<!-- doc-test: run
assert.strictEqual(ownMovies.length, 1);
-->

## Writes

`patch()`, `update()` and `delete()` only change the rows of the filters, also through `$query()` and `$relatedQuery()`:

```js
const patched = await Movie.query().filters({ studio: 1 }).patch({ runtimeMinutes: 130 });
console.log(patched); // 1

const deleted = await Movie.query().filters({ studio: 1 }).deleteById(2);
console.log(deleted); // 0, Northern Lights belongs to the other studio
```

<!-- doc-test: run
assert.strictEqual(patched, 1);
assert.strictEqual(deleted, 0);
-->

A filter can leave the finds alone, so that everyone can read a row and only its studio can change it. `query.isFind()` tells them apart:

<!-- doc-test: skip: the run marker below adds the filter to the example schema's class -->

```js
class Movie extends Model {
  static filters = {
    ownWrites: (query, studioId) => {
      if (!query.isFind()) {
        query.where(`${query.tableRef()}.studioId`, studioId);
      }
    },
  };
}
```

<!-- doc-test: run
Movie.filters.ownWrites = (query, studioId) => {
  if (!query.isFind()) {
    query.where(`${query.tableRef()}.studioId`, studioId);
  }
};
-->

```js
const readable = await Movie.query().filters({ ownWrites: 1 });
console.log(readable.length); // 3

const written = await Movie.query()
  .filters({ ownWrites: 1 })
  .patch({ runtimeMinutes: 131 })
  .orderBy('id', 'desc')
  .limit(3);
console.log(written); // 1
```

<!-- doc-test: run
assert.strictEqual(readable.length, 3);
assert.strictEqual(written, 1);
-->

`relate()` can still relate a row of another studio with such a filter, except in a has-many relation: it finds the row, and doesn't change it.

Use 5.19.6 or newer for such a filter. Before, a write with a limit or a join could leave its condition out, see the [changelog](/release-notes/changelog.md).

[upsertGraph()](/recipes/syncing-a-relation.md) reads the current graph and changes it with the filters on, so it can't see, change or delete the rows of another studio. Without the filter, this would delete Northern Lights, which Ada directed too:

::: code-group

```js [String]
await Person.query()
  .filters({ studio: 1 })
  .upsertGraph({ id: 1, directedMovies: [{ id: 1, title: 'The Long Night (cut)' }] });

const titles = await Movie.query().orderBy('id');
console.log(titles.map((movie) => movie.title));
// ['The Long Night (cut)', 'Northern Lights', 'Paper Moons']
```

```js [Object]
await Person.query()
  .filters({ studio: 1 })
  .upsertGraph({ id: 1, directedMovies: [{ id: 1, title: 'The Long Night (cut)' }] });

const titles = await Movie.query().orderBy('id');
console.log(titles.map((movie) => movie.title));
// ['The Long Night (cut)', 'Northern Lights', 'Paper Moons']
```

:::

<!-- doc-test: run
assert.deepStrictEqual(titles.map((movie) => movie.title), ['The Long Night (cut)', 'Northern Lights', 'Paper Moons']);
-->

An upsert is filtered too: its `merge()` leaves the rows of another studio as they are. And `relate()` only relates the rows that the filters find:

```js
// Northern Lights, the movie 2, belongs to studio 2.
await Movie.query()
  .filters({ studio: 1 })
  .insert({ id: 2, title: 'Taken over', studioId: 1 })
  .onConflict('id')
  .merge();

const movie = await Movie.query().findById(2);
console.log(movie.title); // Northern Lights

const numRelated = await Person.relatedQuery('actedIn').for(6).filters({ studio: 1 }).relate(2);
console.log(numRelated); // 0
```

<!-- doc-test: run
assert.strictEqual(movie.title, 'Northern Lights');
assert.strictEqual(movie.studioId, 2);
assert.strictEqual(numRelated, 0);
-->

## What they don't do

- **The new rows of an insert aren't filtered.** They have the values they're given. Set the studio of new rows yourself, for example in [\$beforeInsert](/api/model/instance-methods.md#beforeinsert) from the [query context](/api/query-builder/other-methods.md#context).
- **They don't check the keys that a write puts in a row.** `relate()` looks its ids up with the filters, but an `insert()`, a `patch()` or the graph of an `insertGraph()` can have the id of a row of another studio in a foreign key. A foreign key that includes the studio, like `(studioId, movieId)`, makes the database refuse that.
- **They don't check the owner of `for(ids)`.** `Person.relatedQuery('directedMovies').for(1)` finds the movies of person 1 that the filters of `Movie` allow, whoever person 1 is. To check the owner too, give it as a query: `for(Person.query().findById(1).filters(filters))`.
- **An id in two spellings is an error in `patchMany()`**, like `us` and `US` on MySQL, also when the row with the id belongs to another studio.
- **They're never on by default.** Each `Model.query()`, `$query()` and `$relatedQuery()` starts without filters. Only the queries that a filtered query starts get them.
- **Raw SQL isn't filtered**: `knex.raw()`, `knex('movies')` and the SQL in `whereRaw()` are left as written.
- **The join table of a many-to-many relation** is only filtered when its `through.modelClass` declares the filter.

A name that neither the model class of the query nor a model class it reaches through its relations declares throws, so a typo fails instead of filtering nothing:

<!-- doc-test: throws: declares the filter "stuido" -->

```js
Movie.query().filters({ stuido: 1 });
```

So does an `undefined` argument, like a missing id of the user's studio.

## Every query of a request

Filters stay explicit: a query has them because it asked. To not repeat them, keep them with the request and start the queries from there:

```js
// For example in a middleware, from what the authentication verified.
function queriesOf(req) {
  const filters = { studio: req.user.studioId };
  return (Model) => Model.query().filters(filters);
}

const query = queriesOf({ user: { studioId: 2 } });

const studioMovies = await query(Movie).withGraphFetched('reviews').orderBy('id');
console.log(studioMovies.map((movie) => movie.reviews.length)); // [1, 1]
```

<!-- doc-test: run
assert.deepStrictEqual(studioMovies.map((movie) => movie.reviews.length), [1, 1]);
-->

In a relation's modifier, `filters()` applies to that relation and the relations below it:

```js
const director = await Person.query()
  .findById(6)
  .withGraphFetched('directedMovies(withGoodReviews).reviews')
  .modifiers({ withGoodReviews: (query) => query.filters({ minScore: 5 }) });

console.log(director.directedMovies[0].reviews.length); // 0
```

<!-- doc-test: run
assert.strictEqual(director.directedMovies[0].reviews.length, 0);
-->

## Filters, modifiers and onBuild()

- A [modifier](/recipes/modifiers.md) changes the one query or relation it's named in.
- A filter changes every query of the tree, for each model class that declares it.
- An `onBuild()` hook of the [query context](/api/query-builder/other-methods.md#context) also runs for every query of the tree, but for all model classes, and it doesn't reach subqueries or joins of `joinRelated()`. Filters are built on the same mechanism, with the names checked.
- The [soft delete plugin](/recipes/soft-deletes.md) hides the deleted rows of its models always, unless a query asks for them with `withDeleted()`.

## TypeScript

Type the query parameter, like in [modifiers](/fork/typescript.md#named-modifiers-are-checked), or the whole object with `Filters`:

<!-- doc-test: skip: TypeScript -->

```ts
import { Model, type Filters, type QueryBuilder } from '@abedmurrar/objection';

class Movie extends Model {
  static filters: Filters<QueryBuilder<Movie>> = {
    studio: (query, studioId: number) => query.where(`${query.tableRef()}.studioId`, studioId),
  };
}
```
