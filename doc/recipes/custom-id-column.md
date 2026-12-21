# Custom id column

Name of the identifier column can be changed by setting the static [idColumn](/api/model/static-properties.html#static-idcolumn) property of a model class. Composite key can be defined by using an array of column names.

```js
class Movie extends Model {
  static get idColumn() {
    return 'movie_id';
  }
}
```

Composite key:

```js
class MovieActor extends Model {
  static get idColumn() {
    return ['movieId', 'personId'];
  }
}
```
