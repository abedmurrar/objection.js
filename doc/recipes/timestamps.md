# Timestamps and default values

Values that a row gets without you passing them: `createdAt`, `updatedAt`, a status that starts as `draft`. The examples use the [example schema](/guide/example-schema.md).

| The value | Set it in |
| --- | --- |
| is always the same | [the jsonSchema](#a-fixed-default) |
| is computed, like a date or a slug | [a hook](#timestamps) |
| must also be set for rows that other programs write | [the database](#defaults-in-the-database) |

## Timestamps

[\$beforeInsert](/api/model/instance-methods.html#beforeinsert) and [\$beforeUpdate](/api/model/instance-methods.html#beforeupdate) set values on the model just before it's written. Put them in a base class, and every model that extends it has timestamps:

```js
class TimestampedModel extends Model {
  async $beforeInsert(queryContext) {
    await super.$beforeInsert(queryContext);
    this.createdAt = this.updatedAt = new Date();
  }

  async $beforeUpdate(opt, queryContext) {
    await super.$beforeUpdate(opt, queryContext);
    this.updatedAt = new Date();
  }
}

class Review extends TimestampedModel {
  static tableName = 'reviews';
}

// insert into `reviews` (`body`, `createdAt`, `movieId`, `score`, `updatedAt`)
// values ('Gripping.', '2026-12-21 12:00:00.000', 1, 9, '2026-12-21 12:00:00.000')
const review = await Review.query().insert({ movieId: 1, score: 9, body: 'Gripping.' });

// update `reviews` set `score` = 8, `updatedAt` = '2026-12-22 09:30:00.000' where `id` = 1
await review.$query().patch({ score: 8 });
```

- `$beforeUpdate()` runs for `patch()` and `update()`, also when they change many rows.
- Use a `Date`, which every database takes. MySQL rejects an ISO string like `new Date().toISOString()` for a `timestamp` column, with `Incorrect datetime value`.
- An [upsert](/recipes/upserts-and-bulk-writes.md#insert-or-update) only runs `$beforeInsert()`. List the columns in `merge()` and leave `createdAt` out, or an existing row gets a new one.

## A fixed default

Use `default` in the [jsonSchema](/api/model/static-properties.html#static-jsonschema):

```js
class MovieProducer extends Model {
  static tableName = 'movie_producers';
  static idColumn = ['movieId', 'personId'];

  static jsonSchema = {
    type: 'object',
    properties: {
      movieId: { type: 'integer' },
      personId: { type: 'integer' },
      credit: {
        type: 'string',
        enum: ['producer', 'executive producer'],
        default: 'producer',
      },
    },
  };
}

const producer = await MovieProducer.query().insert({ movieId: 2, personId: 1 });
console.log(producer.credit); // producer
```

The default is only used when a model is created. A `patch()` without the property leaves the stored value alone.

## A computed default

A `default` in the schema is the same for every row. For one that depends on the time or on other properties, use `$beforeInsert()`, and `??=` to keep a value that was passed:

```js
class DatedMovie extends Model {
  static tableName = 'movies';

  $beforeInsert() {
    this.releaseYear ??= new Date().getFullYear();
  }
}

const upcoming = await DatedMovie.query().insert({ title: 'Silver Coast' });
const old = await DatedMovie.query().insert({ title: 'Harbor Lights', releaseYear: 1998 });

console.log(upcoming.releaseYear === new Date().getFullYear(), old.releaseYear); // true 1998
```

`$beforeInsert()` runs after the validation, so the schema doesn't check what it sets, and a property that it fills in can't be `required`.

## Defaults in the database

A default in the migration also covers raw SQL and other programs:

```js
await knex.schema.alterTable('movies', (table) => {
  table.string('status').notNullable().defaultTo('draft');
});
```

The insert doesn't return it, since objection only reads the id back. Use [insertAndFetch()](/api/query-builder/mutate-methods.html#insertandfetch) when you need it:

```js
const inserted = await Movie.query().insert({ title: 'Quiet Harbor' });
console.log(inserted.status); // undefined

const fetched = await Movie.query().insertAndFetch({ title: 'Quiet Harbor' });
console.log(fetched.status); // draft
```

A default is for a column that the insert leaves out. Passing `null` writes `null`, or fails when the column doesn't allow it.

## Dates on SQLite

SQLite has no date type. Both of knex's SQLite clients store a `Date` as its milliseconds, an integer like `1767323045000`, while a `CURRENT_TIMESTAMP` default, like `defaultTo(knex.fn.now())` in a migration, stores text in UTC, like `'2026-12-26 11:47:26'`. SQLite sorts every number before every text, so a column with both compares the wrong way, without an error:

<!-- doc-test: only sqlite -->

```js
// The reviews of the example schema got createdAt from the default: text.
await Review.query().insert({ movieId: 1, score: 7, body: 'Fine.' }); // createdAt is a number
const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);

// where `createdAt` > 1767409645000: every row whose createdAt is text
const fromTheFuture = await Review.query().where('createdAt', '>', tomorrow);
```

<!-- doc-test: run
const assert = require('node:assert/strict');
if (knex.client.config.client === 'sqlite3') {
  assert.ok(fromTheFuture.length > 0);
  assert.ok(fromTheFuture.every((it) => typeof it.createdAt === 'string'));
}
-->

Pick one form for each date column, and give its default the same form. MySQL, MariaDB and PostgreSQL have date types, and the drivers turn a `Date` into one, so none of this applies there.

### Milliseconds

This is what a `Date` becomes. Compare with a `Date`, and read the numbers back with `new Date(value)`. The default is `unixepoch('subsec')` times 1000, on SQLite 3.42 or newer:

<!-- doc-test: only sqlite -->

```js
await knex.schema.createTable('screenings', (table) => {
  table.increments('id').primary();
  table.bigInteger('startsAt').defaultTo(knex.raw("(cast(unixepoch('subsec') * 1000 as integer))"));
});

class Screening extends Model {
  static tableName = 'screenings';
}

await Screening.query().insert({ startsAt: new Date('2027-03-01T20:00:00Z') });
await Screening.query().insert({}); // now, in milliseconds
const upcoming = await Screening.query().where('startsAt', '>', new Date('2027-01-01T00:00:00Z'));
```

<!-- doc-test: run
if (knex.client.config.client === 'sqlite3') {
  assert.deepEqual(upcoming.map((it) => it.startsAt), [Date.parse('2027-03-01T20:00:00Z')]);
}
-->

### ISO text

Text like `'2026-12-26T11:47:26.123Z'` sorts in time order and is easy to read in the database. Write `toISOString()` in the model and in the queries, as a `where()` value doesn't go through the model. The default is `strftime()` in the same form. Don't mix it with `CURRENT_TIMESTAMP`'s `'2026-12-26 11:47:26'`, whose space sorts before the `T`:

<!-- doc-test: only sqlite -->

```js
await knex.schema.createTable('premieres', (table) => {
  table.increments('id').primary();
  table.string('heldAt').defaultTo(knex.raw("(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"));
});

class Premiere extends Model {
  static tableName = 'premieres';

  $formatDatabaseJson(json) {
    json = super.$formatDatabaseJson(json);

    if (json.heldAt instanceof Date) {
      json.heldAt = json.heldAt.toISOString();
    }

    return json;
  }

  $parseDatabaseJson(json) {
    json = super.$parseDatabaseJson(json);

    if (typeof json.heldAt === 'string') {
      json.heldAt = new Date(json.heldAt);
    }

    return json;
  }
}

await Premiere.query().insert({ heldAt: new Date('2027-05-14T18:00:00Z') });
const after = await Premiere.query().where('heldAt', '>', new Date('2027-01-01T00:00:00Z').toISOString());
console.log(after[0].heldAt); // a Date: 2027-05-14T18:00:00.000Z
```

<!-- doc-test: run
if (knex.client.config.client === 'sqlite3') {
  assert.equal(after.length, 1);
  assert.ok(after[0].heldAt instanceof Date);
  assert.equal(after[0].heldAt.toISOString(), '2027-05-14T18:00:00.000Z');
}
-->

[fn.now()](/api/objection/#fn) gives `CURRENT_TIMESTAMP`'s text on SQLite, so it belongs with neither form.

## Related recipes

- [Custom validation](/recipes/custom-validation.md)
- [Upserts and bulk writes](/recipes/upserts-and-bulk-writes.md)
