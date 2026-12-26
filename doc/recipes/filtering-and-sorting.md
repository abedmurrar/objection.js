# Filtering and sorting from a request

A list endpoint like `GET /movies?after=2020&sort=-releaseYear&include=reviews` lets the client choose what it gets. The values are safe, since objection binds them. The names aren't: a column, a sort order or a relation from the request must come from a list that you wrote. [What is bound and what is SQL](/recipes/values-and-structure.md) lists what each kind of argument becomes. The examples use the [example schema](/guide/example-schema.md).

## A list of what's allowed

Map each filter to a function that adds it to the query:

```js
const { ValidationError } = require('objection');

const filters = {
  title: (query, value) => query.whereILike('movies.title', `%${escapeLike(value)}%`),
  after: (query, value) => query.where('movies.releaseYear', '>', toInteger('after', value)),
  studio: (query, value) => query.where('movies.studioId', toInteger('studio', value)),
  // A condition on a relation: exists() doesn't repeat a movie, as a join would.
  actor: (query, value) =>
    query.whereExists(Movie.relatedQuery('actors').where('name', String(value))),
  genre: (query, value) => query.whereJsonSupersetOf('movies.metadata:genres', [String(value)]),
};

const sorts = {
  title: 'movies.title',
  releaseYear: 'movies.releaseYear',
};

function badRequest(message) {
  return new ValidationError({ type: 'InvalidQuery', message, statusCode: 400 });
}

function toInteger(name, value) {
  // Only digits: Number('') is 0, and Number('1e3') is 1000.
  if (typeof value !== 'string' || !/^\d{1,9}$/.test(value)) {
    throw badRequest(`${name} must be a whole number`);
  }

  return Number(value);
}

// % and _ are wildcards in LIKE.
function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, '\\$&');
}
```

Then build the query from the parameters:

::: code-group

```js [String]
function listMovies(params) {
  const query = Movie.query();

  for (const [name, add] of Object.entries(filters)) {
    if (params[name] !== undefined) {
      add(query, params[name]);
    }
  }

  // sort=title,-releaseYear: by title, then the newest first.
  for (const part of params.sort ? String(params.sort).split(',') : []) {
    const descending = part.startsWith('-');
    const name = descending ? part.slice(1) : part;

    if (!Object.hasOwn(sorts, name)) {
      throw badRequest(`can't sort by ${name}`);
    }

    query.orderBy(sorts[name], descending ? 'desc' : 'asc');
  }

  // Rows that sort the same need an order too, or pages can repeat them.
  query.orderBy('movies.id');

  if (params.include) {
    query.allowGraph('[actors, director, reviews]').withGraphFetched(String(params.include));
  }

  const page = params.page === undefined ? 0 : toInteger('page', params.page);
  const pageSize = params.pageSize === undefined ? 20 : toInteger('pageSize', params.pageSize);

  return query.page(page, Math.min(Math.max(pageSize, 1), 100));
}
```

```js [Object]
function listMovies(params) {
  const query = Movie.query();

  for (const [name, add] of Object.entries(filters)) {
    if (params[name] !== undefined) {
      add(query, params[name]);
    }
  }

  // sort=title,-releaseYear: by title, then the newest first.
  for (const part of params.sort ? String(params.sort).split(',') : []) {
    const descending = part.startsWith('-');
    const name = descending ? part.slice(1) : part;

    if (!Object.hasOwn(sorts, name)) {
      throw badRequest(`can't sort by ${name}`);
    }

    query.orderBy(sorts[name], descending ? 'desc' : 'asc');
  }

  // Rows that sort the same need an order too, or pages can repeat them.
  query.orderBy('movies.id');

  if (params.include) {
    query
      .allowGraph({ actors: true, director: true, reviews: true })
      .withGraphFetched(String(params.include));
  }

  const page = params.page === undefined ? 0 : toInteger('page', params.page);
  const pageSize = params.pageSize === undefined ? 20 : toInteger('pageSize', params.pageSize);

  return query.page(page, Math.min(Math.max(pageSize, 1), 100));
}
```

:::

```js
const { results, total } = await listMovies({
  after: '2018',
  sort: '-releaseYear',
  include: 'reviews',
  pageSize: '2',
});

console.log(total, results.map((movie) => movie.title)); // 3 [ 'The Long Night', 'Paper Moons' ]
```

<!-- doc-test: run
if (total !== 3 || results.length !== 2 || results[0].title !== 'The Long Night' || results[0].reviews.length !== 2) {
  throw new Error('the list of movies is wrong');
}
const names = async (params) => (await listMovies(params)).results.map((it) => it.id).join();
if ((await names({ actor: 'Sam Reed' })) !== '1,3') throw new Error('actor');
if ((await names({ title: 'NIGHT', studio: '1' })) !== '1') throw new Error('title');
if ((await names({ title: '%' })) !== '') throw new Error('escape');
-->

In an Express route, that's `res.send(await listMovies(req.query))`.

## Why each part is there

- **Sort columns come from `sorts`.** objection quotes a name from the request, so it isn't an SQL injection, but it would let a client sort by any column, and learn about the ones it can't see. `Object.hasOwn()` keeps names like `constructor` out.
- **`allowGraph()` limits the relations.** Without it, a client can load any relation, as deep as it likes.
- **The page size has a maximum.** Otherwise `pageSize=1000000` reads the table.
- **Values are converted.** Express parses `?after[x]=1` into an object, and `?after=1&after=2` into an array. `toInteger()` rejects both, and `String()` makes text of them.

What the client got wrong throws a `ValidationError` with the status code 400:

```js
for (const params of [{ sort: 'password' }, { after: 'soon' }]) {
  try {
    await listMovies(params);
  } catch (err) {
    console.log(err.statusCode, err.message);
    // 400 can't sort by password
    // 400 after must be a whole number
  }
}

// `*` is every relation, and the relations of those.
for (const include of ['director.mentor', '*']) {
  try {
    await listMovies({ include });
  } catch (err) {
    console.log(err.type); // UnallowedRelation
  }
}
```

<!-- doc-test: run
for (const include of ['director.mentor', '*']) {
  await require('node:assert/strict').rejects(async () => listMovies({ include }), {
    type: 'UnallowedRelation',
  });
}
-->

## Differences between databases

- The `genre` filter reads a JSON column with [whereJsonSupersetOf()](/api/query-builder/find-methods.html#wherejsonsupersetof), on Postgres, MySQL and MariaDB. SQLite doesn't have it, and objection throws.
- SQLite has no default escape character for `LIKE`, so a search for `100%` finds nothing there.
- A search that starts with `%` can't use a normal index. For large tables, look at the full-text search of your database.

<!-- doc-test: only postgres mysql -->

```js
const dramas = await listMovies({ genre: 'drama' });
console.log(dramas.total); // 2
```

## Hide the columns too

`listMovies()` sends every column of the movies, and of what `include` loads, like the `contact` of an actor. Choose the columns with `select()`, and with a [modifier](/recipes/modifiers.md) for each relation:

::: code-group

```js [String]
const movies = await Movie.query()
  .select('id', 'title')
  .withGraphFetched('actors(publicColumns)')
  .modifiers({ publicColumns: (query) => query.select('people.id', 'people.name') });

console.log(movies[0].actors[0].contact); // undefined
```

```js [Object]
const movies = await Movie.query()
  .select('id', 'title')
  .withGraphFetched({ actors: { $modify: 'publicColumns' } })
  .modifiers({ publicColumns: (query) => query.select('people.id', 'people.name') });

console.log(movies[0].actors[0].contact); // undefined
```

```js [Function]
const selectIdAndName = (query) => query.select('people.id', 'people.name');

const movies = await Movie.query()
  .select('id', 'title')
  .withGraphFetched({ actors: { $modify: selectIdAndName } });

console.log(movies[0].actors[0].contact); // undefined
```

:::

## Related recipes

- [Paging](/recipes/paging.md): `cursorPage()` for infinite scrolling, without a count
- [Testing](/recipes/testing-sql.md): check the filters without a database
- [Error handling](/recipes/error-handling.md): turn the errors into responses
