# Upserts and bulk writes

Insert a row or update the one that's there, upsert many rows with one statement, count something without reading it first, import thousands of rows, and change many rows with one query. The examples use the [example schema](/guide/example-schema.md), and one more table that counts the views of each movie per day:

```js
await knex.schema.createTable('movie_views', (table) => {
  table.integer('movieId').unsigned().notNullable();
  table.string('day', 10).notNullable();
  table.integer('views').notNullable();
  table.primary(['movieId', 'day']);
});

class MovieViews extends Model {
  static tableName = 'movie_views';
  static idColumn = ['movieId', 'day'];
}
```

## Insert or update

A movie has one poster: `posters.movieId` is unique. [onConflict()](/api/query-builder/mutate-methods.html#onconflict) names the unique columns, and `merge()` updates the row that already has them:

```js
await Poster.query()
  .insert({ movieId: 1, url: 'https://example.com/long-night-2.jpg' })
  .onConflict('movieId')
  .merge();
```

The columns need a unique index or a primary key. Don't look for the row first and then choose between `insert()` and `patch()`: two requests at the same time can both find nothing, and the second insert fails.

`merge()` without arguments updates every column of the insert. List the columns to keep the others as they are, which matters for one like `createdAt`:

```js
await Movie.query()
  .insert({ id: 1, title: 'The Long Night (extended cut)', runtimeMinutes: 141 })
  .onConflict('id')
  .merge(['runtimeMinutes']);

const movie = await Movie.query().findById(1);
console.log(movie.title, movie.runtimeMinutes); // The Long Night 141
```

An upsert is an insert for objection: `$beforeInsert()` runs, also when the row ends up updated, and `$beforeUpdate()` doesn't.

## Insert unless it's there

`ignore()` leaves an existing row alone, so running the same import twice does no harm:

```js
await Poster.query()
  .insert([
    { movieId: 1, url: 'https://example.com/another.jpg' },
    { movieId: 3, url: 'https://example.com/paper-moons.jpg' },
  ])
  .onConflict('movieId')
  .ignore();
```

On MySQL and MariaDB, this is `insert ignore`, which also turns other errors into warnings, like a value that doesn't fit its column. Validate the rows first, or use `merge()` with a column that doesn't change.

## Counters

To add to the stored value, give `merge()` an expression. [fn.excluded()](/fork/expressions.html#fn-excluded) is the value that the insert tried to write:

```js
async function countView(movieId, day) {
  await MovieViews.query()
    .insert({ movieId, day, views: 1 })
    .onConflict(['movieId', 'day'])
    .merge({ views: MovieViews.ref('views').plus(fn.excluded('views')) });
}

await countView(1, '2026-12-21');
await countView(1, '2026-12-21');

const { views } = await MovieViews.query().findById([1, '2026-12-21']);
console.log(views); // 2
```

The database adds, so no view is lost when many requests count at the same time. When the row always exists, [increment()](/api/query-builder/mutate-methods.html#increment) is enough: `MovieViews.query().findById(id).increment('views', 1)`.

## Many rows in one statement

Give `insert()` an array, and each row is inserted, or merged into the row that has its unique columns, all in one statement:

```js
const posters = await Poster.query()
  .insert([
    { movieId: 1, url: 'https://example.com/long-night-3.jpg' },
    { movieId: 2, url: 'https://example.com/northern-lights-2.jpg' },
    { movieId: 3, url: 'https://example.com/paper-moons-2.jpg' },
  ])
  .onConflict('movieId')
  .merge(['url']);

console.log(posters.length); // 3
```

knex writes the statement for each database:

```sql
-- MySQL 8.0.19 and later
insert into `posters` (`movieId`, `url`) values (?, ?), (?, ?), (?, ?)
as `excluded` on duplicate key update `url` = `excluded`.`url`

-- MariaDB, and MySQL before 8.0.19
insert into `posters` (`movieId`, `url`) values (?, ?), (?, ?), (?, ?)
on duplicate key update `url` = values(`url`)

-- postgres
insert into "posters" ("movieId", "url") values (?, ?), (?, ?), (?, ?)
on conflict ("movieId") do update set "url" = excluded."url" returning "id"

-- SQLite
insert into `posters` (`movieId`, `url`) select ? as `movieId`, ? as `url` union all ...
on conflict (`movieId`) do update set `url` = excluded.`url` returning `id`
```

MySQL deprecated `values()` in `on duplicate key update` in 8.0.20, and warns about it on every statement. So on 8.0.19 and later, `merge()` and `merge([columns])` name the inserted row with a row alias instead. An object of updates keeps `values()`, see [Upserts](/fork/knex.md#upserts). MariaDB has no row alias, and no such warning.

What the models of the rows go through:

- Each row is validated as an insert, also when it ends up updating a row. It needs every required property, like the `title` of a movie, even with `merge(['runtimeMinutes'])`.
- `$beforeInsert()` and `$afterInsert()` run for every row. `$beforeUpdate()` and `$afterUpdate()` don't run, for any row.
- The list of `merge()` applies to every row: a row can't merge other columns than the others. Send the rows that update other columns in an upsert of their own.

The models that it returns have the values you passed, not the stored rows, and whether a model has its id depends on the database:

| Database | The ids in the returned models |
| --- | --- |
| postgres, SQLite | every row's, inserted or updated |
| MariaDB 10.5 and later, with knex's `mariadb` client | every row's |
| MySQL, and MariaDB with the `mysql2` client | none, unless you passed them |

MySQL reports one insert id per statement, which can't tell which rows it inserted. When you need the ids, pass them in the rows, or read the rows again by their unique columns:

```js
const stored = await Poster.query().whereIn('movieId', [1, 2, 3]).orderBy('movieId');

console.log(stored.map((it) => it.url).join(', '));
// https://example.com/long-night-3.jpg, https://example.com/northern-lights-2.jpg, https://example.com/paper-moons-2.jpg
```

On postgres and SQLite, `returning('*')` gives the stored rows instead, in the same statement.

To merge a value computed from each row and the stored row, give `merge()` an object with [fn.excluded()](/fork/expressions.html#fn-excluded), like in [Counters](#counters): `merge({ views: MovieViews.ref('views').plus(fn.excluded('views')) })` adds each row's own count. A plain value in that object, like `merge({ views: 0 })`, is the same for every row.

For a list too long for one statement, see the next section.

## Importing many rows

Split a large import into batches, as databases limit [the size of a statement](/recipes/large-graph-inserts.md#how-big-a-batch-can-be), and run them in a transaction:

```js
const rows = [];

for (let movieId = 1; movieId <= 100; ++movieId) {
  for (let day = 1; day <= 25; ++day) {
    rows.push({ movieId, day: `2026-11-${String(day).padStart(2, '0')}`, views: day });
  }
}

await MovieViews.transaction(async (trx) => {
  for (let i = 0; i < rows.length; i += 500) {
    await MovieViews.query(trx)
      .insert(rows.slice(i, i + 500))
      .onConflict(['movieId', 'day'])
      .merge(['views']);
  }
});

console.log(await MovieViews.query().where('day', 'like', '2026-11-%').resultSize()); // 2500
```

500 rows work on every database. The transaction leaves nothing half imported when a batch fails.

Remove duplicates from a batch before you send it. Postgres rejects a statement that would update the same row twice, with `ON CONFLICT DO UPDATE command cannot affect row a second time`.

For rows with related rows, see [inserting large graphs](/recipes/large-graph-inserts.md).

## Changing many rows

One `patch()` changes every row that the query finds, and returns how many:

```js
const count = await Movie.query()
  .where('studioId', 2)
  .patch({ runtimeMinutes: Movie.ref('runtimeMinutes').plus(5) });

console.log(count); // 2
```

When each row gets a different value, an upsert by id writes them all with one statement. The rows need every column that can't be null, here `title`, since the database checks the insert first:

```js
const movies = await Movie.query().select('id', 'title', 'releaseYear').whereIn('id', [1, 2]);

await Movie.query()
  .insert(movies.map((it) => ({ id: it.id, title: it.title, releaseYear: it.releaseYear + 1 })))
  .onConflict('id')
  .merge(['releaseYear']);
```

## What the returned model has

An upsert returns the values you passed to `insert()`, not the stored row, which can differ after `ignore()`, or a `merge()` of some columns. Read the row again when you need it, by its unique columns. On Postgres and SQLite, `returning('*')` gives the stored row in the same query.

On MySQL and MariaDB, any unique index of the table can be the one that conflicts, whatever `onConflict()` names. See [upserts](/fork/knex.md#upserts) for the SQL of each database and the ids of MySQL upserts.

## Related recipes

- [Syncing a relation with upsertGraph()](/recipes/syncing-a-relation.md): make a movie's cast match a list
- [Locking and concurrent updates](/recipes/locking-and-concurrent-updates.md): when the new value depends on more than the row
