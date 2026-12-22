# Movie database

A REST API on [Express 5](https://expressjs.com) and MySQL 8.4 with `@abedmurrar/objection`. It uses the schema of the objection docs, [the example schema](https://abedmurrar.github.io/objection.js/guide/example-schema): movies, the people who act in, direct and produce them, their studios, reviews and posters, and the agencies that represent the people. So a query from the docs runs here as it's written.

## Run it

You need Node.js 22 or later and Docker.

```sh
cd examples/movies
npm install
cp .env.example .env
npm run db:up        # MySQL 8.4 on port 3316, with a database for the tests
npm run setup        # migrations and seed data
npm run dev          # http://localhost:3000, restarts on changes
```

Then try it:

```sh
curl 'localhost:3000/movies?actor=lena'
curl localhost:3000/movies/1
curl 'localhost:3000/movies/top?minReviews=2'
curl -X POST localhost:3000/movies -H 'content-type: application/json' \
  -d '{"title":"Salt Roads","releaseYear":2025,"director":{"id":2},"actors":[{"id":5,"characterName":"Noor","billingOrder":1}]}'
```

`npm test` runs the tests against the `movies_test` database: it migrates it from scratch and seeds it first. `npm run db:down` stops MySQL and keeps its data.

## The layout

```text
docker-compose.yml       MySQL, and docker/init.sql, which creates the test database
knexfile.js              the connection, used by the knex CLI and the app
migrations/              the schema
seeds/                   made-up movies, people and reviews, inserted as graphs
src/
  config.js              settings from the environment and .env
  db.js                  the knex instance and its pool, shared by every model
  app.js                 the Express app, without a server, for the tests
  server.js              starts it, and shuts down cleanly on SIGTERM
  errors.js              objection's and the database's errors as HTTP responses
  models/                one model per file, with its schema, relations and modifiers
  services/              the queries: what the app does with the data
  routes/                HTTP only: reads the request, calls a service
test/api.test.js         the API against a real database, with node:test
```

## What it shows

| Where | What |
| --- | --- |
| `src/models/BaseModel.js` | `modelPaths`, so a relation names its model by file name (`modelClass: 'Movie'`) and the model files don't require each other |
| `src/models/*.js` | JSON schemas, JSON columns (`awards`, `contact`, `metadata`), every kind of relation, the join table's extra columns (`characterName`, `billingOrder`, `credit`), a relation `modify`, named modifiers, a `$beforeUpdate()` hook |
| `services/movies.js` `listMovies` | `page()`, modifiers with arguments, a correlated subquery for the average score (`relatedQuery()` in a `select()`), `whereExists()` with a relation query, a `LIKE` whose wildcards are escaped |
| `services/movies.js` `getMovie` | `withGraphFetched()` of six relations with modifiers, and `throwIfNotFound()` |
| `services/movies.js` `createMovie` | `insertGraph()` in a transaction, with `allowGraph()` to limit what a client can write and `relate` for the people and studios given by id |
| `services/movies.js` `replaceCast` | `upsertGraph()` that relates, unrelates and updates the extra columns of a many-to-many relation without changing the people |
| `services/movies.js` `topRated` | `joinRelated()` with `groupBy()` and `having()` |
| `services/people.js` | a `HasOneThroughRelation`, a self-referencing relation (mentors), and selecting the join table's columns by name |
| `seeds/01_movies.js` | `insertGraph()` with `#id` and `#ref` |
| `src/errors.js` | `ValidationError`, `NotFoundError`, `UniqueViolationError`, `ForeignKeyViolationError` and the others as 400, 404, 409 and 422 |

Two things to know when you write your own:

- **A many-to-many query with a `select()` of its own leaves out the join table's columns.** Without a select, `movie.$relatedQuery('actors')` returns each actor's `characterName` and `billingOrder`. With `select('people.id', 'people.name')`, it doesn't: select them by name, like `'movie_actors.characterName'`. That's why the cast of a movie is loaded without the `summary` modifier.
- **In a relation's subquery, the table is aliased by the relation's name.** `Movie.relatedQuery('actors')` inside `whereExists()` is `people as actors`, so `where('people.name', ...)` fails there. The modifiers use `ref('name').model(Person)`, which reads the alias when the query is built.

## Configuration

Set in the environment, or in `.env` (see `.env.example`):

| Variable | Default | |
| --- | --- | --- |
| `PORT` | 3000 | |
| `DB_HOST`, `DB_PORT` | 127.0.0.1, 3316 | |
| `DB_USER`, `DB_PASSWORD`, `DB_NAME` | movies, movies, movies | `npm test` uses `TEST_DB_NAME`, or movies_test |
| `DB_POOL_MAX` | 10 | connections in the pool |
| `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` | false | MySQL 8.4's login needs TLS or the server's public key. Only for a database on your own machine; in production, connect over TLS |
