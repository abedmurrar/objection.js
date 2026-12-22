# Join table extra properties

Sometimes when you have a many-to-many relationship, you want to store some properties in the join (pivot) table and still join them with the related objects. In objection, these properties can be defined as `extra` properties of many-to-many relationship.

In the [example schema](/guide/example-schema.md), the join table of actors and movies has two such columns:

<!-- doc-test: skip: the example schema has this table -->

```js
await knex.schema.createTable('movie_actors', (table) => {
  table.integer('movieId').unsigned().notNullable();
  table.integer('personId').unsigned().notNullable();
  // The actor's character in the movie, and their place in the credits.
  table.string('characterName');
  table.integer('billingOrder');
  table.primary(['movieId', 'personId']);
});
```

When we fetch the movies of an actor, we want the movie objects to have the `characterName` and the `billingOrder` next to the columns of the movie. List them in the `extra` of the [relationMapping](/api/model/static-properties.html#static-relationmappings):

```js
class Person extends Model {
  static tableName = 'people';

  static relationMappings = () => ({
    actedIn: {
      relation: Model.ManyToManyRelation,
      modelClass: Movie,
      join: {
        from: 'people.id',
        through: {
          from: 'movie_actors.personId',
          to: 'movie_actors.movieId',
          extra: ['characterName', 'billingOrder']
        },
        to: 'movies.id'
      }
    }
  });
}
```

You can give a property a different name than its column with an object:

<!-- doc-test: run
const PersonWithExtras = Person;
-->

```js
class Person extends Model {
  static tableName = 'people';

  static relationMappings = () => ({
    actedIn: {
      relation: Model.ManyToManyRelation,
      modelClass: Movie,
      join: {
        from: 'people.id',
        through: {
          from: 'movie_actors.personId',
          to: 'movie_actors.movieId',
          extra: {
            // `character` is the property of the movie objects, and
            // `characterName` the column of the join table.
            character: 'characterName'
          }
        },
        to: 'movies.id'
      }
    }
  });
}
```

<!-- doc-test: run
// The next examples use the extras of the first model.
Person = PersonWithExtras;
-->

`extra` properties work with every objection operation:

```js
const sam = await Person.query().findOne({ name: 'Sam Reed' });

// Fetch a movie.
const movie = await sam.$relatedQuery('actedIn').orderBy('title').first();
console.log(`Sam plays ${movie.characterName} in ${movie.title}`);

// Insert a movie with a `characterName`: the movie goes to `movies`, the
// character name to the join row.
await sam.$relatedQuery('actedIn').insert({
  title: 'Quiet Harbor',
  characterName: 'Theo'
});

// Relate an existing movie with a `characterName`.
await sam.$relatedQuery('actedIn').relate({
  id: 2,
  characterName: 'Jonah',
  billingOrder: 3
});

// Change the `characterName` of a movie.
await sam
  .$relatedQuery('actedIn')
  .patch({ characterName: 'Benjamin' })
  .where('movies.title', 'Paper Moons');
```

### How patches with `extra` properties run

A `patch()` or `update()` with `extra` properties writes two tables, and its filters can read columns that it changes in either of them. So it runs several statements:

1. It selects the ids of the related rows that match the filters.
2. It updates their join rows, while the filters still match them. Only the join rows whose related row matches the filters are updated, also when the filters are on the join table.
3. It updates the related rows by their ids, in batches of up to 30000 ids (2000 on SQL Server), to stay below the database's limit of values in one statement.

The statements aren't atomic: if one of them fails, the earlier ones aren't rolled back. Run the query in a [transaction](/guide/transactions.html) if it needs to be.

A patch of only `extra` properties updates the join rows and returns their number.

`limit()` and `offset()` pick the related rows in the order of `orderBy()`, which can use the columns of the join table too, and only the join rows of those rows are updated.

```js
// Retitles the two movies with the last character names, and sets the
// character name of their join rows.
await sam
  .$relatedQuery('actedIn')
  .patch({ title: 'Retitled', characterName: 'Unknown' })
  .orderBy('movie_actors.characterName', 'desc')
  .limit(2);
```

[asFindQuery](/api/types/#type-statichookarguments) in the static `after` hooks of such a patch finds the updated rows by all their ids in one statement.

`extra` properties also work with [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) [insertGraph](/api/query-builder/mutate-methods.html#insertgraph) and [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph).

### Picking the columns

A query that picks its columns with `select()`, like a modifier of `withGraphFetched()` or `withGraphJoined()`, gets only those columns, and no `extra` properties unless it selects them. Select them by their column names, with or without the join table:

```js
const movie = await Movie.query()
  .findById(1)
  .withGraphJoined('actors(namesAndCharacters)')
  .modifiers({
    namesAndCharacters: (query) =>
      query.select('people.id', 'people.name', 'movie_actors.characterName')
  });

console.log(movie.actors[0].characterName);
```

`withGraphJoined()` selects such columns from the join table, which it joins outside the subquery of the modifier. An `extra` property with another name than its column is selected as `'movie_actors.characterName as character'`.

In TypeScript, the `extra` columns are added to the type of the related models when the relation mappings are wrapped in `defineRelations()`. See [TypeScript](/fork/typescript.md#relations-inferred-from-relationmappings).
