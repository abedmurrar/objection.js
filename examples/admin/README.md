# Admin

An admin list of movies on [Express 5](https://expressjs.com) and MySQL 8.4 with `@abedmurrar/objection` and its two plugins:

- [objection-datatables](https://github.com/abedmurrar/objection-datatables): the server side of a [DataTables](https://datatables.net) table. One call reads the table's request and answers with a page: its order, its search (in the director's name too), and the counts.
- [@abedmurrar/objection-soft-delete](https://github.com/abedmurrar/objection.js/tree/main/packages/objection-soft-delete): a deleted movie or review leaves every list and can be restored. An erased review is gone for real.

The tables are a part of [the schema of the docs](https://abedmurrar.github.io/objection.js/guide/example-schema): movies, the people who direct them, and reviews.

## Run it

You need Node.js 22 or later and Docker.

```sh
cd examples/admin
npm install
cp .env.example .env
npm run db:up        # MySQL 8.4 on port 3319, with a database for the tests
npm run setup        # migrations and seed data
npm run dev          # http://localhost:3000, restarts on changes
```

Open http://localhost:3000 for the table. The page loads DataTables 3 from its CDN, with the files' hashes in `integrity`. Or call the API:

```sh
# -g: the [ ] in the keys are part of the request, not a pattern of curl's
curl -g 'localhost:3000/api/movies?draw=1&start=0&length=5&search[value]=lena&columns[0][data]=title&columns[1][data]=director.name&order[0][column]=0&order[0][dir]=asc'
curl -X DELETE localhost:3000/api/movies/3            # leaves the table
curl -g 'localhost:3000/api/movies/deleted?draw=1&columns[0][data]=title'
curl -X POST localhost:3000/api/movies/3/restore
```

`npm test` runs the tests against the `admin_test` database: it migrates it from scratch and seeds it first. `npm run db:down` stops MySQL and keeps its data.

## Installing the plugins

The plugins import `objection`, so `package.json` installs `@abedmurrar/objection` under that name, and `overrides` makes them use the same copy:

```json
"objection": "npm:@abedmurrar/objection@^5.5.3",
"overrides": { "objection": "$objection" }
```

The app's own code then imports from `'objection'` too. See [Installation](https://abedmurrar.github.io/objection.js/guide/installation).

## The layout

```text
docker-compose.yml       MySQL, and docker/init.sql, which creates the test database
knexfile.js              the connection, used by the knex CLI and the app
migrations/              the schema, with the deletedAt columns
seeds/                   5 directors, 30 movies and some reviews
public/index.html        the page: a DataTables table with delete and restore buttons
src/
  models/Movie.js        both plugins on one class, and the columns a request may read
  models/Review.js       soft deletes
  routes/movies.js       the table, the deleted movies, delete and restore
  routes/reviews.js      hide, restore and erase a review
  app.js, server.js      the Express app, and the server that closes the pool on SIGTERM
  errors.js              objection's and the database's errors as HTTP responses
test/api.test.js         the API against a real database, with the requests that DataTables sends
```

## What it shows

| Where | What |
| --- | --- |
| `src/models/Movie.js` | `dataTable({ ... })(softDelete()(BaseModel))`: the plugins stack, so the table's find leaves the deleted movies out |
| `src/models/Movie.js` | `columns` and `relations` are all a request can read, search and order by: `internalNote` can't be read through the table, even by a request that names it |
| `src/routes/movies.js` | `Movie.query().dataTable(req.query)` for the table, and `onlyDeleted().dataTable(req.query)` for the deleted movies, with Express 5's flat `req.query` keys |
| `src/routes/movies.js` `GET /:id` | The deleted reviews are left out of the movie's `reviews` relation too |
| `src/routes/reviews.js` | `restore()` resolves to the number of rows it restored, so a route answers 404 when there was nothing to restore; `hardDelete()` erases a review for real |
| `public/index.html` | `serverSide: true`, a column of the director that orders the rows, switching the table to the deleted movies with `ajax.url()`, and `DataTable.render.text()` so that a title can't be a script |

Things to know when you build your own:

- **There's no login.** Put these routes behind your own authentication: they delete and restore anything.
- **A soft delete doesn't cascade.** A deleted movie keeps its reviews, and `ON DELETE CASCADE` only runs for real deletes.
- **Raw SQL sees the deleted rows.** Only the models' finds leave them out: `knex('movies')` doesn't.
- **A unique index counts the deleted rows.** See the [soft deletes recipe](https://abedmurrar.github.io/objection.js/recipes/soft-deletes#unique-columns) for indexes that leave them out.

## Configuration

Set in the environment, or in `.env` (see `.env.example`):

| Variable | Default | |
| --- | --- | --- |
| `PORT` | 3000 | |
| `DB_HOST`, `DB_PORT` | 127.0.0.1, 3319 | |
| `DB_USER`, `DB_PASSWORD`, `DB_NAME` | admin, admin, admin | `npm test` uses `TEST_DB_NAME`, or admin_test |
| `DB_POOL_MAX` | 10 | connections in the pool |
| `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` | false | MySQL 8.4's login needs TLS or the server's public key. Only for a database on your own machine; in production, connect over TLS |
