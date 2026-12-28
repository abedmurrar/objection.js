# @abedmurrar/objection-soft-delete

Soft deletes for [@abedmurrar/objection](https://github.com/abedmurrar/objection.js). `delete()` sets a column to the time of the delete instead of deleting the rows, and every find leaves the deleted rows out, also in relations: `withGraphFetched()`, `withGraphJoined()`, `joinRelated()` and `relatedQuery()`.

## Install

Install `@abedmurrar/objection` under the name `objection`, as its [installation guide](https://abedmurrar.github.io/objection.js/guide/installation.html) describes, then the plugin:

```bash
npm install objection@npm:@abedmurrar/objection
npm install @abedmurrar/objection-soft-delete
```

Add a nullable column to the tables of the models that use it:

```js
await knex.schema.alterTable('reviews', (table) => {
  table.timestamp('deletedAt').nullable();
});
```

## Use

```js
const { Model } = require('objection');
const softDelete = require('@abedmurrar/objection-soft-delete');

class Review extends softDelete()(Model) {
  static tableName = 'reviews';
}

// A column of another name.
class Studio extends softDelete({ column: 'removedAt' })(Model) {
  static tableName = 'studios';
}
```

From ESM or TypeScript: `import softDelete from '@abedmurrar/objection-soft-delete'`.

```js
await Review.query().deleteById(1);
// update "reviews" set "deletedAt" = CURRENT_TIMESTAMP
//   where "reviews"."id" = 1 and "reviews"."deletedAt" is null

await Review.query().findById(1); // undefined
await Review.query().withDeleted().findById(1); // the review
await Review.query().onlyDeleted(); // the deleted reviews
await Review.query().onlyDeleted().hardDelete(); // really deletes only those

await Review.query().findById(1).restore(); // clears deletedAt
await Review.query().findById(1).hardDelete(); // a real delete
```

| Method | What it does |
| --- | --- |
| `delete()`, `deleteById()`, `$query().delete()` | Sets the column to the database's time and resolves to the number of rows. A row that's already deleted keeps its time. |
| `withDeleted()` | Finds the deleted rows too. |
| `onlyDeleted()` | Finds, updates and deletes only the deleted rows. |
| `restore()` | Clears the column of the deleted rows, and resolves to the number it restored. A row that isn't deleted isn't counted, so restoring one finds nothing. |
| `hardDelete()` | Deletes the rows for real. |
| `Model.softDeleteColumn` | The column, for your own queries. |

The deletes of relations soft-delete too: `$relatedQuery('reviews').delete()`, `relatedQuery('reviews').for(1).delete()`, and the rows that `upsertGraph()` removes.

To load the deleted rows of a relation, call `withDeleted()` in a modifier:

```js
const includeDeleted = (query) => query.withDeleted();

const movie = await Movie.query()
  .findById(1)
  .withGraphFetched({ reviews: { $modify: includeDeleted } });
```

### TypeScript

The model classes get the methods with no extra declarations, also after methods like `findById()` and `first()`, and in `$query()`, `$relatedQuery()` and `relatedQuery()`. For the type of a model's query builder, as in a modifier function, use `Review['QueryBuilderType']`.

### With a custom query builder

The plugin extends the query builder class of the model you pass it, so a custom query builder keeps its methods: `softDelete()(BaseModel)`, where `BaseModel` sets `static QueryBuilder`. A subclass that sets its own `QueryBuilder` must extend the query builder of its parent class: `static QueryBuilder = class extends Review.QueryBuilder {}`.

## Before you use it

- Only finds, `restore()` and the writes of `onlyDeleted()` are filtered. Without `onlyDeleted()`, a `patch()`, an `update()` or a `hardDelete()` changes the deleted rows too. Those that find their rows with a subquery leave them out, unless you add `withDeleted()`: through a many-to-many relation, and with a `limit()` or a join on PostgreSQL and SQLite.
- Raw SQL and `knex('reviews')` see the deleted rows.
- A soft delete doesn't cascade: `ON DELETE CASCADE` only runs for real deletes.
- A unique index still counts the deleted rows. The [soft deletes recipe](https://abedmurrar.github.io/objection.js/recipes/soft-deletes.html#unique-columns) shows indexes that leave them out, on each database.
- When a person asks for their data to be erased, hiding it isn't enough: use `hardDelete()`.

## License

MIT
