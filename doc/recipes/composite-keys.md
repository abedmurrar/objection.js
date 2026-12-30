# Composite keys

Composite (compound) keys are fully supported. Just give an array of columns where you would normally give a single column name. Composite primary key can be specified by setting an array of column names to the [idColumn](/api/model/static-properties.html#static-idcolumn) of a model class.

Here's a list of methods that may help working with composite keys:

- [whereComposite](/api/query-builder/find-methods.html#wherecomposite)
- [whereInComposite](/api/query-builder/find-methods.html#whereincomposite)
- [findById](/api/query-builder/find-methods.html#findbyid)
- [findByIds](/api/query-builder/find-methods.html#findbyids)
- [deleteById](/api/query-builder/mutate-methods.html#deletebyid)
- [updateAndFetchById](/api/query-builder/mutate-methods.html#updateandfetchbyid)
- [patchAndFetchById](/api/query-builder/mutate-methods.html#patchandfetchbyid)
- [\$id](/api/model/instance-methods.html#id)

## Examples

Specifying a composite primary key for a model. The `movie_actors` join table of [the example schema](/guide/example-schema) has one, made of the movie and the person:

```js
class MovieActor extends Model {
  static get tableName() {
    return 'movie_actors';
  }

  static get idColumn() {
    return ['movieId', 'personId'];
  }
}
```

Specifying a relation using a composite primary key and a composite foreign key. Here each role has the costumes the actor wore in the movie:

```js
class MovieActor extends Model {
  static get tableName() {
    return 'movie_actors';
  }

  static get idColumn() {
    return ['movieId', 'personId'];
  }

  static get relationMappings() {
    return {
      costumes: {
        relation: Model.HasManyRelation,
        modelClass: Costume,
        join: {
          from: ['movie_actors.movieId', 'movie_actors.personId'],
          to: ['costumes.movieId', 'costumes.personId']
        }
      }
    };
  }
}
```

[findById](/api/query-builder/find-methods.html#findbyid):

```js
// The role of person 2 in movie 1.
await MovieActor.query().findById([1, 2]);
```

[whereComposite](/api/query-builder/find-methods.html#wherecomposite):

```js
await MovieActor.query().whereComposite(['movieId', 'personId'], [1, 2]);
```

[whereInComposite](/api/query-builder/find-methods.html#whereincomposite):

```js
await MovieActor.query().whereInComposite(
  ['movieId', 'personId'],
  [
    [1, 2],
    [1, 3]
  ]
);
```

## A tenant in the foreign keys

In a database with several tenants, the foreign keys often have the tenant too, so that a movie can't belong to a studio of another tenant:

```sql
foreign key (studioId, tenantId) references studios (id, tenantId)
```

[unrelate](/api/query-builder/mutate-methods.md#unrelate) sets both columns to null by default, and the movie loses its tenant with its studio. With a `NOT NULL` `tenantId`, it fails. Name the columns to clear with `setNull`:

<!-- doc-test: skip: the example schema has no tenants -->

```js
class Movie extends Model {
  static tableName = 'movies';

  static relationMappings = () => ({
    studio: {
      relation: Model.BelongsToOneRelation,
      modelClass: Studio,
      join: {
        from: ['movies.studioId', 'movies.tenantId'],
        to: ['studios.id', 'studios.tenantId'],
        setNull: 'movies.studioId'
      }
    }
  });
}

// update movies set studioId = null where movies.id in (1)
await Movie.relatedQuery('studio').for(1).unrelate();
```

`upsertGraph()` clears the same columns when it removes the studio of a movie. The other side of the relation, like the `movies` of a studio, has its own mapping and needs the same `setNull`, with the same column: it's always one of the foreign key.

A foreign key with `on delete set null` does the same as `unrelate()` without `setNull`. PostgreSQL 15 and later take the columns there too: `on delete set null (studioId)`.

Without `setNull`, a column that is part of the id of the row is never cleared. So a model with `idColumn = ['tenantId', 'id']` doesn't need it.

## A tenant in the ids

In a database with several tenants, the id of a row is often its tenant and a number, like `idColumn = ['tenantId', 'id']`. The relations join by both columns then, and a movie can't have a studio of another tenant. So when you relate rows of two tenants, one of them changes its tenant, or nothing is related:

| Call | With rows of two tenants |
| --- | --- |
| [relate](/api/query-builder/mutate-methods.md#relate) of a has-many, has-one or belongs-to-one relation | The row with the foreign key moves to the tenant of the other row, with a new id |
| `relate` of a many-to-many relation whose join table has one `tenantId` for both keys | Throws an error, or a `NotNullViolationError` when a query finds the owner |
| [insertGraph](/api/query-builder/mutate-methods.md#insertgraph) and [upsertGraph](/api/query-builder/mutate-methods.md#upsertgraph) | Throws an error before it writes anything. A new row below its owner, like a new movie in the `movies` of a studio, gets the tenant of the owner |

So take the tenant from the session of the user, also for the ids that the client sends. Then `relate` never finds the rows of another tenant:

<!-- doc-test: skip: the example schema has no tenants -->

```js
const { tenantId } = request.user;
const { studioId, movieId } = request.body;

// With `relate(request.body.movie)`, a client could send `[8, 5]` and take
// movie 5 of tenant 8.
await Studio.relatedQuery('movies')
  .for([[tenantId, studioId]])
  .relate([tenantId, movieId]);
```
