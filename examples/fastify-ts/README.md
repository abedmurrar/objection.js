# Fastify and TypeScript

A typed movie API on [Fastify 5](https://fastify.dev), TypeScript and PostgreSQL 17 with `@abedmurrar/objection`. Node runs the `.ts` files itself, by removing the types, so there's no build step: `tsc` only checks the types.

The tables are a part of [the schema of the docs](https://abedmurrar.github.io/objection.js/guide/example-schema): movies, the people who act in and direct them, and reviews.

## Run it

You need Node.js 22.18 or later (for running `.ts` files) and Docker.

```sh
cd examples/fastify-ts
npm install
cp .env.example .env
npm run db:up        # PostgreSQL 17 on port 5440, with a database for the tests
npm run setup        # migrations and seed data
npm run dev          # http://localhost:3000, restarts on changes
```

```sh
curl 'localhost:3000/movies?genre=Drama&from=2020&pageSize=5'
curl localhost:3000/movies/1
curl -X POST localhost:3000/movies -H 'content-type: application/json' \
  -d '{"title": "Winter Garden", "director": {"id": 3}, "actors": [{"id": 4, "characterName": "Ilse"}]}'
curl -X PATCH localhost:3000/movies/2 -H 'content-type: application/json' -d '{"releaseYear": 2020}'
curl localhost:3000/people/6
```

`npm run typecheck` checks the types. `npm test` runs the tests against the `movies_test` database: it migrates it from scratch and seeds it first. `npm run db:down` stops PostgreSQL and keeps its data.

## The layout

```text
docker-compose.yml       PostgreSQL, and docker/init.sql, which creates the test database
tsconfig.json            only type checks: strict, and only TypeScript that Node can remove
migrations/, seeds/      the schema and the seed data, run by knex as .ts files
bin/                     npm run migrate and npm run seed
src/
  db.ts                  knex and the pool, and the parsers of PostgreSQL's bigint and numeric
  models/                the models, with relations whose types are inferred
  services/              the queries, and the types of their results
  routes/                the Fastify routes and the JSON schemas of their params and query strings
  errors.ts              objection's, the database's and Fastify's errors as HTTP responses
  app.ts, server.ts      the app, and the server that closes the pool on SIGTERM
test/api.test.ts         the API against a real database, through Fastify's inject()
test/types.check.ts      the mistakes the types catch, checked by npm run typecheck
```

## What it shows

**TypeScript**

| Where | What |
| --- | --- |
| `src/models/Movie.ts` | `defineRelations()`: a loaded `director` is a `Person \| null`, the `actors` have `characterName` and `billingOrder`, typed by the join table's model, `MovieActor` |
| `src/models/Movie.ts` | `declare id: number` for the columns: Node removes the line. `id!: number` would become a class field set to `undefined` in every new model |
| `src/models/Movie.ts` | `modifiers` without a type annotation: `modify('sumary')` and `modify('releasedBetween', '2020')` don't compile |
| `src/services/movies.ts` | `Loaded<MovieModel, '[director, actors, reviews]'>` is the result type of `getMovie()`, and `castTo<MovieSummary[]>()` types the columns that the list selects |
| `src/services/people.ts` | `filmography()` takes a person with `directedMovies` and `actedIn` loaded: calling it with a person who doesn't have them doesn't compile |
| `test/types.check.ts` | Each mistake above, and more, as a `@ts-expect-error` that must stay an error |

**PostgreSQL**

| Where | What |
| --- | --- |
| `src/db.ts` | `count()` is a bigint and `avg()` a numeric, which pg returns as strings. Here they're parsed to numbers, so a page's `total` is the number its type says |
| `src/services/movies.ts` `patchMovie()` | `patch().findById().returning('*')`: one `UPDATE ... RETURNING *`, where `patchAndFetchById()` would run an UPDATE and a SELECT. A test counts the statements |
| `src/services/movies.ts` `addReview()` | `insert().returning('*')` gives back the `createdAt` that the database set |
| `src/services/movies.ts` `listMovies()` | `whereILike()` for a title search that ignores case, with the wildcards of LIKE escaped |
| `migrations/` and `listMovies()` | The genre filter, `whereJsonSupersetOf('metadata:genres', ...)`, compares `metadata #> '{genres}'`, so the GIN index is on that expression. An index on the column itself wouldn't be used. See [Indexing PostgreSQL JSONB columns](https://abedmurrar.github.io/objection.js/recipes/indexing-postgresql-jsonb-columns) |
| `seeds/01_movies.ts` | `TRUNCATE ... RESTART IDENTITY`, so the seed data has the same ids on every run |

**Fastify**

| Where | What |
| --- | --- |
| `src/routes/` | The params and the query strings have JSON schemas: Fastify rejects a bad `?pageSize=500` before any SQL, and turns `'7'` into `7`. The bodies are checked by the models' `jsonSchema`; the routes only make sure that they're objects |
| `src/app.ts` | `removeAdditional: false`: Fastify's validator drops the properties that a schema doesn't list, so a misspelled `?pagesize=20` would quietly give the default page size. Here it's a 400 |
| `src/errors.ts` | Fastify types the error of an error handler as `unknown`. `instanceof` narrows it to objection's error classes |

Things to know when you build your own:

- **A relation's `modify` runs in `relatedQuery()` too.** An `orderBy()` in the mapping of `reviews` ends up in the `avg()` subquery of the list, and PostgreSQL rejects it. Order where you load the relation: `getMovie()` uses `modifyGraph()`.
- **A modifier that returns its query needs a return type** when it calls the model's own `Movie.ref()`, or TypeScript reports TS7023. The modifiers here don't return the query.
- **knex has no ESM entry point that Node uses.** Import its default export, `import createKnex from 'knex'`: the named export `knex` isn't there at run time, even though its types have it.
- **There's no login.** Put these routes behind your own authentication.

## Configuration

Set in the environment, or in `.env` (see `.env.example`):

| Variable | Default | |
| --- | --- | --- |
| `PORT` | 3000 | |
| `DB_HOST`, `DB_PORT` | 127.0.0.1, 5440 | |
| `DB_USER`, `DB_PASSWORD`, `DB_NAME` | movies, movies, movies | `npm test` uses `TEST_DB_NAME`, or movies_test |
| `DB_POOL_MAX` | 10 | connections in the pool |
