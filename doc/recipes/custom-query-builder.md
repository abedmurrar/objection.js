# Custom query builder (extending the query builder)

You can extend the [QueryBuilder](/api/query-builder/) returned by [query()](/api/model/static-methods.html#static-query), [relatedQuery()](/api/model/static-methods.html#static-relatedquery), [\$relatedQuery()](/api/model/instance-methods.html#relatedquery) and [\$query()](/api/model/instance-methods.html#query) methods (and all other methods that create a [QueryBuilder](/api/query-builder/)) by setting the model class's static [QueryBuilder](/api/model/static-properties.html#static-querybuilder) property.

The examples on this page add soft deletes to the reviews of the [example schema](/guide/example-schema.md), with one more column:

```js
await knex.schema.alterTable('reviews', (table) => {
  table.timestamp('deletedAt').nullable();
});
```

A custom query builder is a subclass of `QueryBuilder`. Its methods can call any query builder method, and return `this` or the query builder that they get:

```js
const { Model, QueryBuilder } = require('objection');

class ReviewQueryBuilder extends QueryBuilder {
  active() {
    return this.whereNull('reviews.deletedAt');
  }

  softDelete() {
    return this.patch({ deletedAt: new Date() });
  }
}

class SoftReview extends Review {
  static QueryBuilder = ReviewQueryBuilder;
}
```

Now you can do this:

```js
await SoftReview.query().where('score', '<', 5).softDelete();
const reviews = await SoftReview.query().active().where('movieId', 1);
```

A query runs as a clone of the builder, and so do `page()`, `resultSize()`, `stream()` and `cursorPage()`. The fields that a custom method sets on the builder are copied to the clones, so a flag keeps its value when the query runs. The values are copied as they are: a clone shares the objects and arrays of the original. This builder leaves soft-deleted reviews out of every find unless `withDeleted()` is called:

```js
class FilteringReviewQueryBuilder extends ReviewQueryBuilder {
  constructor(...args) {
    super(...args);
    this.includeDeleted = false;
    this.onBuild((builder) => {
      if (builder.isFind() && !builder.includeDeleted) {
        builder.whereNull('reviews.deletedAt');
      }
    });
  }

  withDeleted() {
    this.includeDeleted = true;
    return this;
  }
}

class FilteredReview extends Review {
  static QueryBuilder = FilteringReviewQueryBuilder;
}

const visible = await FilteredReview.query().page(0, 10); // without the deleted reviews, also in the total
const all = await FilteredReview.query().withDeleted().page(0, 10);
```

If you want to set the custom query builder for all model classes you can just set the [QueryBuilder](/api/model/static-properties.html#static-querybuilder) property of the [Model](/api/model/) base class. A cleaner option would be to create your own Model subclass, set its [QueryBuilder](/api/query-builder/) property and inherit all your models from the custom Model class.

<!-- doc-test: skip: the files of an app -->

```js
// BaseModel.js
const { Model } = require('objection');
const { MyQueryBuilder } = require('./MyQueryBuilder');

class BaseModel extends Model {
  static get QueryBuilder() {
    return MyQueryBuilder;
  }
}

// Movie.js
const { BaseModel } = require('./BaseModel');

// Movie now uses MyQueryBuilder
class Movie extends BaseModel {
  static tableName = 'movies';
}
```

Whenever a [QueryBuilder](/api/query-builder/) instance is created it is done by calling the static [query()](/api/model/static-methods.html#static-query) method. If you don't need to add methods, but simply modify the query, you can override the [query()](/api/model/static-methods.html#static-query).

```js
class LoggedMovie extends Movie {
  static query(...args) {
    const query = super.query(...args);

    // Somehow modify the query.
    return query.runAfter((result) => {
      console.log(this.name, 'got', Array.isArray(result) ? result.length : result, 'rows');
      return result;
    });
  }
}
```

::: tip
TIP: Consider using [modifiers](/recipes/modifiers.html#usage-in-a-query) instead of extending the query builder. You can often achieve the same flexibility with both.
:::

# Extending the query builder in typescript

A custom query builder class needs one extra line, the `'~rebind'` declaration. It tells the typings how to create the query builder type for other model and result types, so that your custom methods are kept after methods like `first()`, `findById()`, `throwIfNotFound()`, `patch()` and `page()`. You only need to set this up once for the shared `BaseModel`. If you don't already have one, it's time to create it.

```ts
import {
  Model,
  QueryBuilder,
  QueryBuilderState,
  DefaultQueryBuilderState,
} from 'objection';

class MyQueryBuilder<
  M extends Model,
  R = M[],
  S extends QueryBuilderState = DefaultQueryBuilderState<M, R>,
> extends QueryBuilder<M, R, S> {
  // Copy-paste this and change the name of the class.
  declare '~rebind': MyQueryBuilder<this['~M'], this['~R'], this['~S']>;

  active(): this {
    return this.whereNull('deletedAt');
  }

  // Methods can call any query builder methods and the result types are
  // inferred. In generic code like this the model type isn't known, so pass
  // the type of the patch explicitly.
  softDelete() {
    return this.patch<{ deletedAt: Date }>({ deletedAt: new Date() });
  }
}

class BaseModel extends Model {
  // Both of these are needed. The static property decides the query builder
  // class at runtime and the types of the static query methods like `query()`
  // are based on it. `QueryBuilderType` is used for the instance methods like
  // `$query()` and `$relatedQuery()`.
  static get QueryBuilder() {
    return MyQueryBuilder;
  }
  declare QueryBuilderType: MyQueryBuilder<this>;
}
```

Now all models you inherit from `BaseModel` use `MyQueryBuilder` as a query builder. `Review` has the `deletedAt` column from the top of this page.

```ts
class Review extends BaseModel {
  static tableName = 'reviews';

  id!: number;
  deletedAt!: Date | null;
}

const review = await Review.query().active().findById(1).active(); // ModelRow<Review> | undefined
const numDeleted = await Review.query().where('id', 1).softDelete(); // number
```

Set the custom query builder in a base class like this, not in a mixin. See the [plugins recipe](/recipes/plugins.md).

Use a getter, not `static QueryBuilder = MyQueryBuilder`, when the builder is in its own file and imports the model: if the builder's file is loaded first, the class field is `undefined`. See [builders in their own files](/fork/typescript.md#builders-in-their-own-files).

A builder method that loads relations can declare what it adds to the result with `WithGraphQueryBuilder<this, 'relation'>`. See [builder methods that load relations](/fork/typescript.md#builder-methods-that-load-relations).

`select()` doesn't narrow the row type, in builder methods or elsewhere: the columns that weren't selected are still in the type, but `undefined` at runtime. Use [`castTo<T>()`](/fork/typescript.md#runafter-and-castto-t-set-the-result-type) to type rows with only some columns.

## Typing functions that take query builders

Use `AnyQueryBuilder<M>` for parameters that should accept a query builder of any result kind, for example in modifiers. Modifiers passed to `modify()` can also be typed with `QueryBuilder<M>`: only the model type of the parameter is checked, and the rest of the arguments of `modify()` are checked against the modifier's parameters.

```ts
import { AnyQueryBuilder } from 'objection';

export function byTitle(query: AnyQueryBuilder<Movie>, title: string) {
  query.where('title', title);
}

await Movie.query().findById(1).modify(byTitle, 'The Long Night');
// Error: the second argument must be a string.
await Movie.query().modify(byTitle, 1);
```

Generic functions that return the query builder they get don't need casts:

```ts
function paginate<QB extends AnyQueryBuilder>(query: QB, page: number): QB {
  return query.limit(10).offset(page * 10);
}
```
