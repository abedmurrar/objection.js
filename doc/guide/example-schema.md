# The example schema

The examples in these docs use one schema: movies, the people who act in, direct and produce them, their studios, reviews and posters, and the agencies that represent the people. It has one relation of each type that objection has, JSON columns, a composite key and a relation from a table to itself.

To run it, [`examples/movies`](https://github.com/abedmurrar/objection.js/tree/main/examples/movies) is a REST API on Express 5 and MySQL with this schema: migrations, seed data, one model per file, and tests. Start it with `npm run db:up && npm run setup && npm run dev`, see its README.

The migration and the models below are the file [`doc/examples/movies.js`](https://github.com/abedmurrar/objection.js/blob/main/doc/examples/movies.js), and a test runs them on SQLite, MySQL and PostgreSQL, so they work as shown. The file imports `'@abedmurrar/objection'`, the package's name, because the test loads it from this repository; the other examples import `'objection'`, see [Installation](/guide/#installation).

## Tables

One `people` table holds the actors, the directors and the producers: the same person can act in one movie and direct another. The relations below tell the roles apart.

| Table | Columns |
| --- | --- |
| `people` | `id`, `name`, `birthDate`, `mentorId` (a person), `awards` (JSON array), `contact` (JSON object with `email` and `phone`) |
| `studios` | `id`, `name`, `country` |
| `movies` | `id`, `title`, `releaseYear`, `runtimeMinutes`, `studioId`, `directorId` (a person), `metadata` (JSON object with `budget`, `boxOffice` and `genres`, and any other keys, like `language`) |
| `movie_actors` | `movieId` and `personId`, together the primary key, `characterName`, `billingOrder` |
| `movie_producers` | `movieId` and `personId`, together the primary key, `credit` (`'producer'` or `'executive producer'`) |
| `reviews` | `id`, `movieId`, `score` (1 to 10), `body`, `createdAt`, `updatedAt` |
| `posters` | `id`, `movieId` (unique), `url` |
| `agencies` | `id`, `name` |
| `representations` | `personId` (unique), `agencyId` |

The JSON columns are `jsonb` on PostgreSQL, which [JSON queries](/recipes/json-queries) and partial JSON updates need, and `json` on MySQL and MariaDB.

## Relations

| Relation | Type | Through |
| --- | --- | --- |
| `Movie.director`, and `Person.directedMovies` back | `BelongsToOneRelation`, `HasManyRelation` | `movies.directorId` |
| `Movie.actors`, and `Person.actedIn` back | `ManyToManyRelation`, with `characterName` and `billingOrder` from the join table | `movie_actors` |
| `Movie.producers`, and `Person.producedMovies` back | `ManyToManyRelation`, with `credit` from the join table | `movie_producers` |
| `Movie.studio`, and `Studio.movies` back | `BelongsToOneRelation`, `HasManyRelation` | `movies.studioId` |
| `Movie.reviews`, and `Review.movie` back | `HasManyRelation`, `BelongsToOneRelation` | `reviews.movieId` |
| `Movie.poster` | `HasOneRelation` | `posters.movieId` |
| `Person.agency` | `HasOneThroughRelation` | `representations` |
| `Person.mentor`, and `Person.mentees` back | `BelongsToOneRelation`, `HasManyRelation`, to the same table | `people.mentorId` |

`Person.mentees` lets a graph go down any number of levels, like `withGraphFetched('mentees.^')`. Since `actors` and `director` both join `people`, `withGraphJoined('[actors, director]')` joins it twice, under the aliases `actors` and `director`.

## Migration

<<< @/examples/movies.js#migration

## Models

<<< @/examples/movies.js#models

Bind the models to a knex instance once, before the first query:

```js
const Knex = require('knex');
const { Model } = require('objection');

const knex = Knex({
  client: 'mysql2',
  connection: { host: '127.0.0.1', user: 'root', database: 'movies' },
});

Model.knex(knex);
```

## A movie with everything

One `insertGraph()` writes a movie with each of its relations. The `#id` and `#ref` make the director the mentor of the first actor:

::: code-group

```js [String]
const movie = await Movie.query().insertGraph(
  {
    title: 'The Long Night',
    releaseYear: 2024,
    runtimeMinutes: 128,
    metadata: { budget: 40000000, genres: ['drama', 'thriller'] },
    studio: { name: 'North Pictures', country: 'Canada' },
    director: {
      '#id': 'director',
      name: 'Ada Brook',
      awards: ['Best Director'],
      agency: { name: 'Bright Talent' },
    },
    actors: [
      { name: 'Sam Reed', characterName: 'Jonah', billingOrder: 1, mentor: { '#ref': 'director' } },
      { name: 'Lia Park', characterName: 'Mara', billingOrder: 2 },
    ],
    producers: [{ name: 'Omar Hale', credit: 'executive producer' }],
    reviews: [{ score: 9, body: 'Gripping.' }],
    poster: { url: 'https://example.com/long-night.jpg' },
  },
  { allowRefs: true },
);

const found = await Movie.query()
  .findById(movie.id)
  .withGraphFetched('[director.agency, actors, producers, studio, reviews, poster]');
```

```js [Object]
const movie = await Movie.query().insertGraph(
  {
    title: 'The Long Night',
    releaseYear: 2024,
    runtimeMinutes: 128,
    metadata: { budget: 40000000, genres: ['drama', 'thriller'] },
    studio: { name: 'North Pictures', country: 'Canada' },
    director: {
      '#id': 'director',
      name: 'Ada Brook',
      awards: ['Best Director'],
      agency: { name: 'Bright Talent' },
    },
    actors: [
      { name: 'Sam Reed', characterName: 'Jonah', billingOrder: 1, mentor: { '#ref': 'director' } },
      { name: 'Lia Park', characterName: 'Mara', billingOrder: 2 },
    ],
    producers: [{ name: 'Omar Hale', credit: 'executive producer' }],
    reviews: [{ score: 9, body: 'Gripping.' }],
    poster: { url: 'https://example.com/long-night.jpg' },
  },
  { allowRefs: true },
);

const found = await Movie.query()
  .findById(movie.id)
  .withGraphFetched({
    director: { agency: true },
    actors: true,
    producers: true,
    studio: true,
    reviews: true,
    poster: true,
  });
```

:::
