# Caching lookup tables

A lookup table is small, read by many requests and rarely changed, like the studios of the [example schema](/guide/example-schema.md), countries or order statuses. Each read is a query, about 100 µs on a local MySQL and more over a network, for rows that are the same as last time. Kept in memory, they cost nothing to read.

Objection has no cache of rows built in, because only the app knows which tables can be a little out of date, and for how long. This page keeps one in a few lines.

## A cache of the whole table

`LookupCache` reads every row of a model's table once, and again when the rows are older than `ttl` milliseconds or someone clears it. Calls that come while the rows are being read wait for that query instead of starting their own:

```js
class LookupCache {
  constructor(modelClass, { ttl = 60_000 } = {}) {
    this.modelClass = modelClass;
    this.ttl = ttl;
    this.loading = null;
    this.loadedAt = 0;
  }

  // The rows by id. The models are frozen, because every caller gets the
  // same ones: `$clone()` one to change it.
  rows() {
    if (this.loading === null || Date.now() - this.loadedAt > this.ttl) {
      const loading = this.modelClass
        .query()
        .then((models) => new Map(models.map((model) => [model.$id(), Object.freeze(model)])));

      this.loading = loading;
      this.loadedAt = Date.now();

      // A query that fails isn't kept, so the next call tries again.
      loading.catch(() => {
        if (this.loading === loading) {
          this.loading = null;
        }
      });
    }

    return this.loading;
  }

  async get(id) {
    return (await this.rows()).get(id);
  }

  async all() {
    return [...(await this.rows()).values()];
  }

  clear() {
    this.loading = null;
  }
}
```

## Clearing it on writes

The static hooks run once for each insert, update, patch and delete of the model, also those of `insertGraph()` and `upsertGraph()`. They clear the cache right away, so this process reads its own writes, and again after the transaction commits, in case another request read the old rows while the transaction was open. Without a transaction, [transaction.afterCommit()](/api/objection/#transaction-aftercommit) runs the callback at once:

```js
const { Model, transaction } = require('objection');

class Studio extends Model {
  static tableName = 'studios';

  static async afterInsert(args) {
    await super.afterInsert(args);
    await this.clearCache(args.transaction);
  }

  static async afterUpdate(args) {
    await super.afterUpdate(args);
    await this.clearCache(args.transaction);
  }

  static async afterDelete(args) {
    await super.afterDelete(args);
    await this.clearCache(args.transaction);
  }

  static async clearCache(trx) {
    this.cache.clear();
    await transaction.afterCommit(trx, () => this.cache.clear());
  }
}

Studio.cache = new LookupCache(Studio, { ttl: 60_000 });
```

A class from `bindKnex()` or `bindTransaction()`, like the one that the callback of `transaction(Studio, ...)` gets, is a subclass of `Studio`, so it has the same `cache`, and its writes clear it. The cache reads the rows with `Studio`'s own knex, though, which matters with a database for each tenant: see below.

## Using it

```js
const studio = await Studio.cache.get(1);
console.log(studio.name); // North Pictures
```

<!-- doc-test: run
let queries = 0;
const countQuery = () => { queries += 1; };
knex.on('query', countQuery);
const again = await Studio.cache.get(1);
const all = await Studio.cache.all();
knex.removeListener('query', countQuery);
if (queries !== 0 || again !== studio || all.length !== 2) {
  throw new Error(`cache read ran ${queries} queries and returned ${all.length} studios`);
}
-->

A relation of a cached table can be filled from the cache instead of loading it with `withGraphFetched('studio')`:

```js
const movies = await Movie.query().orderBy('id');

for (const movie of movies) {
  movie.studio = (await Studio.cache.get(movie.studioId)) ?? null;
}
```

<!-- doc-test: run
if (movies[0].studio?.name !== 'North Pictures' || JSON.parse(JSON.stringify(movies[0])).studio.name !== 'North Pictures') {
  throw new Error(`unexpected studio: ${JSON.stringify(movies[0].studio)}`);
}
-->

A write through the model clears the cache, and the next read sees it:

```js
await Studio.query().insert({ name: 'Lantern Works', country: 'Ireland' });

const studios = await Studio.cache.all();
console.log(studios.length); // 3
```

<!-- doc-test: run
if (studios.length !== 3) {
  throw new Error(`expected 3 studios, got ${studios.length}`);
}

// insertGraph() runs the hooks too.
await Studio.query().insertGraph({ name: 'Graph Studio' });
if ((await Studio.cache.all()).length !== 4) {
  throw new Error('insertGraph() left the cache as it was');
}
await Studio.query().delete().where('name', 'Graph Studio');
if ((await Studio.cache.all()).length !== 3) {
  throw new Error('delete() left the cache as it was');
}

// A write in a transaction is in the cache after the commit, not before.
// SQLite's one connection would wait for the transaction, so not there.
if (!['sqlite3', 'better-sqlite3'].includes(knex.client.config.client)) {
  const trx = await Studio.startTransaction();
  await Studio.query(trx).patch({ country: 'Scotland' }).where('name', 'Lantern Works');
  const during = (await Studio.cache.all()).find((it) => it.name === 'Lantern Works');
  await trx.commit();
  const after = (await Studio.cache.all()).find((it) => it.name === 'Lantern Works');
  if (during.country !== 'Ireland' || after.country !== 'Scotland') {
    throw new Error(`during ${during.country}, after ${after.country}`);
  }
}

// A rolled back write leaves the rows as they were.
await Studio.transaction(async (trx) => {
  await Studio.query(trx).delete().where('name', 'Lantern Works');
  throw new Error('roll back');
}).catch(() => {});
if ((await Studio.cache.all()).length !== 3) {
  throw new Error('a rolled back delete changed the cache');
}

// A write through a bound class clears the same cache, after the commit.
await transaction(Studio, async (BoundStudio) => {
  await BoundStudio.query().insert({ name: 'Bound Studio' });
});
if ((await Studio.cache.all()).length !== 4) {
  throw new Error('a write of a bound class left the cache as it was');
}
await Studio.query().delete().where('name', 'Bound Studio');

// A frozen model isn't changed by an assignment (which throws in strict mode).
try {
  (await Studio.cache.get(1)).name = 'Changed';
} catch {}
if ((await Studio.cache.get(1)).name !== 'North Pictures') {
  throw new Error('a cached model was changed');
}
-->

## What it doesn't see

- **Writes that don't go through the model:** another process or server, raw `knex` queries, a migration, or a change made by hand. The cache has them after `ttl` at most, so pick a `ttl` that the table can be out of date for. With more than one server, call `Studio.cache.clear()` from a message that your app already sends between them if a minute is too long.
- **Its own transaction.** Inside a transaction that writes the table, the cache still has the rows that were committed before it. Query the table with the transaction there.
- **Other databases.** The cache holds the rows of the knex that `Studio` is bound to. With a [database for each tenant](/recipes/multitenancy-using-multiple-databases.md), keep a cache for each tenant, like a `Map` from the tenant's id to its `LookupCache`, or the rows of one tenant reach the others.

Keep it for tables that are small enough to read whole, a few thousand rows at most, and that every process may hold in memory. A table that changes often or that is read by a few requests is better read with a query.
