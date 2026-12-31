# Upserts and bulk writes

Insert a row or update the one that's there, upsert many rows with one statement, count something without reading it first, import thousands of rows, change many rows with one query, on PostgreSQL bulk load rows with `COPY`, and on PostgreSQL and SQLite, upsert on a unique index with a condition or `MERGE` a list. The examples use the [example schema](/guide/example-schema.md), and one more table that counts the views of each movie per day:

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

`merge()` without arguments also updates an id that your app makes, like a UUID in `$beforeInsert()`: the existing row would get the new id, and the rows that relate to it would lose it. List the columns there, without the id. An id that the database gives isn't written to an existing row.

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

A `where()` after `merge()` only updates some of the rows that exist, like the ones that aren't locked. It works on every database, see [merge()](/api/query-builder/mutate-methods.md#merge).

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

## Bulk loads with COPY on PostgreSQL

`COPY ... FROM STDIN` streams the rows to PostgreSQL as CSV, without a statement for each batch. On a local PostgreSQL 18, 100,000 rows took 145 ms, where `insert()` in batches of 1,000 took 568 ms, and 1,000 rows took 6.5 ms instead of 11.4 ms. node-postgres has no `COPY` of its own, and [pg-copy-streams](https://github.com/brianc/node-pg-copy-streams), of the node-postgres project, adds it:

```sh
npm install pg-copy-streams
```

The helper writes each row as a line of CSV fields in the order of `columns`, and sends them in chunks of 1,000 lines. In a transaction, `trx.client.acquireConnection()` gives the connection of the transaction, so the `COPY` is part of it:

<!-- doc-test: only postgres -->

```js
const { from: copyFrom } = require('pg-copy-streams');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

// A CSV field: quoted, with its quotes doubled. An empty field without quotes
// is NULL.
function csvField(value) {
  if (value === null || value === undefined) {
    return '';
  } else if (value instanceof Date) {
    value = value.toISOString();
  } else if (typeof value === 'object') {
    value = JSON.stringify(value);
  }

  return `"${String(value).replaceAll('"', '""')}"`;
}

function* csvChunks(rows, columns) {
  let chunk = '';
  let lines = 0;

  for (const row of rows) {
    chunk += columns.map((column) => csvField(row[column])).join(',') + '\n';

    if (++lines === 1000) {
      yield chunk;
      chunk = '';
      lines = 0;
    }
  }

  if (chunk) {
    yield chunk;
  }
}

// Copies `rows`, objects of database columns, into `table`. Resolves to the
// number of rows copied.
async function copyRows(trx, table, columns, rows) {
  const sql = trx
    .raw(`copy ?? (${columns.map(() => '??').join(', ')}) from stdin with (format csv)`, [
      table,
      ...columns,
    ])
    .toQuery();

  const connection = await trx.client.acquireConnection();

  try {
    const copy = connection.query(copyFrom(sql));
    await pipeline(Readable.from(csvChunks(rows, columns)), copy);
    return copy.rowCount;
  } finally {
    await trx.client.releaseConnection(connection);
  }
}
```

The table and the columns are identifiers that knex quotes. The values never become SQL: they are data of the `COPY`.

`fromJson()` validates each row against the model's `jsonSchema`, and `$toDatabaseJson()` gives the columns and values the model writes, with its column name mappers and its JSON attributes as strings:

<!-- doc-test: only postgres -->

```js
const october = [];

for (let movieId = 1; movieId <= 100; ++movieId) {
  for (let day = 1; day <= 25; ++day) {
    october.push({ movieId, day: `2026-10-${String(day).padStart(2, '0')}`, views: day });
  }
}

await MovieViews.transaction(async (trx) => {
  const rows = october.map((json) => MovieViews.fromJson(json).$toDatabaseJson(trx));
  console.log(await copyRows(trx, 'movie_views', ['movieId', 'day', 'views'], rows)); // 2500
});
```

<!-- doc-test: run
if (knex.client.dialect === 'postgresql') {
  const assert = require('node:assert/strict');
  assert.equal(await MovieViews.query().where('day', 'like', '2026-10-%').resultSize(), 2500);
  const [row] = await MovieViews.query().where({ movieId: 7, day: '2026-10-03' });
  assert.equal(row.views, 3);
}
-->

<!-- doc-test: run
if (knex.client.dialect === 'postgresql') {
  // Values that CSV must quote, NULL, JSON and dates come back as written.
  const assert = require('node:assert/strict');
  const values = ['a "quoted" word', 'a, b', 'two\nlines', '', 'back\\slash', '\\N', 'NULL', 'é😀'];
  await knex.transaction(async (trx) => {
    await trx.raw('create temporary table ?? (i int, t text, j jsonb, d timestamptz) on commit drop', ['copy_check']);
    const at = new Date('2026-10-01T12:34:56.789Z');
    const rows = values.map((t, i) => ({ i, t, j: { t, n: i }, d: at }));
    rows.push({ i: 99, t: null, j: null, d: null });
    assert.equal(await copyRows(trx, 'copy_check', ['i', 't', 'j', 'd'], rows), values.length + 1);
    const back = await trx('copy_check').orderBy('i');
    assert.deepEqual(back.map((row) => row.t), [...values, null]);
    assert.deepEqual(back.slice(0, -1).map((row) => row.j), values.map((t, n) => ({ t, n })));
    assert.equal(back[0].d.getTime(), at.getTime());
    assert.equal(back.at(-1).j, null);
  });
}
-->

`COPY` has no `ON CONFLICT`. To upsert, copy into a temporary table that is dropped at the commit, then insert from it:

<!-- doc-test: only postgres -->

```js
await MovieViews.transaction(async (trx) => {
  await trx.raw('create temporary table ?? (like ?? including defaults) on commit drop', [
    'movie_views_import',
    'movie_views',
  ]);

  // October again, with ten times the views.
  const rows = october.map((row) => ({ ...row, views: row.views * 10 }));
  await copyRows(trx, 'movie_views_import', ['movieId', 'day', 'views'], rows);

  await trx.raw(
    'insert into ?? select * from ?? on conflict (??, ??) do update set ?? = excluded.??',
    ['movie_views', 'movie_views_import', 'movieId', 'day', 'views', 'views'],
  );
});
```

<!-- doc-test: run
if (knex.client.dialect === 'postgresql') {
  const assert = require('node:assert/strict');
  const [row] = await MovieViews.query().where({ movieId: 7, day: '2026-10-03' });
  assert.equal(row.views, 30);
  assert.equal(await MovieViews.query().where('day', 'like', '2026-10-%').resultSize(), 2500);
}
-->

What `COPY` leaves out, next to `insert()`:

- The `$beforeInsert()` and `$afterInsert()` hooks and the static hooks don't run, and nothing is validated unless you call `fromJson()`.
- It returns no rows, so the models get no ids: read them back by another key if you need them.
- One bad row fails the whole `COPY`, and the transaction with it. PostgreSQL names the line of the CSV.
- Triggers, defaults and constraints of the table apply as for an insert.
- A Buffer for a `bytea` column must be written as `\x` and its hex digits, and an array as a PostgreSQL array literal, like `{1,2,3}`: the helper writes other objects as JSON.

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

## Conflicts on part of a table

A unique index can cover only some rows, like the handles of the people that aren't deleted. PostgreSQL and SQLite then look for an index with the same condition, and `onConflict('handle')` alone fails: "there is no unique or exclusion constraint matching the ON CONFLICT specification" on PostgreSQL, "ON CONFLICT clause does not match any PRIMARY KEY or UNIQUE constraint" on SQLite. Give `onConflict()` a `raw()` with the column and the condition:

<!-- doc-test: only postgres sqlite -->

```js
await knex.schema.alterTable('people', (table) => {
  table.string('handle');
  table.timestamp('deletedAt').nullable();
});

await knex.raw('create unique index ?? on ?? (??) where ?? is null', [
  'people_live_handle',
  'people',
  'handle',
  'deletedAt',
]);
```

<!-- doc-test: only postgres sqlite -->

```js
// A deleted account had the handle before.
await Person.query().findById(6).patch({ handle: 'sam', deletedAt: new Date() });
await Person.query().findById(2).patch({ handle: 'sam' });

await Person.query()
  .insert({ name: 'Sam R. Reed', handle: 'sam' })
  .onConflict(raw('(??) where ?? is null', ['handle', 'deletedAt']))
  .merge(['name']);
```

<!-- doc-test: run
if (['postgresql', 'sqlite3'].includes(knex.client.dialect)) {
  const assert = require('node:assert/strict');
  assert.equal((await Person.query().findById(2)).name, 'Sam R. Reed');
  assert.equal((await Person.query().findById(6)).name, 'Theo Grant');
  assert.equal(await Person.query().where('handle', 'sam').resultSize(), 2);
}
-->

Only Sam's row is updated: the deleted account isn't in the index. MySQL and MariaDB have no indexes with a condition.

On PostgreSQL, a constraint can also be named, with `on constraint`. knex names the constraint of `table.integer('movieId').unique()` on `posters` `posters_movieid_unique`:

<!-- doc-test: only postgres -->

```js
await Poster.query()
  .insert({ movieId: 1, url: 'https://example.com/long-night-2.jpg' })
  .onConflict(raw('on constraint ??', ['posters_movieid_unique']))
  .merge(['url']);
// insert into "posters" ... on conflict on constraint "posters_movieid_unique" do update set "url" = excluded."url"
```

<!-- doc-test: run
if (knex.client.dialect === 'postgresql') {
  const assert = require('node:assert/strict');
  assert.equal((await Poster.query().findOne({ movieId: 1 })).url, 'https://example.com/long-night-2.jpg');
}
-->

## MERGE on PostgreSQL

`MERGE` compares the rows of a source with the table, and decides for each one: update it, insert it, or delete it, each with its own condition. Postgres has it since 15, and `returning` with `merge_action()` since 17. knex has no builder for it, so it's a raw query:

A feed of posters: the first one is the same as the stored one, the second one changed, and the third one is for a movie that has none yet:

<!-- doc-test: only postgres -->

```js
const newMovie = await Movie.query().insert({ title: 'Quiet Hours' });

const { rows } = await knex.raw(
  `merge into posters as p
  using (values (?::int, ?), (?::int, ?), (?::int, ?)) as v("movieId", url)
  on p."movieId" = v."movieId"
  when matched and p.url <> v.url then update set url = v.url
  when not matched then insert ("movieId", url) values (v."movieId", v.url)
  returning merge_action() as action, p.*`,
  [
    2, 'https://example.com/northern-lights-2.jpg',
    3, 'https://example.com/paper-moons-3.jpg',
    newMovie.id, 'https://example.com/quiet-hours.jpg',
  ],
);

console.log(rows.map((it) => it.action)); // ['UPDATE', 'INSERT']
```

<!-- doc-test: run
if (knex.client.dialect === 'postgresql') {
  const assert = require('node:assert/strict');
  assert.deepEqual(rows.map((it) => [it.action, it.movieId]), [['UPDATE', 3], ['INSERT', newMovie.id]]);
}
-->

The unchanged poster isn't written, and isn't returned. A `when not matched by source then delete` would also delete the posters that aren't in the feed.

For insert-or-update from requests that can run at the same time, keep `onConflict().merge()`. Two transactions that `MERGE` the same new key both get to the insert, and the second one fails with a unique violation (`UniqueViolationError`, code `23505`). With `on conflict do update`, the second one waits for the first and updates its row.

## What the returned model has

An upsert returns the values you passed to `insert()`, not the stored row, which can differ after `ignore()`, or a `merge()` of some columns. Read the row again when you need it, by its unique columns. On Postgres and SQLite, `returning('*')` gives the stored row in the same query.

On MySQL and MariaDB, any unique index of the table can be the one that conflicts, whatever `onConflict()` names. See [upserts](/fork/knex.md#upserts) for the SQL of each database and the ids of MySQL upserts.

## Related recipes

- [Syncing a relation with upsertGraph()](/recipes/syncing-a-relation.md): make a movie's cast match a list
- [Locking and concurrent updates](/recipes/locking-and-concurrent-updates.md): when the new value depends on more than the row
