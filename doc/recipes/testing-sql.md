# Testing the SQL of a query

A query that builds its where clauses from options, like a search with filters, is easy to get subtly wrong. Its SQL can be tested without a database: [toKnexQuery()](/api/query-builder/other-methods.html#toknexquery) builds the knex query, and knex's `toSQL()` compiles it. The examples use the [example schema](/guide/example-schema.md).

## Without a database

knex compiles SQL without connecting, so a knex instance with only a `client` is enough for a unit test:

```js
const assert = require('node:assert');
const Knex = require('knex');

const pg = Knex({ client: 'pg' });

function searchMovies(filters) {
  const query = Movie.query(pg).select('id', 'title');

  if (filters.title) {
    query.where('title', 'like', `%${filters.title}%`);
  }

  if (filters.after) {
    query.where('releaseYear', '>', filters.after);
  }

  return query.orderBy('id');
}

const { sql, bindings } = searchMovies({ title: 'Night', after: 2020 }).toKnexQuery().toSQL();

assert.strictEqual(
  sql,
  'select "id", "title" from "movies" where "title" like ? and "releaseYear" > ? order by "id" asc',
);
assert.deepStrictEqual(bindings, ['%Night%', 2020]);
```

`toSQL()` gives the SQL with `?` where each value goes, and the values in `bindings`. Test both: the values are where the bugs of a filter usually are, and a value in the SQL text instead of the bindings would be an injection hole. `toSQL().toNative()` gives the SQL as the driver gets it, with `$1` on Postgres.

## Not toString()

`toKnexQuery().toString()` puts the values into the SQL. Use it to read a query in a log, never to run one, and don't compare it in tests where a value could hide a missing binding:

```js
console.log(searchMovies({ title: 'Night' }).toKnexQuery().toString());
// select "id", "title" from "movies" where "title" like '%Night%' order by "id" asc
```

## Queries that toKnexQuery() doesn't show

`toKnexQuery()` gives the main query only. `withGraphFetched()` runs one more query for each relation, after the main one, which needs a database. And `withGraphJoined()` needs the columns of the tables, which objection reads from the database once: call `toKnexQuery()` on it after [initialize()](/api/objection/#initialize), or after one query of it has run.

To see every query that a test runs on a real database, listen to knex's `query` event:

```js
const queries = [];
knex.on('query', (query) => queries.push(query.sql));

await Movie.query().findById(1).withGraphFetched('reviews');

console.log(queries.length); // 2: the movie, then its reviews
```

Or subscribe to objection's [tracing](/recipes/tracing.md) channel, which also tells the model and the relation of each query.
