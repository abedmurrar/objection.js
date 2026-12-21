# Modifiers

Modifiers allow you to easily reuse snippets of query logic. A modifier is simply a function that takes a [QueryBuilder](/api/query-builder/) as the first argument and optionally any number of arguments after that. Modifier functions can then mutate the query passed in, but they must always be synchronous. Here's a contrived example:

```js
function releasedAfter(query, year) {
  query.where('releaseYear', '>', year);
}
```

Model classes have the static [modifiers](/api/model/static-properties.md#static-modifiers) property that can be used to store these modifiers:

```js
class Movie extends Model {
  static tableName = 'movies';

  static modifiers = {
    defaultSelects(query) {
      query.select('id', 'title');
    },

    releasedAfter(query, year) {
      query.where('releaseYear', '>', year);
    }
  };
}
```

Modifiers defined in the [modifiers](/api/model/static-properties.md#static-modifiers) object can then be used in many ways.

## Usage in a query

You can apply any modifier using the [modify](/api/query-builder/other-methods.md#modify) method:

```js
const recentMovies = await Movie.query()
  .modify('defaultSelects')
  .modify('releasedAfter', 2020);
```

## Usage with eager loading

You can pass modifier names as "arguments" to the relation names in [relation expressions](/api/types/#type-relationexpression). See the [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) and [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined) methods' docs for more info and examples.

<!-- doc-test: run
// The movies that Person relates to get the modifiers of this page.
Person.getRelation('directedMovies').relatedModelClass.modifiers = Movie.modifiers;
Review.modifiers = { highScores: (query) => query.where('score', '>=', 8) };
-->

```js
const people = await Person.query().withGraphFetched(
  'directedMovies(defaultSelects)'
);
```

Note that you can only use modifiers registered for the relation's model class. In the previous example `directedMovies` is of class `Movie`, so you can use `defaultSelects` that was registered for the `Movie` model. In the following example, `highScores` must have been specified in the `Review` model's `modifiers` object.

```js
const people = await Person.query().withGraphFetched(
  'directedMovies(defaultSelects).reviews(highScores)'
);
```

You can register new modifiers for a query using the [modifiers](/api/query-builder/other-methods.md#modifiers) query builder method. This also allows you to bind arguments to existing modifiers like this

```js
const people = await Person.query()
  .withGraphFetched('directedMovies(defaultSelects, recent)')
  .modifiers({
    recent: query => query.modify('releasedAfter', 2020)
  });
```

## Usage in joinRelated

```js
const credits = await Person.query()
  .select('people.name', 'directedMovies.title')
  .joinRelated('directedMovies(defaultSelects)');
// [{ name: 'Ada Brook', title: 'The Long Night' }, { name: 'Ada Brook', title: 'Northern Lights' }, ...]
```

```sql
select "people"."name", "directedMovies"."title" from "people" inner join (select "id", "title", "movies"."directorId" from "movies") as "directedMovies" on "directedMovies"."directorId" = "people"."id"
```

The modifier selects from `movies` in a subquery, so a person is joined to one row of each of their movies.

Query builder [modifiers](/api/query-builder/other-methods.md#modifiers) can also be used with `joinRelated` just like with `withGraphFetched` and `withGraphJoined`.

## Other usages

- Relation mappings' [modify](/api/types/#type-relationmapping) properties.

## Modifier best practices

You can refer to column names using strings just like we did in the previous example and you won't run into trouble in most cases. In some cases however modifiers may be used in contexts where it's not clear to which table the column names refer and objection doesn't (and in many cases could not) deduce that information from the query. A query that joins another table with an `id` column is one:

<!-- doc-test: run
// The movies with relations: those of the example schema, with the modifiers above.
Movie = Person.getRelation('directedMovies').relatedModelClass;
-->

<!-- doc-test: throws: ambiguous -->

```js
// Throws on every database: column reference "id" is ambiguous
// select "id", "title" from "movies" inner join "people" as "director" on ...
await Movie.query().joinRelated('director').modify('defaultSelects');
```

If you want to play it safe, and make the modifiers usable in as many situations as possible, you can use the [Model.ref](/api/model/static-methods.md#static-ref) helper to refer to columns. Like this:

```js
class Movie extends Model {
  static tableName = 'movies';

  static modifiers = {
    defaultSelects(query) {
      const { ref } = Movie;
      query.select(ref('id'), ref('title'));
    },

    releasedAfter(query, year) {
      const { ref } = Movie;
      query.where(ref('releaseYear'), '>', year);
    }
  };
}
```

<!-- doc-test: run
// With ref(), the query that threw above works.
Person.getRelation('directedMovies').relatedModelClass.modifiers = Movie.modifiers;
await Person.getRelation('directedMovies').relatedModelClass.query().joinRelated('director').modify('defaultSelects');
-->

When `ref` is used, the modifiers work in joined queries, and also when you have specified an alias for a table in a query: `Movie.query().alias('m').modify('defaultSelects')` selects `"m"."id", "m"."title"`.

## TypeScript

The names and the arguments of named modifiers are checked when the types can know them, which is when `modifiers` is an object without a type annotation, or a getter:

```ts
class Movie extends Model {
  static tableName = 'movies';

  static modifiers = {
    releasedAfter(query: QueryBuilder<Movie>, year: number) {
      query.where(Movie.ref('releaseYear'), '>', year);
    },
  };
}

Movie.query().modify('releasedAfter', 2020);
Movie.query().modify('releasedAfter', '2020'); // Error
Movie.query().modify('releasedAftr'); // Error: Unknown modifier "releasedAftr"
Person.query().withGraphFetched('directedMovies(releasedAftr)'); // Error
```

Modifiers added with [modifiers()](/api/query-builder/other-methods.html#modifiers), or by a modifier the types can't see, aren't known, so names aren't checked after them. Modifier functions are checked in any case: the model of their query builder parameter must match the query, and their other arguments are typed.
