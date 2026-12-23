# Tenants

A movie catalog for many cinemas on [Express 5](https://expressjs.com) and MySQL 8.4 with `@abedmurrar/objection`. Each cinema, a tenant, has a database of its own, and each request runs on the database of the tenant whose API key it carries. The models are bound to that database with [`bindKnex()`](https://abedmurrar.github.io/objection.js/api/model/static-methods#static-bindknex). The tables are a part of [the schema of the docs](https://abedmurrar.github.io/objection.js/guide/example-schema): movies, people, the actors of each movie and reviews.

For tenants that share tables, with a `tenantId` column in each, see [named filters](https://abedmurrar.github.io/objection.js/recipes/named-filters) instead.

## Run it

You need Node.js 22 or later and Docker.

```sh
cd examples/tenants
npm install
cp .env.example .env
npm run db:up        # MySQL 8.4 on port 3317, with a database for the tests
npm run migrate      # the control database, and every tenant's database
npm run dev          # http://localhost:3000, restarts on changes
```

Then create a tenant with the `ADMIN_TOKEN` of `.env`, and use its API key:

```sh
curl -X POST localhost:3000/tenants -H 'authorization: Bearer change-me-to-a-long-random-value' \
  -H 'content-type: application/json' -d '{"slug":"north","name":"North Cinema"}'
# {"slug":"north","name":"North Cinema","databaseName":"tenant_north","id":1,"apiKey":"6Jh0Y1Vf..."}

curl -X POST localhost:3000/movies -H 'authorization: Bearer 6Jh0Y1Vf...' -H 'content-type: application/json' \
  -d '{"title":"Salt Roads","releaseYear":2025,"actors":[{"name":"Noor Haddad","characterName":"Ines"}]}'
curl localhost:3000/movies -H 'authorization: Bearer 6Jh0Y1Vf...'
curl localhost:3000/tenants -H 'authorization: Bearer change-me-to-a-long-random-value'
```

`npm test` runs the tests against the `tenants_test` control database and `test_tenant_` databases for the tenants, which it drops first. `npm run db:down` stops MySQL and keeps its data.

## The layout

```text
docker-compose.yml       MySQL, and docker/init.sql: the test database, and the
                         right to create the databases of the tenants
migrations/control/      the control database: the tenants and their API keys
migrations/tenant/       the schema of each tenant's database
scripts/migrate.js       migrates the control database, then every tenant's
src/
  config.js              settings from the environment and .env
  db.js                  the knex instance of the control database, and one
                         for each tenant's database, made on its first request
  auth.js                the admin token, and the API key that picks the tenant
  app.js                 the Express app, without a server, for the tests
  server.js              starts it, and closes every pool on SIGTERM
  errors.js              objection's and the database's errors as HTTP responses
  models/                Tenant in the control database; Movie, Person and
                         Review in each tenant's, bound by bindModels()
  services/tenants.js    creates a tenant: its row, its database, its tables
  services/movies.js     the queries, on the models of the request's tenant
  routes/                HTTP only: reads the request, calls a service
test/api.test.js         the API against a real database, with node:test
```

## What it shows

| Where | What |
| --- | --- |
| `src/auth.js` `requireTenant` | The tenant comes from its API key, which the server checks, never from a value the client chooses. The request gets its models as `req.models`, bound to the tenant's database |
| `src/models/index.js` `bindModels` | `bindKnex()` makes a subclass once for each model and knex instance, and returns the same one after that. A bound model's relations load from the same database |
| `src/models/TenantModel.js` | The tenant models have no knex instance of their own, so a query through the unbound classes throws instead of reading another tenant's rows |
| `src/db.js` `tenantKnex` | One pool for each tenant, with `min: 0`: a tenant without requests holds no connection |
| `src/services/tenants.js` `createTenant` | `CREATE DATABASE` with the name quoted by `??`, the slug checked by the model's JSON schema first, and the tenant's migrations run on its knex instance. A failure removes what the call made, and only that |
| `src/services/tenants.js` `listTenants` | Bound models outside of a request: a count in each tenant's database |
| `src/services/movies.js` `createMovie` | `Movie.transaction()` of a bound class runs on the tenant's database, with `insertGraph()` and `relate` |
| `scripts/migrate.js` | Migrations for every tenant, one database at a time |

Things to know when you build your own:

- **A pool for each tenant.** Each tenant's knex instance has its own pool, so the connections to MySQL add up: `TENANT_POOL_MAX` times the tenants that are busy at the same time, plus the control database's pool. Keep `max_connections` of the server above that. With thousands of tenants that are all busy, a database per tenant may be the wrong design: tenants in shared tables need one pool.
- **Migrations run once for each database.** Plan for a migration that fails on one tenant after it ran on others: `npm run migrate` stops at the first failure, and the next run carries on from where each database is.
- **The database user can create databases.** `docker/init.sql` allows it only for names that start with the prefix. The app checks each slug with a pattern before it goes into a name, and quotes the name too.

## Configuration

Set in the environment, or in `.env` (see `.env.example`):

| Variable | Default | |
| --- | --- | --- |
| `PORT` | 3000 | |
| `ADMIN_TOKEN` | none | The token of the `/tenants` routes. Without it, they refuse every request |
| `DB_HOST`, `DB_PORT` | 127.0.0.1, 3317 | |
| `DB_USER`, `DB_PASSWORD`, `DB_NAME` | tenants, tenants, tenants | The control database. `npm test` uses `TEST_DB_NAME`, or tenants_test |
| `TENANT_DB_PREFIX` | tenant_ | The start of each tenant's database name. `npm test` uses test_tenant_ |
| `DB_POOL_MAX`, `TENANT_POOL_MAX` | 5, 2 | Connections in the pool of the control database, and of each tenant's database |
| `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` | false | MySQL 8.4's login needs TLS or the server's public key. Only for a database on your own machine; in production, connect over TLS |
