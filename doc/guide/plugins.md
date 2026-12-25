# Plugins

A curated list of plugins and modules for objection. Only plugins that follow [the best practices](/guide/plugins.html#plugin-development-best-practices) are accepted on this list. Other modules like plugins for other frameworks and things that cannot be implemented following the best practices are an exception to this rule. If you are a developer of or otherwise know of a good plugin/module for objection, please create a pull request or an issue to get it added to this list.

## Plugins of this package

These are written for `@abedmurrar/objection`, and tested with it on MySQL, MariaDB, PostgreSQL and SQLite. Install this package under the name `objection` for them, as described in [Installation](/guide/installation.html).

### @abedmurrar/objection-soft-delete {#objection-soft-delete}

[@abedmurrar/objection-soft-delete](https://github.com/abedmurrar/objection.js/tree/main/packages/objection-soft-delete): `delete()` sets a column to the time of the delete instead of deleting the rows, and every find leaves the deleted rows out, also in relations and graphs. The query builder gets `withDeleted()`, `onlyDeleted()`, `restore()` and `hardDelete()`, typed for TypeScript.

```js
const softDelete = require('@abedmurrar/objection-soft-delete');

class Review extends softDelete()(Model) {
  static tableName = 'reviews';
}

await Review.query().deleteById(1); // sets deletedAt
await Review.query().withDeleted(); // finds it too
await Review.query().findById(1).restore();
```

See [its README](https://github.com/abedmurrar/objection.js/tree/main/packages/objection-soft-delete#readme) for the rest, and the [soft deletes recipe](/recipes/soft-deletes.md) for how it works.

### @abedmurrar/objection-optimistic-lock {#objection-optimistic-lock}

[@abedmurrar/objection-optimistic-lock](https://github.com/abedmurrar/objection.js/tree/main/packages/objection-optimistic-lock): every update raises a version column. A write that gives the version it read only changes the row if the row still has it, and otherwise rejects with an `OptimisticLockError`, whose `statusCode` is 409. It checks `$query()` writes, patches with a version in their data, the rows that `upsertGraph()` patches, and `$query().delete()`. Typed for TypeScript.

```js
const optimisticLock = require('@abedmurrar/objection-optimistic-lock');

class Movie extends optimisticLock()(Model) {
  static tableName = 'movies';
}

const movie = await Movie.query().findById(1); // version 1
await movie.$query().patch({ title: 'The Longest Night' }); // version 2

// What a client sends back: rejects, as the movie now has version 2.
await Movie.query().patchAndFetchById(1, { title: 'Night', version: 1 });
```

See [its README](https://github.com/abedmurrar/objection.js/tree/main/packages/objection-optimistic-lock#readme) for the rest, and the [locking recipe](/recipes/locking-and-concurrent-updates.md#a-version-column) for how it works.

### objection-datatables {#objection-datatables}

[objection-datatables](https://github.com/abedmurrar/objection-datatables) 3: [server-side processing](https://datatables.net/manual/server-side) for DataTables 3 and 2. `dataTable(req.query)` reads the request that DataTables sends, selects, searches, orders and pages the rows, loads the requested relations, and resolves to the reply that DataTables reads. Only the columns and relation columns you list can be read, and the search stays inside the query's own filters.

A column like `director.agency.name` loads the relations on the way with only the requested columns, the search covers the columns of relations, and a column of a relation of one row orders the rows. The query's own [`allowGraph()`](/api/query-builder/eager-methods.md#allowgraph) narrows the relations for one route.

```js
const dataTable = require('objection-datatables');

class Movie extends dataTable({
  columns: ['id', 'title', 'genre', 'year'],
  relations: { director: ['name'], 'director.agency': ['name'], actors: ['name'] },
})(Model) {
  static tableName = 'movies';
}

app.get('/movies', async (req, res) => {
  // A request for actors[, ].name is left out here: allowGraph() doesn't name them.
  res.json(await Movie.query().where('year', '>=', 1990).allowGraph('director.agency').dataTable(req.query));
});
```

See [its README](https://github.com/abedmurrar/objection-datatables#readme) for the page's side and the options.

[`examples/admin`](https://github.com/abedmurrar/objection.js/tree/main/examples/admin) runs both plugins on one model, with a DataTables page and tests.

## Community plugins

These plugins are written for objection.js 3 or older. Each one below was run against this package (5.1.0) on SQLite, and the list says which ones work.

To use them, install this package under the name `objection`, as described in [Installation](/guide/installation.html), and add an `overrides` entry to your `package.json`:

```json
{
  "dependencies": {
    "objection": "npm:@abedmurrar/objection@^5.1.0",
    "objection-filter": "^4.4.0"
  },
  "overrides": {
    "objection": "$objection"
  }
}
```

Without the alias, a plugin that imports from `'objection'`, like objection-filter and objectionjs-graphql, gets objection.js 3 installed next to this package as its peer dependency, and uses that one. Without `overrides`, `npm install` stops with `ERESOLVE`, because the plugins ask for `objection@^3` or older.

### 3rd party plugins

| Plugin | What it does | With this package |
| --- | --- | --- |
| [objection-authorize](https://github.com/JaneJeon/objection-authorize) | Access control in queries, with `@casl/ability` | Works: `authorize()` on reads and writes, `fetchResourceContextFromDB()`, `authorizeRead()` |
| [objection-dynamic-finder](https://github.com/snlamm/objection-dynamic-finder) | Dynamic finders like `finder.firstNameAndEmail(...)` | Works |
| [objection-guid](https://github.com/seegno/objection-guid) | A guid for new rows | Works, also in `insertGraph()` |
| [objection-password](https://github.com/scoutforpets/objection-password) | Password hashing with bcrypt | Works: hashing on insert and patch, `verifyPassword()` |
| [objection-unique](https://github.com/seegno/objection-unique) | Unique validation | Works, also in transactions |
| [objection-visibility](https://github.com/oscaroox/objection-visibility) | Hidden and visible properties in JSON | Works |

### Other 3rd party modules

| Module | What it does | With this package |
| --- | --- | --- |
| [objection-filter](https://github.com/tandg-digital/objection-filter) | API filtering on data and related models | Works: `$where` on the model and its relations, `order`, `limit`, `fields`, `count()` |
| [objectionjs-graphql](https://www.npmjs.com/package/objectionjs-graphql) | A GraphQL schema for objection models, with graph fetching | Works. Its root fields are named like `allMovies` and `movy(id: 1)`, and the GraphQL context must have the request's `body`, as with Express |
| [objection-graphql](https://github.com/vincit/objection-graphql) | A GraphQL schema for objection models | **Doesn't work** with objection.js 3 or later: it calls `eager()`, which 3.0 removed. objectionjs-graphql is its maintained fork. |

## Plugin development best practices

When possible, objection.js plugins should be implemented as [class mixins](http://justinfagnani.com/2015/12/21/real-mixins-with-javascript-classes/). A mixin is simply a function that takes a class as an argument and returns a subclass. Plugins should not modify [objection.Model](/api/model/), [objection.QueryBuilder](/api/query-builder/) or any other global variables directly. See the [example plugin](https://github.com/abedmurrar/objection.js/tree/main/examples/plugin): a plugin with options, a query builder method, hooks and typings, with tests.

Mixin is just a function that takes a class and returns an extended subclass.

```js
function SomeMixin(Model) {
  // The returned class should have no name. That way
  // the superclass's name gets inherited.
  return class extends Model {
    // Your modifications.
  };
}
```

Mixins can be then applied like this:

```js
class Person extends SomeMixin(Model) {}
```

This **doesn't** work since mixins never modify the input:

```js
// This does absolutely nothing.
SomeMixin(Model);
class Person extends Model {}
```

Multiple mixins:

```js
class Person extends SomeMixin(SomeOtherMixin(Model)) {}
```

There are a couple of helpers in objection main module for applying multiple mixins.

```js
const { mixin, Model } = require('objection');

class Person extends mixin(Model, [
  SomeMixin,
  SomeOtherMixin,
  EvenMoreMixins,
  LolSoManyMixins,
  ImAMixinWithOptions({ foo: 'bar' })
]) {}
```

```js
const { compose, Model } = require('objection');

const mixins = compose(
  SomeMixin,
  SomeOtherMixin,
  EvenMoreMixins,
  LolSoManyMixins,
  ImAMixinWithOptions({ foo: 'bar' })
);

class Person extends mixins(Model) {}
```

Mixins can also be used as decorators:

```js
@SomeMixin
@MixinWithOptions({ foo: 'bar' })
class Person extends Model {}
```
