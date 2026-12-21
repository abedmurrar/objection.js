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
