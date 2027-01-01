# Eager Loading Methods

## withGraphFetched()

```js
queryBuilder = queryBuilder.withGraphFetched(relationExpression, graphOptions);
```

Fetch a graph of related items for the result of any query (eager loading).

There are two methods that can be used to load relations eagerly: [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) and [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined). The main difference is that [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) uses multiple queries under the hood to fetch the result while [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined) uses a single query and joins to fetch the results. Both methods allow you to do different things which we will go through in detail in the examples below and in the examples of the [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined) method.

As mentioned, this method uses multiple queries to fetch the related objects. Objection performs one query per level in the relation expression tree. For example only two additional queries will be created for the expression `mentees.mentees` no matter how many mentees the item has or how many mentees each of the mentees have. This algorithm is explained in detail in [this blog post](https://www.vincit.fi/en/blog/nested-eager-loading-and-inserts-with-objection-js/) (note that `withGraphFetched` method used to be called `eager`).

**Limitations:**

- Relations cannot be referenced in the root query because they are not joined.
- `limit` and `page` methods will work incorrectly when applied to a relation using `modifyGraph` or `modifiers` because they will be applied on a query that fetches relations for multiple parents. You can use `limit` and `page` for the root query. Setting the [maxBatchSize](/api/types/#type-graphoptions) option to `1` fetches the relation with a separate query for each parent, so that `limit` works in the modifiers.

In a query with a join, a joined table's column can have the name of a key, like `select('movies.*', 'studio.id')`. The movies then have the studio's `id`, but their relations are still loaded by their own. Give the column another name to keep both: `select('movies.*', 'studio.id as studioKey')`. Raw SQL with the name of a key is used as the key.

See the [eager loading](/guide/query-examples.html#eager-loading) section for more examples and [RelationExpression](/api/types/#type-relationexpression) for more info about the relation expression language.

See the [fetchGraph](/api/model/static-methods.html#static-fetchgraph) and [\$fetchGraph](/api/model/instance-methods.html#fetchgraph) methods if you want to load relations for items already loaded from the database.

In TypeScript, the relation expression is checked against the model's relations, and the loaded relations are added to the result type. See [Relation expressions are checked](/fork/typescript.md#relation-expressions-are-checked) and [Graph methods add what they load](/fork/typescript.md#graph-methods-add-what-they-load).

**About performance:**

Note that while [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined) sounds more performant than [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched), both methods have very similar performance in most cases and [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) is actually much much faster in some cases where the [relationExpression](/api/types/#type-relationexpression) contains multiple many-to-many or has-many relations. [Fetched or joined](/recipes/fetched-or-joined.md) has times on MySQL, MariaDB and PostgreSQL. The flat record list the db returns for joins can have an incredible amount of duplicate information in some cases. Transferring + parsing that data from the db to node can be very costly, even though the actual joins in the db are very fast. You shouldn't select [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined) blindly just because it sounds more performant. The three rules of optimization apply here too: 1. Don't optimize 2. Don't optimize yet 3. Profile before optimizing. When you don't actually need joins, use [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched). Measured on MySQL, `withGraphJoined()` was about 20% faster for one row and `withGraphFetched()` was faster for 100 rows: see [Joined or fetched](/fork/performance.md#joined-or-fetched).

##### Arguments

| Argument           | Type                                                      | Description                                                  |
| ------------------ | --------------------------------------------------------- | ------------------------------------------------------------ |
| relationExpression | [RelationExpression](/api/types/#type-relationexpression) | The relation expression describing which relations to fetch. |
| options            | [GraphOptions](/api/types/#type-graphoptions)             | Optional options.                                            |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

Fetches all people named Ada Brook with all the movies they directed. `'directedMovies'` is the name of the relation defined in [relationMappings](/api/model/static-properties.html#static-relationmappings).

::: code-group

```js [String]
const people = await Person.query()
  .where('name', 'Ada Brook')
  .withGraphFetched('directedMovies');

console.log(people[0].directedMovies[0].title);
```

```js [Object]
const people = await Person.query()
  .where('name', 'Ada Brook')
  .withGraphFetched({ directedMovies: true });

console.log(people[0].directedMovies[0].title);
```

:::

Fetch `directedMovies` relation for each result Person and `reviews` and `actors`
relations for all the movies.

::: code-group

```js [String]
const people = await Person.query().withGraphFetched('directedMovies.[reviews, actors]');

console.log(people[0].directedMovies[0].reviews[0].body);
console.log(people[0].directedMovies[0].actors[0].id);
```

```js [Object]
const people = await Person.query().withGraphFetched({
  directedMovies: { reviews: true, actors: true },
});

console.log(people[0].directedMovies[0].reviews[0].body);
console.log(people[0].directedMovies[0].actors[0].id);
```

:::

Each example shows the expression as a string and as an object: both are [relation expressions](/api/types/#type-relationexpression) and load the same relations. The object notation can also take modifier functions in `$modify`, where the string takes only names.

Relation results can be filtered and modified by giving modifier function names as arguments for the relations:

::: code-group

```js [String]
const people = await Person.query()
  .withGraphFetched(
    'directedMovies(selectTitleAndId).[reviews(onlyGood, orderByScore), actors]'
  )
  .modifiers({
    selectTitleAndId(builder) {
      builder.select('title', 'id');
    },

    orderByScore(builder) {
      builder.orderBy('score');
    },

    onlyGood(builder) {
      builder.where('score', '>=', 7);
    }
  });

console.log(people[0].directedMovies[0].reviews[0].body);
console.log(people[0].directedMovies[0].actors[0].id);
```

```js [Object]
const people = await Person.query()
  .withGraphFetched({
    directedMovies: {
      $modify: 'selectTitleAndId',
      reviews: { $modify: ['onlyGood', 'orderByScore'] },
      actors: true,
    },
  })
  .modifiers({
    selectTitleAndId(builder) {
      builder.select('title', 'id');
    },

    orderByScore(builder) {
      builder.orderBy('score');
    },

    onlyGood(builder) {
      builder.where('score', '>=', 7);
    }
  });

console.log(people[0].directedMovies[0].reviews[0].body);
console.log(people[0].directedMovies[0].actors[0].id);
```

```js [Functions]
// The modifiers as functions in `$modify`, without registering them with
// `modifiers()` first.
const selectTitle = (builder) => builder.select('title', 'id');
const goodReviews = (builder) => builder.where('score', '>=', 7);
const orderByScore = (builder) => builder.orderBy('score');

const people = await Person.query().withGraphFetched({
  directedMovies: {
    $modify: selectTitle,
    reviews: { $modify: [goodReviews, orderByScore] },
    actors: true,
  },
});

console.log(people[0].directedMovies[0].reviews[0].body);
console.log(people[0].directedMovies[0].actors[0].id);
```

:::

Reusable modifiers can be defined for a model class using [modifiers](/api/model/static-properties.html#static-modifiers). Also see the [modifiers recipe](/recipes/modifiers.md).

::: code-group

```js [String]
class Movie extends Model {
  static get modifiers() {
    return {
      // Note that this modifier takes an argument!
      releasedAfter(builder, year) {
        builder.where('releaseYear', '>', year);
      },

      defaultSelects(builder) {
        builder.select('id', 'title', 'releaseYear');
      },

      orderByReleaseYear(builder) {
        builder.orderBy('releaseYear');
      }
    };
  }
}

class Review extends Model {
  static get modifiers() {
    return {
      orderByScore(builder) {
        builder.orderBy('score');
      },

      minScore(builder, score) {
        builder.where('score', '>=', score);
      }
    };
  }
}

const people = await Person.query().modifiers({
  // You can bind arguments to Model modifiers like this
  releasedAfter2020(builder) {
    builder.modify('releasedAfter', 2020);
  },

  goodReviews(builder) {
    builder.modify('minScore', 7);
  }
}).withGraphFetched(`
    directedMovies(defaultSelects, orderByReleaseYear, releasedAfter2020).[
      reviews(goodReviews, orderByScore),
      actors
    ]
  `);

console.log(people[0].directedMovies[0].reviews[0].body);
console.log(people[0].directedMovies[0].actors[0].id);
```

```js [Object]
class Movie extends Model {
  static get modifiers() {
    return {
      // Note that this modifier takes an argument!
      releasedAfter(builder, year) {
        builder.where('releaseYear', '>', year);
      },

      defaultSelects(builder) {
        builder.select('id', 'title', 'releaseYear');
      },

      orderByReleaseYear(builder) {
        builder.orderBy('releaseYear');
      }
    };
  }
}

class Review extends Model {
  static get modifiers() {
    return {
      orderByScore(builder) {
        builder.orderBy('score');
      },

      minScore(builder, score) {
        builder.where('score', '>=', score);
      }
    };
  }
}

const people = await Person.query().modifiers({
  // You can bind arguments to Model modifiers like this
  releasedAfter2020(builder) {
    builder.modify('releasedAfter', 2020);
  },

  goodReviews(builder) {
    builder.modify('minScore', 7);
  }
}).withGraphFetched({
  directedMovies: {
    $modify: ['defaultSelects', 'orderByReleaseYear', 'releasedAfter2020'],
    reviews: { $modify: ['goodReviews', 'orderByScore'] },
    actors: true,
  },
});

console.log(people[0].directedMovies[0].reviews[0].body);
console.log(people[0].directedMovies[0].actors[0].id);
```

```js [Functions]
// Names and functions can be mixed in `$modify`. A function can pass the
// arguments of a model modifier, so `modifiers()` isn't needed.
const releasedAfter2020 = (builder) => builder.modify('releasedAfter', 2020);
const minScore7 = (builder) => builder.modify('minScore', 7);

const people = await Person.query().withGraphFetched({
  directedMovies: {
    $modify: ['defaultSelects', 'orderByReleaseYear', releasedAfter2020],
    reviews: { $modify: [minScore7, 'orderByScore'] },
    actors: true,
  },
});

console.log(people[0].directedMovies[0].reviews[0].body);
console.log(people[0].directedMovies[0].actors[0].id);
```

:::

Filters can also be registered using the [modifyGraph](/api/query-builder/eager-methods.html#modifygraph) method:

::: code-group

```js [String]
const people = await Person.query()
  .withGraphFetched('directedMovies.[reviews, actors]')
  .modifyGraph('directedMovies', builder => {
    // Order the movies by release year and only select id.
    builder.orderBy('releaseYear').select('id');
  })
  .modifyGraph('directedMovies.[reviews, actors]', builder => {
    // Only select `reviews` and `actors` whose id > 1 for the movies.
    builder.where('id', '>', 1);
  });

console.log(people[0].directedMovies[0].reviews[0].body);
console.log(people[0].directedMovies[0].actors[0].id);
```

```js [Object]
// The same modifiers as functions in `$modify`, without modifyGraph().
const people = await Person.query().withGraphFetched({
  directedMovies: {
    // Order the movies by release year and only select id.
    $modify: (builder) => builder.orderBy('releaseYear').select('id'),
    // Only select `reviews` and `actors` whose id > 1 for the movies.
    reviews: { $modify: (builder) => builder.where('id', '>', 1) },
    actors: { $modify: (builder) => builder.where('id', '>', 1) },
  },
});

console.log(people[0].directedMovies[0].reviews[0].body);
console.log(people[0].directedMovies[0].actors[0].id);
```

:::

Relations can be given aliases using the `as` keyword:

::: code-group

```js [String]
const people = await Person.query().withGraphFetched(`[
    directedMovies(orderByReleaseYear) as films .[
      reviews(goodReviews) as praise,
      reviews(badReviews) as complaints,

      actors.[
        actedIn
      ]
    ]
  ]`);

console.log(people[0].films[0].praise[0].body);
console.log(people[0].films[0].actors[0].id);
```

```js [Object]
const people = await Person.query().withGraphFetched({
  films: {
    $relation: 'directedMovies',
    $modify: 'orderByReleaseYear',
    praise: { $relation: 'reviews', $modify: 'goodReviews' },
    complaints: { $relation: 'reviews', $modify: 'badReviews' },
    actors: { actedIn: true },
  },
});

console.log(people[0].films[0].praise[0].body);
console.log(people[0].films[0].actors[0].id);
```

```js [Functions]
const orderByReleaseYear = (builder) => builder.orderBy('releaseYear');
const goodReviews = (builder) => builder.where('score', '>=', 7);
const badReviews = (builder) => builder.where('score', '<', 4);

const people = await Person.query().withGraphFetched({
  films: {
    $relation: 'directedMovies',
    $modify: orderByReleaseYear,
    praise: { $relation: 'reviews', $modify: goodReviews },
    complaints: { $relation: 'reviews', $modify: badReviews },
    actors: { actedIn: true },
  },
});

console.log(people[0].films[0].praise[0].body);
console.log(people[0].films[0].actors[0].id);
```

:::

Eager loading is optimized to avoid the N + 1 queries problem. Consider this query:

::: code-group

```js [String]
const people = await Person.query()
  .where('id', 1)
  .withGraphFetched('mentees.mentees');

console.log(people[0].mentees.length); // --> 10
console.log(people[0].mentees[9].mentees.length); // --> 10
```

```js [Object]
const people = await Person.query()
  .where('id', 1)
  .withGraphFetched({ mentees: { mentees: true } });

console.log(people[0].mentees.length); // --> 10
console.log(people[0].mentees[9].mentees.length); // --> 10
```

:::

The person has 10 mentees and they all have 10 mentees. The query above will return 100 database rows but will generate only three database queries when using `withGraphFetched` and only one query when using `withGraphJoined`.

## withGraphJoined()

```js
queryBuilder = queryBuilder.withGraphJoined(relationExpression, graphOptions);
```

Join and fetch a graph of related items for the result of any query (eager loading).

There are two methods that can be used to load relations eagerly: [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) and [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined). The main difference is that [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) uses multiple queries under the hood to fetch the result while [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined) uses a single query and joins to fetch the results. Both methods allow you to do different things which we will go through in detail in the examples below and in the examples of the [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined) method.

As mentioned, this method uses [SQL joins](https://www.postgresql.org/docs/12/tutorial-join.html) to join all the relations defined in the `relationExpression` and then parses the result into a graph of model instances equal to the one you get from `withGraphFetched`. The main benefit of this is that you can filter the query based on the relations. See the examples.

By default left join is used but you can define the join type using the [joinOperation](/api/types/#type-graphoptions) option. It applies to the relations of the call it's passed to, so one query can join some relations with `innerJoin` and others with `leftJoin`:

::: code-group

```js [String]
// People who have directed movies, with the movies they acted in if they have any.
const people = await Person.query()
  .withGraphJoined('directedMovies', { joinOperation: 'innerJoin' })
  .withGraphJoined('actedIn', { joinOperation: 'leftJoin' });
```

```js [Object]
// People who have directed movies, with the movies they acted in if they have any.
const people = await Person.query()
  .withGraphJoined({ directedMovies: true }, { joinOperation: 'innerJoin' })
  .withGraphJoined({ actedIn: true }, { joinOperation: 'leftJoin' });
```

:::

A query that uses both `withGraphJoined()` and `withGraphFetched()` joins all its relations, whichever method comes first, so its `where()` and `orderBy()` can refer to the joined tables.

In TypeScript, the relation expression is checked and the loaded relations are added to the result type, like with [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched).

**Limitations:**

- `limit`, `page` and `range` methods will work incorrectly because they will limit the result set that contains all the result rows in a flattened format. For example the result set of the eager expression mentees.mentees will have 10 \* 10 \* 10 rows assuming that you fetched 10 models that all had 10 mentees that all had 10 mentees.
- All models in the relation expression, including the root model, need a primary key. The flat result rows are grouped into a graph using the [idColumn](/api/model/static-properties.html#static-idcolumn) values, so the `idColumn` must exist in the table and uniquely identify the rows. If it doesn't, `withGraphJoined` throws an error instead of returning a wrong result. Use [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) for models without a primary key.
- The relations are joined as subqueries, and only the selections of their modifiers that objection can name are selected from them: columns, aliased columns like `'title as movieTitle'`, aggregates with an alias like `count('* as reviewCount')`, `count('id', { as: 'reviewCount' })` or `sum({ totalScore: 'score' })`, [ref](/api/objection/#ref) and [raw](/api/objection/#raw) with `as()`, subqueries with `as()`, and raw SQL that ends with an alias like `as "movieTitle"`, `as movie_title` or `as ??`. Subqueries and raw SQL like this are selected in addition to the other columns, and don't change which other columns are selected. Other selections, like `count()` without an alias or raw SQL with an unquoted alias that has upper case letters, are missing from the result: give them an alias.
- To merge the rows into models, `withGraphJoined` adds the [idColumn](/api/model/static-properties.html#static-idcolumn) and the relation columns to the selections of the joined subqueries. A modifier that uses `groupBy` needs to group by the `idColumn` too, for example `groupBy('movies.id')`, as most databases don't allow selecting columns that aren't grouped. To group by other columns only, use [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched).
- The relations are read in one query, so a modifier of a relation can only change the join: its columns, conditions and joins. `withGraphFetched()`, `runBefore()` and `runAfter()` in a modifier do nothing, for example `directedMovies(withReviews)` where `withReviews` calls `query.withGraphFetched('reviews')`. Since 5.24.0, a query with such a modifier emits a Node.js warning with the code `OBJECTION_JOINED_MODIFIER`, once for each relation. Use [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched), or name the relations in the expression, like `directedMovies.reviews`.

**About performance:**

Note that while [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined) sounds more performant than [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched), both methods have very similar performance in most cases and [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) is actually much much faster in some cases where the [relationExpression](/api/types/#type-relationexpression) contains multiple many-to-many or has-many relations. [Fetched or joined](/recipes/fetched-or-joined.md) has times on MySQL, MariaDB and PostgreSQL. The flat record list the db returns for joins can have an incredible amount of duplicate information in some cases. Transferring + parsing that data from the db to node can be very costly, even though the actual joins in the db are very fast. You shouldn't select [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined) blindly just because it sounds more performant. The three rules of optimization apply here too: 1. Don't optimize 2. Don't optimize yet 3. Profile before optimizing. When you don't actually need joins, use [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched). Measured on MySQL, `withGraphJoined()` was about 20% faster for one row and `withGraphFetched()` was faster for 100 rows: see [Joined or fetched](/fork/performance.md#joined-or-fetched).

Two to-many relations joined side by side multiply the rows. `[directedMovies, actedIn]` returns, for each person, a row for each pair of a directed movie and a movie they acted in, so a person with 10 of each comes back as 100 rows. So do `[mentor.directedMovies, actedIn]`, and `directedMovies.[actors, producers]` for each movie. A chain like `directedMovies.actors` doesn't multiply, and neither do to-one relations like `mentor` or `agency`. A query that runs such a join emits a Node.js warning, once for each pair of relations:

```
(node:4242) [OBJECTION_JOINED_TO_MANY] ObjectionWarning: withGraphJoined() of Person joins the to-many relations "directedMovies" and "actedIn" side by side, so the database returns a row for each pair of their related rows: for one Person, 10 of each come back as 100 rows. Use withGraphFetched() for the graph, or load one of them with fetchGraph() on the result, which reads each row once.
```

A query that uses `withGraphFetched()` too joins all of its relations. So when you need the join to filter by one relation, load the other one after the query with [fetchGraph](/api/model/static-methods.html#static-fetchgraph):

```js
const people = await Person.query()
  .withGraphJoined('directedMovies')
  .where('directedMovies.title', 'The Long Night');

await Person.fetchGraph(people, 'actedIn');
```

When the rows are few and the join is what you want, turn the warning off with `node --disable-warning=OBJECTION_JOINED_TO_MANY`, or `NODE_OPTIONS=--disable-warning=OBJECTION_JOINED_TO_MANY`. A `process.on('warning')` listener receives it, with `name` `'ObjectionWarning'` and `code` `'OBJECTION_JOINED_TO_MANY'`, for example to send it to your logger.

##### Arguments

| Argument           | Type                                                      | Description                                                  |
| ------------------ | --------------------------------------------------------- | ------------------------------------------------------------ |
| relationExpression | [RelationExpression](/api/types/#type-relationexpression) | The relation expression describing which relations to fetch. |
| options            | [GraphOptions](/api/types/#type-graphoptions)             | Optional options.                                            |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

All examples in [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) also work with `withGraphJoined`. Remember to also study those. The following examples are only about the cases that don't work with [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched).

Using `withGraphJoined` all the relations are joined to the main query and you can reference them in any query building method. Note that nested relations are named by concatenating relation names using `:` as a separator. See the next example:

::: code-group

```js [String]
const people = await Person.query()
  .withGraphJoined('directedMovies.[reviews, actors]')
  .whereIn('directedMovies.title', ['The Long Night', 'Northern Lights'])
  .where('directedMovies:reviews.body', 'Gripping.')
  .where('directedMovies:actors.name', 'like', 'Lia%');

console.log(people[0].directedMovies[0].reviews[0].body);
console.log(people[0].directedMovies[0].actors[0].id);
```

```js [Object]
const people = await Person.query()
  .withGraphJoined({ directedMovies: { reviews: true, actors: true } })
  .whereIn('directedMovies.title', ['The Long Night', 'Northern Lights'])
  .where('directedMovies:reviews.body', 'Gripping.')
  .where('directedMovies:actors.name', 'like', 'Lia%');

console.log(people[0].directedMovies[0].reviews[0].body);
console.log(people[0].directedMovies[0].actors[0].id);
```

:::

Using [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) you can refer to columns only by their name because the column names are unique in the query. With `withGraphJoined` you often need to also mention the table name. Consider the following example. We join the relation `directedMovies` to a `people` query. Both tables have the `id` column. We need to use `where('people.id', '>', 100)` instead of `where('id', '>', 100)` so that objection knows which `id` you mean. If you don't do this, you get an `ambiguous column name` error.

::: code-group

```js [String]
const people = await Person.query()
  .withGraphJoined('directedMovies')
  .where('people.id', '>', 100);
```

```js [Object]
const people = await Person.query()
  .withGraphJoined({ directedMovies: true })
  .where('people.id', '>', 100);
```

:::

## graphExpressionObject()

::: code-group

```js [String]
const builder = Person.query().withGraphFetched('directedMovies.reviews(onlyId)');

const expr = builder.graphExpressionObject();
console.log(expr.directedMovies.reviews.$modify);
// prints ["onlyId"]

expr.directedMovies.actors = true;
// You can modify the object and pass it back to the `withGraphFetched` method.
builder.withGraphFetched(expr);
```

```js [Object]
const builder = Person.query().withGraphFetched({
  directedMovies: { reviews: { $modify: 'onlyId' } },
});

const expr = builder.graphExpressionObject();
console.log(expr.directedMovies.reviews.$modify);
// prints ["onlyId"]

expr.directedMovies.actors = true;
// You can modify the object and pass it back to the `withGraphFetched` method.
builder.withGraphFetched(expr);
```

:::

Returns the object representation of the relation expression passed to either `withGraphFetched` or `withGraphJoined`, or `null` if neither has been called.

See [this section](/api/types/#relationexpression-object-notation) for more examples and information about the structure of the returned object.

##### Return value

| Type   | Description                                                                                                        |
| ------ | ------------------------------------------------------------------------------------------------------------------ |
| object | Object representation of the current relation expression passed to either `withGraphFetched` or `withGraphJoined`. |

## allowGraph()

```js
queryBuilder = queryBuilder.allowGraph(relationExpression);
```

Sets the allowed tree of relations to fetch, insert or upsert using [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched), [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined), [insertGraph](/api/query-builder/mutate-methods.html#insertgraph) or [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) methods.

When using [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) or [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined) the query is rejected and an error is thrown if the [expression](/api/types/#type-relationexpression) passed to the methods is not a subset of the [expression](/api/types/#type-relationexpression) passed to `allowGraph`. This method is useful when the relation expression comes from an untrusted source like query parameters of a http request. `*`, which loads every relation, is only allowed by `allowGraph('*')`. A recursive relation allows the relations inside it on each of its levels, and no others: `allowGraph('mentees.^3')` rejects `mentees.actedIn`, and `allowGraph('mentees.^3.actedIn')` allows it. An alias doesn't hide a relation: `allowGraph('actors.*')` rejects `secrets as actors`. Before 5.16.2, neither was checked.

`allowGraph()` checks the relations and their aliases, not their modifiers. A query parameter can be an object, like `?eager[actors][$modify][contact]=...` with the `qs` parser of Express 4, and its `$modify` can filter the related rows by any column, also a hidden one. So pass a text: `withGraphFetched(String(req.query.eager))`. A text can only name [modifiers](/recipes/modifiers.md) of your models.

If the model tree given to the [insertGraph](/api/query-builder/mutate-methods.html#insertgraph) or the [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) method isn't a subtree of the given [expression](/api/types/#type-relationexpression), the query is rejected and an error is thrown.

See the examples.

##### Arguments

| Argument           | Type                                                      | Description                     |
| ------------------ | --------------------------------------------------------- | ------------------------------- |
| relationExpression | [RelationExpression](/api/types/#type-relationexpression) | The allowed relation expression |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

This will throw because `actors` is not allowed.

::: code-group

```js [String]
await Person.query()
  .allowGraph('[directedMovies.reviews, actedIn]')
  .withGraphFetched('actedIn.actors');
```

```js [Object]
await Person.query()
  .allowGraph({ directedMovies: { reviews: true }, actedIn: true })
  .withGraphFetched({ actedIn: { actors: true } });
```

:::

This will not throw:

::: code-group

```js [String]
await Person.query()
  .allowGraph('[directedMovies.reviews, actedIn]')
  .withGraphFetched('directedMovies.reviews');
```

```js [Object]
await Person.query()
  .allowGraph({ directedMovies: { reviews: true }, actedIn: true })
  .withGraphFetched({ directedMovies: { reviews: true } });
```

:::

Calling `allowGraph` multiple times merges the expressions. The following is equivalent to the previous example:

::: code-group

```js [String]
await Person.query()
  .allowGraph('directedMovies.reviews')
  .allowGraph('actedIn')
  .withGraphFetched(String(req.query.eager));
```

```js [Object]
await Person.query()
  .allowGraph({ directedMovies: { reviews: true } })
  .allowGraph({ actedIn: true })
  .withGraphFetched(String(req.query.eager));
```

:::

Give each relation an alias of its own. When two calls use the same alias for different relations, like `actors as people` and `director as people`, only the first one is allowed.

Usage in `insertGraph` and `upsertGraph` works the same way. The following will not throw.

::: code-group

```js [String]
const insertedPerson = await Person.query()
  .allowGraph('[directedMovies.reviews, actedIn]')
  .insertGraph({
    name: 'Iris Vale',
    directedMovies: [
      {
        title: 'Low Tide',
        reviews: [
          {
            score: 8,
            body: 'Tense.'
          },
          {
            score: 6,
            body: 'Too long.'
          }
        ]
      }
    ]
  });
```

```js [Object]
const insertedPerson = await Person.query()
  .allowGraph({ directedMovies: { reviews: true }, actedIn: true })
  .insertGraph({
    name: 'Iris Vale',
    directedMovies: [
      {
        title: 'Low Tide',
        reviews: [
          {
            score: 8,
            body: 'Tense.'
          },
          {
            score: 6,
            body: 'Too long.'
          }
        ]
      }
    ]
  });
```

:::

This will throw because `mentees` is not allowed:

::: code-group

```js [String]
const insertedPerson = await Person.query()
  .allowGraph('[directedMovies.reviews, actedIn]')
  .upsertGraph({
    name: 'Iris Vale',

    directedMovies: [
      {
        title: 'Low Tide',
        reviews: [
          {
            score: 8,
            body: 'Tense.'
          },
          {
            score: 6,
            body: 'Too long.'
          }
        ]
      }
    ],

    mentees: [irisMentee]
  });
```

```js [Object]
const insertedPerson = await Person.query()
  .allowGraph({ directedMovies: { reviews: true }, actedIn: true })
  .upsertGraph({
    name: 'Iris Vale',

    directedMovies: [
      {
        title: 'Low Tide',
        reviews: [
          {
            score: 8,
            body: 'Tense.'
          },
          {
            score: 6,
            body: 'Too long.'
          }
        ]
      }
    ],

    mentees: [irisMentee]
  });
```

:::

You can use [clearAllowGraph](/api/query-builder/eager-methods.html#clearallowgraph) to clear any previous calls to `allowGraph`.

## clearAllowGraph()

```js
queryBuilder = queryBuilder.clearAllowGraph();
```

Clears all calls to `allowGraph`.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## clearWithGraph()

```js
queryBuilder = queryBuilder.clearWithGraph();
```

Clears all calls to `withGraphFetched` and `withGraphJoined`.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## modifyGraph()

```js
queryBuilder = queryBuilder.modifyGraph(pathExpression, modifier);
```

Can be used to modify `withGraphFetched` and `withGraphJoined` queries.

The `pathExpression` is a relation expression that specifies the queries for which the modifier is given.

A modifier for a relation that the graph doesn't load is skipped, so modifiers can be added to a graph that comes from a request. When a name in the path is neither a relation of the model nor an alias in the graph, like `'reveiws'`, a Node.js process warning with the code `OBJECTION_MODIFY_GRAPH_PATH` says so, once.

In TypeScript, the `pathExpression` is checked. When it is a single relation path like `'directedMovies.reviews'`, the modifier function gets the query builder of the related model. See [Relation expressions are checked](/fork/typescript.md#relation-expressions-are-checked).

##### Arguments

| Argument       | Type                                                                                            | Description                                                                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| pathExpression | [RelationExpression](/api/types/#type-relationexpression)                                       | Expression that specifies the queries for which to give the filter.                                                                 |
| modifier       | function([QueryBuilder](/api/query-builder/))&nbsp;&#124;&nbsp;string&nbsp;&#124;&nbsp;string[] | A modifier function, [model modifier](/api/model/static-properties.html#static-modifiers) name or an array of model modifier names. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

The following query would filter out the reviews of the directed movies that score 5 or less:

::: code-group

```js [String]
Person.query()
  .withGraphFetched('[directedMovies.[reviews, actors], actedIn]')
  .modifyGraph('directedMovies.reviews', builder => {
    builder.where('score', '>', 5);
  });
```

```js [Object]
// The same as a function in `$modify`.
Person.query().withGraphFetched({
  directedMovies: {
    reviews: { $modify: (builder) => builder.where('score', '>', 5) },
    actors: true,
  },
  actedIn: true,
});
```

:::

The path expression can have multiple targets. The next example sorts both the reviews and actors of the directed movies by id:

::: code-group

```js [String]
Person.query()
  .withGraphFetched('[directedMovies.[reviews, actors], actedIn]')
  .modifyGraph('directedMovies.[reviews, actors]', builder => {
    builder.orderBy('id');
  });
```

```js [Object]
// A function can be given to several relations.
const byId = (builder) => builder.orderBy('id');

Person.query().withGraphFetched({
  directedMovies: { reviews: { $modify: byId }, actors: { $modify: byId } },
  actedIn: true,
});
```

:::

This example only selects movies whose title contains the word 'Night':

::: code-group

```js [String]
Person.query()
  .withGraphFetched('[directedMovies.[reviews, actors], actedIn]')
  .modifyGraph('[directedMovies, actedIn]', builder => {
    builder.where('title', 'like', '%Night%');
  });
```

```js [Object]
const nightOnly = (builder) => builder.where('title', 'like', '%Night%');

Person.query().withGraphFetched({
  directedMovies: { $modify: nightOnly, reviews: true, actors: true },
  actedIn: { $modify: nightOnly },
});
```

:::

The modifier can also be a [Model modifier](/api/model/static-properties.html#static-modifiers) name, or an array of them:

::: code-group

```js [String]
Person.query()
  .withGraphFetched('[directedMovies.[reviews, actors], actedIn]')
  .modifyGraph('actedIn', 'selectId');
```

```js [Object]
Person.query().withGraphFetched({
  directedMovies: { reviews: true, actors: true },
  actedIn: { $modify: 'selectId' },
});
```

:::