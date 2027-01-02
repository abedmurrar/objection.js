# Common issues

Results that look like a bug and aren't. Some are how SQL works, some are how a database driver works, and some are how objection is meant to work. The examples use the [example schema](/guide/example-schema.md).

| What you see | Why | Comes from |
| --- | --- | --- |
| [The wrong `id` after a join](#the-wrong-id-after-a-join) | two columns have one name | the driver |
| [The same row more than once](#the-same-row-more-than-once) | a join gives a row for each match | SQL |
| [Rows with null are missing](#rows-with-null-are-missing) | nothing is equal or unequal to `null` | SQL |
| [whereNotIn() finds nothing](#wherenotin-finds-nothing) | the list has a `null` | SQL |
| [A left join loses rows](#a-left-join-loses-rows) | `where()` filters after the join | SQL |
| [orWhere() finds too much](#orwhere-finds-too-much) | `and` binds tighter than `or` | SQL |
| [Rows in another order each time](#rows-in-another-order-each-time) | there is no `orderBy()` | SQL |
| [Upper and lower case are the same](#upper-and-lower-case-are-the-same) | the collation of the column | MySQL and MariaDB |
| [Numbers that are strings](#numbers-that-are-strings) | JavaScript numbers can't hold them | the driver |
| [A query that never runs, or runs twice](#a-query-that-never-runs-or-runs-twice) | `await` runs it | by design |
| [A union fails with withGraphFetched()](#a-union-fails-with-withgraphfetched) | only the first query gets the key of the relation | by design |
| [A relation is undefined](#a-relation-is-undefined) | it wasn't loaded | by design |
| [modifyGraph() doesn't filter the parents](#modifygraph-doesn-t-filter-the-parents) | it filters the related rows | by design |
| [A model keeps its old values](#a-model-keeps-its-old-values) | `patch()` only writes | by design |
| [Related rows disappear after upsertGraph()](#related-rows-disappear-after-upsertgraph) | the graph is the whole new state | by design |

## The wrong id after a join

A row is an object, and an object has one value for each name. When a query selects `movies.id` and `studio.id`, the database sends both, and the last one stays:

<!-- doc-test: only sqlite postgres -->

```js
const movie = await Movie.query()
  .joinRelated('studio')
  .select('movies.id', 'movies.title', 'studio.id')
  .where('movies.id', 3)
  .first();

console.log(movie.title, movie.id); // Paper Moons 2: the id of the studio
```

<!-- doc-test: run
if (typeof movie !== 'undefined') {
  require('node:assert/strict').deepEqual([movie.title, movie.id], ['Paper Moons', 2]);
}
-->

`mysql2`, `pg` and the SQLite drivers do this, also for `select('movies.*', 'studio.*')`. The `mariadb` driver throws "duplicate field name" instead. Up to version 5.26.1, `withGraphFetched()` in such a query also loaded the relations by the wrong id.

::: warning
Don't write with such a model. Its `id` is the studio's, so `$query()` changes or deletes the movie that happens to have that id. Objection can't notice it, because the row only has the one `id`:

<!-- doc-test: only sqlite postgres -->

```js
await movie.$query().patch({ title: 'Paper Moons 2' });

const changed = await Movie.query().findOne({ title: 'Paper Moons 2' });
console.log(changed.id); // 2: Northern Lights has lost its title
```

<!-- doc-test: run
if (typeof changed !== 'undefined') {
  require('node:assert/strict').equal(changed.id, 2);
  require('node:assert/strict').equal((await Movie.query().findById(3)).title, 'Paper Moons');
  await Movie.query().findById(2).patch({ title: 'Northern Lights' });
}
-->
:::

Give one of the columns another name:

```js
const renamed = await Movie.query()
  .joinRelated('studio')
  .select('movies.*', 'studio.id as studioKey')
  .where('movies.id', 3)
  .first();

console.log(renamed.id, renamed.studioKey); // 3 2
```

<!-- doc-test: run
require('node:assert/strict').deepEqual([renamed.id, renamed.studioKey], [3, 2]);
-->

Or load the studio as an object of its own, with [withGraphJoined()](/api/query-builder/eager-methods.md#withgraphjoined), which names every column by its relation:

```js
const nested = await Movie.query().withGraphJoined('studio').findById(3);

console.log(nested.id, nested.studio.id); // 3 2
```

<!-- doc-test: run
require('node:assert/strict').deepEqual([nested.id, nested.studio.id], [3, 2]);
-->

## The same row more than once

A join gives one row for each match. Ada Brook directed two movies, so she's found twice:

```js
const directors = await Person.query()
  .joinRelated('directedMovies')
  .where('people.name', 'Ada Brook')
  .select('people.*');

console.log(directors.length); // 2
```

<!-- doc-test: run
require('node:assert/strict').equal(directors.length, 2);
-->

To only ask whether there is a match, use a subquery. It finds each person once:

```js
const people = await Person.query()
  .whereExists(Person.relatedQuery('directedMovies'))
  .where('people.name', 'Ada Brook');

console.log(people.length); // 1
```

<!-- doc-test: run
require('node:assert/strict').equal(people.length, 1);
-->

See [relation subqueries](/recipes/relation-subqueries.md).

## Rows with null are missing

In SQL, `null` means unknown, so `null != 1` isn't true. Most people here have no mentor, and this doesn't find them:

```js
const others = await Person.query().where('mentorId', '!=', 1);

console.log(others.length); // 1
```

<!-- doc-test: run
require('node:assert/strict').deepEqual(others.map((it) => it.name), ['Nina Cole']);
-->

Ask for them too:

```js
const othersAndNone = await Person.query().where((query) =>
  query.where('mentorId', '!=', 1).orWhereNull('mentorId'),
);

console.log(othersAndNone.length); // 5
```

<!-- doc-test: run
require('node:assert/strict').equal(othersAndNone.length, 5);
-->

## whereNotIn() finds nothing

It's the same rule. One `null` in the list makes `not in` unknown for every row that isn't in the list. This looks for the people who are nobody's mentor:

```js
const nobody = await Person.query().whereNotIn('id', Person.query().select('mentorId'));

console.log(nobody.length); // 0
```

<!-- doc-test: run
require('node:assert/strict').equal(nobody.length, 0);
-->

Leave the nulls out of the subquery:

```js
const notMentors = await Person.query().whereNotIn(
  'id',
  Person.query().select('mentorId').whereNotNull('mentorId'),
);

console.log(notMentors.length); // 4
```

<!-- doc-test: run
require('node:assert/strict').equal(notMentors.length, 4);
-->

## A left join loses rows

A left join keeps the people without a mentor, with `null` in the mentor's columns. A `where()` on such a column then removes them again:

```js
const withMentor = await Person.query()
  .leftJoinRelated('mentor')
  .where('mentor.name', 'Ada Brook')
  .select('people.name');

console.log(withMentor.length); // 1
```

<!-- doc-test: run
require('node:assert/strict').equal(withMentor.length, 1);
-->

Put the condition in the join to keep everyone:

```js
const everyone = await Person.query()
  .leftJoin('people as mentor', (join) =>
    join.on('mentor.id', 'people.mentorId').andOnVal('mentor.name', 'Ada Brook'),
  )
  .select('people.name', 'mentor.name as mentorName');

console.log(everyone.length); // 6
```

<!-- doc-test: run
require('node:assert/strict').equal(everyone.length, 6);
require('node:assert/strict').equal(everyone.filter((it) => it.mentorName !== null).length, 1);
-->

## orWhere() finds too much

`and` binds tighter than `or`, so this finds the movies of 2019 of every studio:

```js
// where studioId = 1 and runtimeMinutes < 100 or releaseYear = 2019
const tooMany = await Movie.query()
  .where('studioId', 1)
  .where('runtimeMinutes', '<', 100)
  .orWhere('releaseYear', 2019);

console.log(tooMany.map((it) => it.studioId)); // [ 2 ]
```

<!-- doc-test: run
require('node:assert/strict').deepEqual(tooMany.map((it) => it.studioId), [2]);
-->

A callback adds the parentheses:

```js
// where studioId = 1 and (runtimeMinutes < 100 or releaseYear = 2019)
const ofStudio = await Movie.query()
  .where('studioId', 1)
  .where((query) => query.where('runtimeMinutes', '<', 100).orWhere('releaseYear', 2019));

console.log(ofStudio.length); // 0
```

<!-- doc-test: run
require('node:assert/strict').equal(ofStudio.length, 0);
-->

See [precedence and parentheses](/recipes/precedence-and-parentheses.md).

## Rows in another order each time

Without an `orderBy()`, the database returns the rows in any order, and the order can change when an index or the data does. With an `orderBy()` of a column that isn't unique, like a date, the rows with the same value can change places, and a list with pages repeats some rows and skips others. End the sort with the id:

```js
const newest = await Movie.query().orderBy('releaseYear', 'desc').orderBy('id').page(0, 2);
```

[Rows with the same value](/recipes/paging.md#rows-with-the-same-value) has a setting that does this for every page.

## Upper and lower case are the same

The default collations of MySQL and MariaDB ignore the case and accents, also in unique indexes. PostgreSQL and SQLite compare both:

<!-- doc-test: only mysql -->

```js
const ada = await Person.query().findOne({ name: 'ADA BROOK' });

console.log(ada.name); // Ada Brook
```

<!-- doc-test: run
if (typeof ada !== 'undefined') {
  require('node:assert/strict').equal(ada.name, 'Ada Brook');
}
-->

Give a column a collation that compares them, like `utf8mb4_bin`, if it must. A number also matches text there: see [A number matches text on MySQL](/recipes/values-and-structure.md#a-number-matches-text-on-mysql).

## Numbers that are strings

A JavaScript number is exact only up to 2^53 and can't hold every decimal, so drivers return some numbers as strings: `DECIMAL` on MySQL, MariaDB and PostgreSQL, and `BIGINT` and `count()` on PostgreSQL. Then `'10' + 1` is `'101'`. Convert the value with `Number()` when it's small enough, or use [resultSize()](/api/query-builder/other-methods.md#resultsize) for a count.

Dates can also be off by some hours, when the app and the database have other time zones. [Settings that change results](/recipes/database-settings.md) has the details of each database.

## A query that never runs, or runs twice

A query runs when it's awaited, or when its `then()` is called. Building it does nothing:

```js
const before = await Movie.query().findById(1);

Movie.query().findById(1).increment('runtimeMinutes', 1); // no await: nothing happens

const after = await Movie.query().findById(1);
console.log(after.runtimeMinutes - before.runtimeMinutes); // 0
```

<!-- doc-test: run
require('node:assert/strict').equal(after.runtimeMinutes, before.runtimeMinutes);
-->

And each `await` of the same query runs it again:

```js
const query = Movie.query().findById(1).increment('runtimeMinutes', 1);
await query;
await query;

const twice = await Movie.query().findById(1);
console.log(twice.runtimeMinutes - after.runtimeMinutes); // 2
```

<!-- doc-test: run
require('node:assert/strict').equal(twice.runtimeMinutes - after.runtimeMinutes, 2);
-->

Keep the result in a variable, not the query. In a transaction, a query also needs the `trx`, like `Movie.query(trx)`, or it runs outside of it: see [Using a transaction](/guide/transactions.md#using-a-transaction).

## A union fails with withGraphFetched()

To load the studios, objection needs the `studioId` of each movie. When the query doesn't select it, objection adds it, and removes it from the results afterwards. With a union it's added to the first query only, and the database rejects queries with a different number of columns:

<!-- doc-test: throws: number of -->

```js
await Movie.query()
  .select('id', 'title')
  .where('releaseYear', '<', 2000)
  .union(Movie.query().select('id', 'title').where('runtimeMinutes', '>', 120))
  .withGraphFetched('studio');
```

Objection doesn't add it to the others, as `union()` compares all the columns to find the rows that are the same. Select the key in each query:

```js
const oldOrLong = await Movie.query()
  .select('id', 'title', 'studioId')
  .where('releaseYear', '<', 2000)
  .union(Movie.query().select('id', 'title', 'studioId').where('runtimeMinutes', '>', 120))
  .withGraphFetched('studio');
```

Queries without a `select()` have all the columns, so they need nothing.

## A relation is undefined

Objection never loads a relation on its own when you read it, since that would hide a query for each row. Until it's loaded, the property is `undefined`. After loading, a relation without a match is `null`, or an empty array:

```js
const sam = await Person.query().findById(2);
console.log(sam.mentor); // undefined: not loaded

const omar = await Person.query().findById(4).withGraphFetched({ mentor: true, directedMovies: true });
console.log(omar.mentor, omar.directedMovies.length); // null 0: loaded, and there is none
```

<!-- doc-test: run
require('node:assert/strict').equal(sam.mentor, undefined);
require('node:assert/strict').equal(omar.mentor, null);
require('node:assert/strict').deepEqual(omar.directedMovies, []);
-->

## modifyGraph() doesn't filter the parents

[modifyGraph()](/api/query-builder/eager-methods.md#modifygraph) changes the query of the related rows. Every person is still found, most of them with an empty list:

```js
const all = await Person.query()
  .withGraphFetched({ directedMovies: true })
  .modifyGraph('directedMovies', (query) => query.where('releaseYear', 2024));

console.log(all.length); // 6
```

<!-- doc-test: run
require('node:assert/strict').equal(all.length, 6);
-->

Filter the people with a subquery:

```js
const directorsOf2024 = await Person.query()
  .whereExists(Person.relatedQuery('directedMovies').where('releaseYear', 2024))
  .withGraphFetched({ directedMovies: true });

console.log(directorsOf2024.length); // 1
```

<!-- doc-test: run
require('node:assert/strict').equal(directorsOf2024.length, 1);
-->

A `limit()` in `modifyGraph()` has a trap of its own: it limits the related rows of all the parents together. See [The latest rows of each parent](/recipes/latest-rows-per-parent.md).

## A model keeps its old values

`patch()` writes to the database and returns the number of rows. It doesn't know about a model that you read before:

```js
const moons = await Movie.query().findById(3);
const count = await Movie.query().findById(3).patch({ runtimeMinutes: 96 });

console.log(count, moons.runtimeMinutes); // 1 95
```

<!-- doc-test: run
require('node:assert/strict').deepEqual([count, moons.runtimeMinutes], [1, 95]);
-->

Patch the model itself, or get the new row back:

```js
await moons.$query().patch({ runtimeMinutes: 97 });
console.log(moons.runtimeMinutes); // 97

const updated = await Movie.query().patchAndFetchById(3, { runtimeMinutes: 98 });
console.log(updated.runtimeMinutes); // 98
```

<!-- doc-test: run
require('node:assert/strict').deepEqual([moons.runtimeMinutes, updated.runtimeMinutes], [97, 98]);
-->

## Related rows disappear after upsertGraph()

The graph that you give to `upsertGraph()` is the whole new state. Related rows that aren't in it are deleted, which is what it's for. See [Changing only some rows](/recipes/syncing-a-relation.md#changing-only-some-rows) for how to keep them.
