# Multitenancy using multiple databases

<!-- doc-test: run
// The examples define the routes of an app, without requests.
const app = { use() {}, get() {} };
-->

By default, the examples guide you to setup the database connection by calling [Model.knex(knex)](/api/model/static-methods.html#static-knex). This doesn't fly if you want to select the database based on the request as it sets the connection globally. There are (at least) two patterns for dealing with this kind of setup:

_NOTE:_ The following patterns don't work if you have a large amount of tenants since we need to create a knex instance for each of them. In those cases you probably shouldn't be creating a separate database for each tenant anyway.

::: tip Tenants in shared tables
When the tenants share the tables, with a `tenantId` column in each, a [named filter](/recipes/named-filters.md) like `Person.query().filters({ tenant: req.user.tenantId })` keeps their rows apart in that query and every query it starts: eager loading, joins, graph operations and subqueries.

On PostgreSQL, row-level security can keep them apart in the database too, with the tenant set for each transaction: see [Settings for one transaction](/guide/transactions.md#settings-for-one-transaction).
:::

::: tip A whole app
[`examples/tenants`](https://github.com/abedmurrar/objection.js/tree/main/examples/tenants) runs this pattern on MySQL with tests: the tenants and their API keys in a control database, a database created and migrated for each new tenant, and pools that hold no connection while their tenant has no requests.
:::

## Model binding pattern

If you have a different database for each tenant, a useful pattern is to add a middleware that adds the models to `req.models` hash and then _always_ use the models through `req.models` instead of requiring them directly. What [bindKnex](/api/model/static-methods.html#static-bindknex) method actually does is that it creates an anonymous subclass of the model class and sets its knex connection. That way the database connection doesn't change for the other requests that are currently being executed.

```js
const Knex = require('knex');

const knexCache = new Map();

app.use((req, res, next) => {
  // Returns the knex instance of the request's tenant. The instances are
  // cached: create one for each tenant, not for each request, as each one
  // has its own pool of connections.
  const knex = getKnexForRequest(req, knexCache);

  req.models = {
    Person: Person.bindKnex(knex),
    Movie: Movie.bindKnex(knex),
    Review: Review.bindKnex(knex)
  };

  next();
});

// The knex config of each tenant, from your configuration.
const tenantConfigs = {
  north: { client: 'mysql2', connection: { database: 'north' /* , ... */ } },
  harbor: { client: 'mysql2', connection: { database: 'harbor' /* , ... */ } }
};

function getKnexForRequest(req, knexCache) {
  // Take the tenant from what your authentication middleware has verified,
  // like the user's session or token, never from a value the client sends
  // as it likes, such as a query parameter: that would let any user open
  // another tenant's database.
  const tenantId = req.user.tenantId;

  // Only known tenants get a knex instance. An id that isn't checked would
  // create a new pool for each value sent.
  if (!Object.hasOwn(tenantConfigs, tenantId)) {
    throw new Error(`unknown tenant ${tenantId}`);
  }

  let knex = knexCache.get(tenantId);

  if (!knex) {
    knex = Knex(tenantConfigs[tenantId]);
    knexCache.set(tenantId, knex);
  }

  return knex;
}

app.get('/movies/:id', async (req, res) => {
  const { Movie } = req.models;

  const movie = await Movie.query().findById(req.params.id);

  res.send(movie);
});
```

## Knex passing pattern

Another option is to add the knex instance to the request using a middleware and not bind models at all (not even using [Model.knex()](/api/model/static-methods.html#static-knex)). The knex instance can be passed to [query](/api/model/static-methods.html#static-query), [\$query](/api/model/instance-methods.html#query), and [\$relatedQuery](/api/model/instance-methods.html#relatedquery) methods as the last argument. This pattern forces you to design your services and helper methods in a way that you always need to pass in a knex instance. A great thing about this is that you can pass a transaction object instead. (the knex/objection transaction object is a query builder just like the normal knex instance). This gives you a fine grained control over your transactions.

```js
app.use((req, res, next) => {
  // This function is defined in the previous example.
  req.knex = getKnexForRequest(req, knexCache);
  next();
});

app.get('/movies/:id', async (req, res) => {
  const movie = await Movie.query(req.knex).findById(req.params.id);

  res.send(movie);
});
```
