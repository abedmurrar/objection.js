# Writing a plugin

How to write a plugin for `@abedmurrar/objection`, as a small but complete one: `session()` records who created and who last changed each row, from the session that a query is given.

```js
const { Model } = require('objection');
const session = require('objection-plugin-example');

class Movie extends session()(Model) {
  static tableName = 'movies';
}

// In a route: the logged-in user of the request.
const movie = await Movie.query().session({ userId: req.user.id }).insert(req.body);

movie.createdBy; // req.user.id
movie.createdAt; // a Date
```

With options, the names of the columns, or `false` to leave one out:

```js
class Review extends session({ modifiedAt: 'updatedAt', modifiedBy: false })(Model) {}
```

Run the tests: SQLite in memory, nothing to start.

```sh
cd examples/plugin
npm install
npm test             # node:test, on SQLite in memory
npm run typecheck    # the typings, with test/types.check.ts
```

## The rules it follows

| Where | What |
| --- | --- |
| `index.js` | A plugin is a mixin: a function that takes a model class and returns a subclass. It never changes `Model`, `QueryBuilder` or the class it's given, so plugins stack in any order |
| `index.js` | A plugin with options is a function that returns the mixin, as `session(options)(Model)`. The options are checked when the plugin is applied: a typo is an error at startup |
| `index.js` | The query builder extends `Model.QueryBuilder`, the one of the class it's given, not objection's `QueryBuilder`, so the methods of other plugins stay. A test stacks it with another plugin, both ways round |
| `index.js` | The returned class has no name, so it keeps the name of the class it extends |
| `index.js` | The hooks are async and call the super method first: the model or another plugin may have its own |
| `index.js` | The session goes into the query context with `context()`, which merges. The context is shared by the queries a builder starts, so the related rows of `insertGraph()` get the session too |
| `index.js` | The session wins over what the client sent: `{ createdBy: 'someone else' }` in a request body is overwritten by an insert, and left out of a patch |
| `index.d.ts` | The typings: the plugin returns the model class with its query builder, whose `'~rebind'` keeps `.session()` after `findById()`, `first()` and the rest. See [TypeScript](https://abedmurrar.github.io/objection.js/fork/typescript#custom-query-builders-need-one-declaration) |
| `package.json` | objection is a peer dependency: the app installs it, and the plugin uses the app's copy |

## Installing it in an app

Plugins require `objection`, so an app installs `@abedmurrar/objection` under that name, and `overrides` makes every plugin use the same copy:

```json
"dependencies": {
  "objection": "npm:@abedmurrar/objection@^5.6.2"
},
"overrides": { "objection": "$objection" }
```

See [Installation](https://abedmurrar.github.io/objection.js/guide/installation) and [`examples/admin`](https://github.com/abedmurrar/objection.js/tree/main/examples/admin), which uses two plugins on one model. For a published plugin written this way, see [`@abedmurrar/objection-soft-delete`](https://github.com/abedmurrar/objection.js/tree/main/packages/objection-soft-delete).

Based on the `plugin` and `plugin-with-options` samples of objection.js by Sami Koskimäki, merged into one and rewritten.
