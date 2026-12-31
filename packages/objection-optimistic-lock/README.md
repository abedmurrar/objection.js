# @abedmurrar/objection-optimistic-lock

Optimistic locking for [@abedmurrar/objection](https://github.com/abedmurrar/objection.js). Every update raises a version column. A write that gives the version it read only changes the row if the row still has that version; otherwise it rejects with an `OptimisticLockError`, whose `statusCode` is 409. Two people who edit the same movie in a form can't overwrite each other: the second one is told.

## Install

Install `@abedmurrar/objection` under the name `objection`, as its [installation guide](https://abedmurrar.github.io/objection.js/guide/installation.html) describes, then the plugin:

```bash
npm install objection@npm:@abedmurrar/objection
npm install @abedmurrar/objection-optimistic-lock
```

Add an integer column to the tables of the models that use it:

```js
await knex.schema.alterTable('movies', (table) => {
  table.integer('version').notNullable().defaultTo(1);
});
```

## Use

```js
const { Model } = require('objection');
const optimisticLock = require('@abedmurrar/objection-optimistic-lock');

class Movie extends optimisticLock()(Model) {
  static tableName = 'movies';
}

// A column of another name.
class Review extends optimisticLock({ column: 'revision' })(Model) {
  static tableName = 'reviews';
}
```

From ESM or TypeScript: `import optimisticLock, { OptimisticLockError } from '@abedmurrar/objection-optimistic-lock'`.

A model that was read checks its own version:

```js
const movie = await Movie.query().findById(1); // version 1

await movie.$query().patch({ title: 'The Longest Night' });
// update "movies" set "title" = 'The Longest Night', "version" = 2
//   where "movies"."version" = 1 and "movies"."id" = 1

movie.version; // 2
```

A client sends back the version it read, with its changes:

```js
app.patch('/movies/:id', async (req, res) => {
  // req.body is { title: 'Night', version: 2 }
  const movie = await Movie.query().patchAndFetchById(req.params.id, req.body);
  res.send(movie); // version 3
});

app.use((err, req, res, next) => {
  if (err instanceof OptimisticLockError) {
    // Someone else saved the movie first, or deleted it.
    res.status(err.statusCode).send({ message: err.message });
  } else {
    next(err);
  }
});
```

| Write | What the plugin does |
| --- | --- |
| `insert()`, `insertGraph()` | Sets the version to 1 if the row has none. |
| `patch()`, `update()` and their `*AndFetch()` and `*AndFetchById()` forms | Raises the version. If the data has a version, or the write is `$query()` of a model with one, the write checks it and rejects with an `OptimisticLockError` if no row has it. Otherwise it writes `version + 1` with SQL. |
| `upsertGraph()` | Checks each row that it patches, with the version of the graph, or else the version it read. A row that doesn't change keeps its version. Run it in a transaction, so that a stale row rolls back the others. |
| `$query().delete()` | Checks the version of the model. `Movie.fromJson({ id, version }).$query().delete()` checks the version that a client sends. Other deletes check none. |
| `Model.versionColumn` | The property of the version, for your own queries. |

An `OptimisticLockError` has `statusCode` 409, `modelClass`, and `version`, the version that the write gave. A row that was deleted can't be told from one that was changed: both reject. After a conflict, `$query()` puts the version of its model back, so a retry can't match the row that the other write changed: read the row again before you retry.

A version can be a number, an integer in a string (from a form or a query string), or a `bigint`. Anything else rejects the query with a `TypeError` before it runs.

Things to know:

- A version check is meant for one row. `Movie.query().where('genre', 'drama').patch({ rating: 5, version: 3 })` only changes the dramas whose version is 3, and only rejects if none has it.
- A write without a version isn't checked, and `version: null` is none. When the version comes from a request, require it before the write: `if (!Number.isInteger(req.body.version)) return res.sendStatus(400)`.
- `insert()` keeps a version that the data has. Leave it out of the JSON of a request.
- The plugin writes the version: the SQL of a write's own value for it, like `raw('version + 1')`, is replaced.
- Writes that don't go through the model, like `knex('movies').update()`, don't raise the version.
- A model's own `$beforeInsert()` and `$beforeUpdate()` hooks must call `super`, as with every plugin.

The [locking recipe](https://abedmurrar.github.io/objection.js/recipes/locking-and-concurrent-updates.html#a-version-column) explains how a version column works, and when to lock the row in a transaction instead.

## License

MIT
