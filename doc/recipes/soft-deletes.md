# Soft deletes

::: tip As a plugin
[@abedmurrar/objection-soft-delete](/guide/plugins.md#objection-soft-delete) is this recipe as a tested plugin, with `withDeleted()`, `onlyDeleted()`, `restore()` and `hardDelete()`, typed for TypeScript. This page shows how it works, for when you'd rather keep the code in your project.
:::

A soft delete hides a row instead of removing it, so it can be restored. This page makes `delete()` do that for the models you choose, and hides the deleted rows from every query and relation. The examples use the reviews of the [example schema](/guide/example-schema.md), with one more column:

```js
await knex.schema.alterTable('reviews', (table) => {
  table.timestamp('deletedAt').nullable();
});
```

## A mixin for the models

Two parts: a [query builder](/recipes/custom-query-builder.md) that leaves the deleted rows out of finds, and a [beforeDelete](/guide/hooks.md#static-query-hooks) hook that writes the date instead of deleting:

```js
const { Model, QueryBuilder } = require('objection');

class SoftDeleteQueryBuilder extends QueryBuilder {
  constructor(...args) {
    super(...args);
    this.includeDeleted = false;

    // The where clauses of a build hook are grouped apart from the query's,
    // so `where(a).orWhere(b)` can't find the deleted rows.
    this.onBuild((builder) => {
      if (builder.isFind() && !builder.includeDeleted) {
        // The table or its alias, which joins and subqueries change.
        const table = builder.tableRefFor(builder.modelClass());
        builder.whereNull(`${table}.deletedAt`);
      }
    });
  }

  withDeleted() {
    this.includeDeleted = true;
    return this;
  }
}

const SoftDelete = (ModelClass) =>
  class extends ModelClass {
    static QueryBuilder = SoftDeleteQueryBuilder;

    static async beforeDelete(args) {
      await super.beforeDelete(args);

      if (args.context.hardDelete) {
        return;
      }

      const query = args.asFindQuery();
      const count = await query
        // Keep the date of a row that's already deleted.
        .whereNull(`${query.tableRefFor(this)}.deletedAt`)
        .patch({ deletedAt: new Date() });

      args.cancelQuery(count);
    }
  };
```

```js
class Review extends SoftDelete(Model) {
  static tableName = 'reviews';
}
```

<!-- doc-test: run
const mappings = Movie.relationMappings;
Movie.relationMappings = () => ({
  ...mappings(),
  reviews: { ...mappings().reviews, modelClass: Review },
});
-->

## Using it

```js
await Review.query().deleteById(1);
// update "reviews" set "deletedAt" = ... where "reviews"."id" = 1 and "reviews"."deletedAt" is null

console.log(await Review.query().findById(1)); // undefined
console.log((await Review.query().withDeleted().findById(1)).score); // 9
```

To restore a row, clear the date. To really delete one, pass the flag that the hook checks:

```js
await Review.query().findById(1).patch({ deletedAt: null });

await Review.query().context({ hardDelete: true }).deleteById(2);
```

Only finds are filtered. A `patch()` also changes deleted rows, which is what makes restoring work. Add `whereNull('deletedAt')` to a patch that shouldn't.

## In relations

A relation whose `modelClass` has the mixin hides the deleted rows as well, with `withGraphFetched()`, `withGraphJoined()`, `joinRelated()` and `relatedQuery()`:

::: code-group

```js [String]
await Review.query().deleteById(1);

const movie = await Movie.query().findById(1).withGraphFetched('reviews');
console.log(movie.reviews.length); // 0

const joined = await Movie.query().findById(1).withGraphJoined('reviews');
console.log(joined.reviews.length); // 0
```

```js [Object]
await Review.query().deleteById(1);

const movie = await Movie.query().findById(1).withGraphFetched({ reviews: true });
console.log(movie.reviews.length); // 0

const joined = await Movie.query().findById(1).withGraphJoined({ reviews: true });
console.log(joined.reviews.length); // 0
```

:::

<!-- doc-test: run
if (movie.reviews.length !== 0 || joined.reviews.length !== 0) {
  throw new Error('the deleted reviews should be hidden');
}
-->

To load them, call `withDeleted()` in a modifier:

::: code-group

```js [String]
const withHistory = await Movie.query()
  .findById(1)
  .withGraphFetched('reviews(all)')
  .modifiers({ all: (query) => query.withDeleted() });

console.log(withHistory.reviews.length); // 1
```

```js [Object]
const withHistory = await Movie.query()
  .findById(1)
  .withGraphFetched({ reviews: { $modify: 'all' } })
  .modifiers({ all: (query) => query.withDeleted() });

console.log(withHistory.reviews.length); // 1
```

```js [Function]
const includeDeleted = (query) => query.withDeleted();

const withHistory = await Movie.query()
  .findById(1)
  .withGraphFetched({ reviews: { $modify: includeDeleted } });

console.log(withHistory.reviews.length); // 1
```

:::

A soft delete doesn't cascade. `ON DELETE CASCADE` only runs for real deletes, so the reviews of a soft-deleted movie stay visible in `Review.query()`. Delete them in the same transaction if they should go too.

## Unique columns

A deleted row still holds its unique values: after soft-deleting the studio North Pictures, a new one with that name fails on a unique index. Make the index count only the rows that aren't deleted.

```js
await knex.schema.alterTable('studios', (table) => {
  table.timestamp('deletedAt').nullable();
});
```

Postgres and SQLite have partial indexes:

<!-- doc-test: only postgres sqlite -->

```js
await knex.raw('create unique index studios_name on studios (name) where "deletedAt" is null');
```

MySQL and MariaDB don't. There, a generated column is null for deleted rows, and a unique index allows any number of nulls:

<!-- doc-test: only mysql -->

```js
await knex.raw(`
  alter table studios
    add column activeName varchar(255) as (if(deletedAt is null, name, null)) virtual,
    add unique index studios_name (activeName)
`);
```

A fetched studio then has `activeName`, and MySQL rejects any value for a generated column, so `$query().update()` of the studio would send it back and fail. List it in [generatedColumns](/api/model/static-properties.html#static-generatedcolumns), and objection reads it but never writes it:

<!-- doc-test: skip: Studio is declared in the example schema -->

```js
class Studio extends Model {
  static generatedColumns = ['activeName'];
}
```

<!-- doc-test: run
Studio.generatedColumns = ['activeName'];
-->

<!-- doc-test: only mysql -->

```js
const studio = await Studio.query().findOne({ name: 'Harbor Films' });
studio.country = 'France';
await studio.$query().update();
```

Either way, the name is free again after a soft delete:

```js
await Studio.query().findById(1).patch({ deletedAt: new Date() });
await Studio.query().insert({ name: 'North Pictures', country: 'Canada' });
```

<!-- doc-test: throws -->

```js
// Throws a UniqueViolationError: this studio isn't deleted.
await Studio.query().insert({ name: 'Harbor Films' });
```

## With a view instead

A view of the rows that aren't deleted does the filtering in the database. Raw SQL, reports and other apps that read the view don't see the deleted rows either, and no query builder or hook is needed. A model reads the view, and another one writes the table:

<!-- doc-test: only mysql postgres -->

```js
await knex.schema.createView('active_reviews', (view) => {
  view.as(knex('reviews').whereNull('deletedAt'));
  // A write through the view that would hide its row fails.
  view.checkOption();
});
```

<!-- doc-test: only sqlite -->

```js
await knex.schema.createView('active_reviews', (view) => {
  view.as(knex('reviews').whereNull('deletedAt'));
});
```

```js
// Every row: soft deletes, restores and hard deletes.
class ReviewRecord extends Model {
  static tableName = 'reviews';
}

// The rows that aren't deleted, for reads and relations.
class ActiveReview extends Model {
  static tableName = 'active_reviews';
}

const visible = await ActiveReview.query().orderBy('id');

await ReviewRecord.query().findById(visible[0].id).patch({ deletedAt: new Date() });
const afterDelete = await ActiveReview.query().orderBy('id');
```

<!-- doc-test: run
const assert = require('node:assert/strict');
const ids = (rows) => rows.map((row) => row.id);
assert.deepEqual(ids(afterDelete), ids(visible).slice(1));
assert.deepEqual(ids(afterDelete), ids(await Review.query().orderBy('id')));
-->

A relation to `ActiveReview` loads only the reviews that aren't deleted:

<!-- doc-test: skip: Movie is declared in the example schema -->

```js
reviews: {
  relation: Model.HasManyRelation,
  modelClass: ActiveReview,
  join: { from: 'movies.id', to: 'active_reviews.movieId' },
},
```

- **Write the table, not the view.** MySQL, MariaDB and PostgreSQL can write through a simple view like this one, but a `delete()` there removes the row for good, and with `checkOption()`, a patch of `deletedAt` through the view fails with "CHECK OPTION failed" or "new row violates check option". SQLite's views can't be written at all: "cannot modify active_reviews because it is a view". knex doesn't write `with check option` on SQLite.
- **Changing the table.** PostgreSQL refuses to drop the table, or a column the view reads, while the view exists ("cannot drop table reviews because other objects depend on it"): drop the view first in that migration, and create it again after.
- **New columns.** MySQL, MariaDB and PostgreSQL replace `select *` with the columns of the table when the view is created, so a column added later isn't in the view until it's created again. SQLite reads the new column.

<!-- doc-test: run
await knex.schema.dropView('active_reviews');
-->

## Before you use it

- Raw SQL and `knex('reviews')` see the deleted rows, unless they read [a view](#with-a-view-instead).
- The table keeps growing. Hard delete old rows with a scheduled job, and index `deletedAt` for it.
- On MySQL 9.7, an index like `(movieId, deletedAt)` turns off the foreign key of `movieId` for the rows that aren't deleted. See [Foreign keys on MySQL 9.6 and newer](/fork/mysql.md#foreign-keys-on-mysql-9-6-and-newer).
- When a person asks for their data to be erased, hiding it isn't enough.
- When you only need a history, copying the row to an archive table before a real delete keeps the queries simple.

## Related recipes

- [Custom query builder](/recipes/custom-query-builder.md)
- [Modifiers](/recipes/modifiers.md): a filter that each query asks for, instead of one that's always on
