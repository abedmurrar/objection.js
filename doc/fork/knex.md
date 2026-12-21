# knex methods

objection defines every knex method it supports, so that it can turn the results into models and run hooks. A knex method objection doesn't define throws `TypeError: ... is not a function`. The fork adds the knex methods objection 3.1.5 didn't have, and a test checks objection's query builder against knex's, so new knex methods are noticed.

The fork requires knex 3.3 or newer. See [Breaking changes](./breaking-changes.md#knex-3-3-or-newer-is-required).

## New methods

| Method                                                                                                                                                                                  | What it does                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `andHaving()`, `andHavingIn()`, `andHavingNotIn()`, `andHavingNull()`, `andHavingNotNull()`, `andHavingExists()`, `andHavingNotExists()`, `andHavingBetween()`, `andHavingNotBetween()` | The same as `having()`, `havingIn()` and the others, written with `and`. `andHaving()` was typed but threw. |
| `comment(text)`                                                                                                                                                                         | Adds an SQL comment before the query: `/* text */ select ...`                                               |
| `hintComment(hints)`                                                                                                                                                                    | Adds optimizer hints: `select /*+ NO_ICP(movies) */ ...` (MySQL, Oracle)                                    |
| `using(tables)`                                                                                                                                                                         | postgres `delete ... using`                                                                                 |
| `finally(callback)`                                                                                                                                                                     | Executes the query, like `then()` and `catch()`                                                             |
| `or` in join callbacks                                                                                                                                                                  | `join.on(a, b).or.on(c, d)` is the same as `join.on(a, b).orOn(c, d)`                                       |

```js
// The comment shows up in the database's query logs, which helps to find
// where a slow query comes from.
await Movie.query()
  .comment('yearly report')
  .select('releaseYear')
  .groupBy('releaseYear')
  .having('releaseYear', '>', 2000)
  .andHavingNotNull('releaseYear');
// /* yearly report */ select "releaseYear" from "movies" group by "releaseYear" having "releaseYear" > 2000 and "releaseYear" is not null

// Delete the reviews of the movies released before 2020 (postgres only).
await Review.query()
  .delete()
  .using('movies')
  .where('movies.id', ref('reviews.movieId'))
  .where('movies.releaseYear', '<', 2020);
// delete from "reviews" using "movies" where "movies"."id" = "reviews"."movieId" and "movies"."releaseYear" < 2020

// Each person, with the people they mentor or are mentored by.
await Person.query().join('people as other', (join) =>
  join.on('other.mentorId', 'people.id').or.on('other.id', 'people.mentorId'),
);
// select "people".* from "people" inner join "people" as "other" on "other"."mentorId" = "people"."id" or "other"."id" = "people"."mentorId"

// MySQL: tell the optimizer not to use index condition pushdown.
await Movie.query().hintComment('NO_ICP(movies)').where('releaseYear', '>', 2000);
// select /*+ NO_ICP(movies) */ `movies`.* from `movies` where `releaseYear` > 2000
```

On other databases than postgres, `using()` throws `'using' function is only available in PostgreSQL dialect with Delete statements.`

`finally()` runs the query, like `then()`, and calls the callback whether it succeeded or failed:

```js
const timer = startTimer();

const movies = await Movie.query()
  .where('releaseYear', '>', 2000)
  .finally(() => timer.stop());
```

`updateFrom()`, `clearGroup()`, `clearHaving()` and `options()` worked but weren't typed. `clearGroup()` and `clearHaving()` now remove the operations from the query, like `clearSelect()` and `clearWhere()`, so `has()` sees them as cleared.

```js
// postgres: move the movies of the studios in the USA to North Pictures,
// joining studios in the update.
await Movie.query()
  .patch({ studioId: 1 })
  .updateFrom('studios')
  .where('studios.id', ref('movies.studioId'))
  .where('studios.country', 'USA');
// update "movies" set "studioId" = 1 from "studios"
// where "studios"."id" = "movies"."studioId" and "studios"."country" = 'USA'

// The same query without the grouping: counts the movies instead of listing
// the directors with more than one movie.
const perDirector = Movie.query()
  .select('directorId')
  .count('* as n')
  .groupBy('directorId')
  .having('n', '>', 1);

await perDirector.clone().clearSelect().clearGroup().clearHaving().count('* as total');
// select count(*) as "total" from "movies"
```

`orHavingIn()`, `orHavingBetween()` and `orHavingNotBetween()` used to add their conditions with `and`:

```js
await Movie.query()
  .select('directorId')
  .count('* as movies')
  .groupBy('directorId')
  .having(fn.count().gte(2))
  .andHavingBetween(fn.sum(Movie.ref('runtimeMinutes')), [100, 300])
  .orHavingIn('directorId', [1, 6]);
```

```sql
select "directorId", count(*) as "movies" from "movies" group by "directorId"
having (COUNT(*) >= 2) and SUM("movies"."runtimeMinutes") between 100 and 300 or "directorId" in (1, 6)
```

## Left out on purpose

| knex method                            | Use instead                                                                                                             |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `upsert()`                             | `insert(...).onConflict(columns).merge()`. See below.                                                                   |
| `pluck(column)`                        | `select(column)` and `map()`. It was removed in objection 3.                                                            |
| `clearCounters()`                      | Nothing: `increment()` and `decrement()` are patches in objection.                                                      |
| `stream()`, `pipe()`                   | `toKnexQuery().stream()`. Streams return rows, not models.                                                              |
| `toSQL()`, `toQuery()`                 | `toKnexQuery().toSQL()`, or `toKnexQuery().toQuery()`                                                                   |
| `queryContext()`                       | `context()`                                                                                                             |
| `rank()`, `denseRank()`, `rowNumber()` | `fn.rank()`, `fn.denseRank()` and `fn.rowNumber()` with `over()`. See [Expressions](./expressions.md#window-functions). |

### Upserts

knex's `upsert()` compiles to `REPLACE INTO` on MySQL, which deletes the existing row and inserts a new one, so delete triggers and `ON DELETE CASCADE` run. It throws on postgres and SQLite. Use `onConflict().merge()`, which runs objection's insert hooks and validation, returns models, and works on postgres, MySQL and SQLite:

```js
// Insert the poster of The Long Night, or update the existing row of the
// same movie.
await Poster.query()
  .insert({ movieId: 1, url: 'https://example.com/long-night-2.jpg' })
  .onConflict('movieId')
  .merge();
```

```sql
-- postgres
insert into "posters" ("movieId", "url") values (1, 'https://example.com/long-night-2.jpg')
on conflict ("movieId") do update set "movieId" = excluded."movieId", "url" = excluded."url"
returning "id", "movieId"

-- MySQL
insert into `posters` (`movieId`, `url`) values (1, 'https://example.com/long-night-2.jpg')
on duplicate key update `movieId` = values(`movieId`), `url` = values(`url`),
`id` = LAST_INSERT_ID(`id`)

-- SQLite
insert into `posters` (`movieId`, `url`) values (1, 'https://example.com/long-night-2.jpg')
on conflict (`movieId`) do update set `movieId` = excluded.`movieId`, `url` = excluded.`url`
returning `id`, `movieId`
```

The column in `onConflict()` needs a unique index or a primary key. Without arguments, `merge()` updates every inserted column. To only update some of them, list them, or pass an object of values:

```js
// Only the runtime is updated. An existing movie keeps its title.
await Movie.query()
  .insert({ id: 1, title: 'The Long Night (extended cut)', runtimeMinutes: 141 })
  .onConflict('id')
  .merge(['runtimeMinutes']);
// ... on conflict ("id") do update set "runtimeMinutes" = excluded."runtimeMinutes" returning "id"

// Insert the row, or do nothing if the id exists.
await Movie.query()
  .insert({ id: 1, title: 'The Long Night', runtimeMinutes: 128 })
  .onConflict('id')
  .ignore();
```

The returned model has the values passed to `insert()` and the id, not the values of the stored row. After a merge they can differ. On postgres and SQLite, `returning('*')` returns the stored row:

```js
// The stored movie runs 128 minutes. The upsert adds the 13 minutes of the
// extended cut to it.
const movie = await Movie.query()
  .insert({ id: 1, title: 'The Long Night', runtimeMinutes: 13 })
  .onConflict('id')
  .merge({ runtimeMinutes: Movie.ref('runtimeMinutes').plus(fn.excluded('runtimeMinutes')) })
  .returning('*');

movie.runtimeMinutes; // 141. Without returning('*') it would be 13.
```

MySQL has no `returning()`. knex ignores it there with a warning, so fetch the row again with a query.

#### The id of a MySQL upsert

MySQL reports the id of the existing row after `on duplicate key update` only when the update changed the row, and `0` when it didn't. So objection adds `` `id` = LAST_INSERT_ID(`id`) `` to the update. It doesn't change the row, and it makes MySQL report the row's id in both cases. The returned model then has the id of the inserted or the existing row, like on postgres and SQLite.

It's added when:

- one model is inserted, and it has no id;
- the id is one column, and that column is `AUTO_INCREMENT`.

To find out whether the id column is `AUTO_INCREMENT`, objection reads it once per table with `show columns`, in the schema of `withSchema()` if the query has one. `LAST_INSERT_ID()` turns its argument into a number, so it would overwrite other ids, like a `uuid()` default.

A multi-row upsert, or an upsert of a table without an `AUTO_INCREMENT` id, returns models without the id when the row existed. So does `ignore()`, whose `insert ignore` has no update. Find these rows by the columns of the unique key. `toKnexQuery()` shows the SQL without `LAST_INSERT_ID()`, because the column is only read when the query runs.

## Deletes with a limit

`delete().limit(n)` only works on MySQL. knex rejects a limit on deletes on the other databases, and so does `page()` or `range()` on a delete query.

```js
// MySQL: delete the bad reviews in batches of 1000.
let deleted;
do {
  deleted = await Review.query().delete().where('score', '<', 3).limit(1000);
} while (deleted > 0);
// delete from `reviews` where `score` < 3 limit 1000

// postgres and SQLite: throws
// Aborted query compilation: `limit` has no effect on a `delete` statement
```

knex leaves `orderBy()` out of deletes, also on MySQL, so the database picks which matching rows are deleted. A delete with both `orderBy()` and `limit()` throws on MySQL since 5.0, and warned in 4.x. Select the ids of the rows first, as for an offset below.

Deletes have no offset either. knex used to leave it out, so `delete().page(2, 10)` deleted the first 10 rows on MySQL, and `delete().offset(10)` deleted every matching row. An offset on a delete query now throws `offset() can't be used with a delete query`. `page(0, n)` and `offset(0)` add no offset and still work. To delete a page of rows, select their ids first:

```js
const ids = await Person.query().select('id').orderBy('id').page(2, 10);
await Person.query().delete().whereIn('id', ids.results.map((it) => it.id));
```
