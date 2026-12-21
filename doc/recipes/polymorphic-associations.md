# Polymorphic associations

A polymorphic association is a relation whose rows can belong to rows of several tables. Let's add photos to the [example schema](/guide/example-schema.md): a photo shows a movie or a person, so one `photos` table has the id of the row in `subjectId` and its table in `subjectType`.

```js
await knex.schema.createTable('photos', (table) => {
  table.increments('id').primary();
  table.string('subjectType').notNullable();
  table.integer('subjectId').unsigned().notNullable();
  table.string('url').notNullable();
  table.index(['subjectType', 'subjectId']);
});
```

Each model gets a `HasManyRelation` to the photos, with a `filter` that only finds the photos of its type and a `beforeInsert` that sets the type of the photos it inserts:

```js
class Photo extends Model {
  static tableName = 'photos';
}

class PhotoMovie extends Movie {
  static relationMappings = () => ({
    ...Movie.relationMappings(),
    photos: {
      relation: Model.HasManyRelation,
      modelClass: Photo,
      filter: (query) => query.where('subjectType', 'movie'),
      beforeInsert: (photo) => {
        photo.subjectType = 'movie';
      },
      join: { from: 'movies.id', to: 'photos.subjectId' }
    }
  });
}

class PhotoPerson extends Person {
  static relationMappings = () => ({
    ...Person.relationMappings(),
    photos: {
      relation: Model.HasManyRelation,
      modelClass: Photo,
      filter: (query) => query.where('subjectType', 'person'),
      beforeInsert: (photo) => {
        photo.subjectType = 'person';
      },
      join: { from: 'people.id', to: 'photos.subjectId' }
    }
  });
}
```

Movie 1 and person 1 have the same id, but each finds only its own photos:

::: code-group

```js [String]
await PhotoMovie.relatedQuery('photos').for(1).insert({ url: 'https://example.com/long-night.jpg' });
await PhotoPerson.relatedQuery('photos').for(1).insert({ url: 'https://example.com/ada.jpg' });

const movie = await PhotoMovie.query().findById(1).withGraphFetched('photos');
console.log(movie.photos.map((photo) => photo.url));
```

```js [Object]
await PhotoMovie.relatedQuery('photos').for(1).insert({ url: 'https://example.com/long-night.jpg' });
await PhotoPerson.relatedQuery('photos').for(1).insert({ url: 'https://example.com/ada.jpg' });

const movie = await PhotoMovie.query().findById(1).withGraphFetched({ photos: true });
console.log(movie.photos.map((photo) => photo.url));
```

:::

The filter is a where clause of every query of the relation, `"subjectType" = 'movie'`. The conditions of your own query are wrapped in parentheses apart from it, so an `orWhere()` can't match the photos of people:

```js
// select "photos".* from "photos"
// where "photos"."subjectId" in (1) and "subjectType" = 'movie'
// and ("url" like '%night%' or "url" like '%ada%')
const photos = await PhotoMovie.relatedQuery('photos')
  .for(1)
  .where('url', 'like', '%night%')
  .orWhere('url', 'like', '%ada%');
```

See [Breaking changes](/fork/breaking-changes.md#orwhere-no-longer-escapes-the-conditions-objection-adds).

A polymorphic association has no foreign key, so the database doesn't check that a photo's subject exists, and deleting a movie leaves its photos behind. Avoid it where you can: the _exclusive arc_ pattern, a nullable foreign key column for each table (`movieId`, `personId`) with a check that exactly one is set, keeps the foreign keys. It's discussed in [Vincit/objection.js#19](https://github.com/Vincit/objection.js/issues/19#issuecomment-291621442).
