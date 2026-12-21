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

## Related recipes

- [Custom validation](/recipes/custom-validation.md)
- [Upserts and bulk writes](/recipes/upserts-and-bulk-writes.md)
