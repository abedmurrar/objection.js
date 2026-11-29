# Join table extra properties

Sometimes when you have a many-to-many relationship, you want to store some properties in the join (pivot) table and still join them with the related objects. In objection, these properties can be defined as `extra` properties of many-to-many relationship.

Let's consider a schema like this:

```js
exports.up = knex => {
  return knex.schema
    .createTable('actors', table => {
      table.increments('id').primary();
      table.string('name');
    })
    .createTable('movies', table => {
      table.increments('id').primary();
      table.string('name');
    })
    .createTable('actors_movies', table => {
      table.integer('actorId').references('actors.id');
      table.integer('movieId').references('movies.id');
      // The actor's character's name in the movie.
      table.string('characterName');
    });
};
```

In this schema, `characterName` is the `extra` property. When we fetch movies for an actor, we want the movie objects to contain the `characterName` in addition to normal movie properties.

You can define your [relationMapping](/api/model/static-properties.html#static-relationmappings) like this:

```js
class Actor extends Model {
  static get relationMappings() {
    return {
      movies: {
        relation: Model.ManyToManyRelation,
        modelClass: Movie,
        join: {
          from: 'actors.id',
          through: {
            from: 'actors_movies.actorId',
            to: 'actors_movies.movieId',
            extra: ['characterName']
          },
          to: 'movies.id'
        }
      }
    };
  }
}
```

You can give a different name for the property in the result by providing an object:

```js
class Actor extends Model {
  static get relationMappings() {
    return {
      movies: {
        relation: Model.ManyToManyRelation,
        modelClass: Movie,
        join: {
          from: 'actors.id',
          through: {
            from: 'actors_movies.actorId',
            to: 'actors_movies.movieId',
            extra: {
              // Here `character` is the name that will appear in the model object
              // and 'characterName' is the name of the column in the db.
              character: 'characterName'
            }
          },
          to: 'movies.id'
        }
      }
    };
  }
}
```

`extra` properties automatically work with all objection operations:

```js
const linda = await Actor.query().findOne({ name: 'Linda Hamilton' });

// Fetch a movie.
const someMovie = await linda.$relatedQuery('movies').first();

console.log(
  "Linda's character's name in the movie",
  someMovie.name,
  'is',
  someMovie.characterName
);

// Insert a movie with a `characterName`.
await linda.$relatedQuery('movies').insert({
  name: 'Terminator',
  characterName: 'Sarah Connor'
});

// Relate an existing movie with a `characterName`.
await linda.$relatedQuery('movies').relate({
  id: 23452,
  characterName: 'Sarah Connor'
});

// Update a movie and change `characterName`
await linda
  .$relatedQuery('movies')
  .patch({ characterName: 'Florence' })
  .where('movies.name', 'Curvature');
```

### How patches with `extra` properties run

A `patch()` or `update()` with `extra` properties writes two tables, and its filters can read columns that it changes in either of them. So it runs several statements:

1. It selects the ids of the related rows that match the filters.
2. It updates their join rows, while the filters still match them. Only the join rows whose related row matches the filters are updated, also when the filters are on the join table.
3. It updates the related rows by their ids, in batches of up to 30000 ids (2000 on SQL Server), to stay below the database's limit of values in one statement.

The statements aren't atomic: if one of them fails, the earlier ones aren't rolled back. Run the query in a [transaction](/guide/transactions.html) if it needs to be.

A patch of only `extra` properties updates the join rows and returns their number.

On MySQL, the only database with a limit in updates, `limit()` and `offset()` pick the related rows in the order of `orderBy()`, which can use the columns of the join table too, and only the join rows of those rows are updated.

```js
// Renames the two movies with the last character names, and sets the
// character name of their join rows.
await linda
  .$relatedQuery('movies')
  .patch({ name: 'Renamed', characterName: 'Florence' })
  .orderBy('actors_movies.characterName', 'desc')
  .limit(2);
```

[asFindQuery](/api/types/#type-statichookarguments) in the static `after` hooks of such a patch finds the updated rows by all their ids in one statement.

`extra` properties also work with [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) [insertGraph](/api/query-builder/mutate-methods.html#insertgraph) and [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph).

In TypeScript, the `extra` columns are added to the type of the related models when the relation mappings are wrapped in `defineRelations()`. See [TypeScript](/fork/typescript.md#relations-inferred-from-relationmappings).
