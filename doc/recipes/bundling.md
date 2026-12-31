# Bundling an app

A bundler like esbuild or webpack puts an app and its packages into one file, for example for AWS Lambda or a small Docker image. objection works in a bundle, also in a minified one. knex needs a setting: it can load the drivers of every database, and the bundler looks for all of them.

## esbuild

Leave out the drivers that you don't use, and bundle the one that you do. For an app on MySQL with `mysql2`:

```bash
npx esbuild app.js --bundle --platform=node --outfile=dist/app.js \
  --external:mysql --external:mariadb --external:better-sqlite3 --external:sqlite3 \
  --external:pg --external:pg-query-stream --external:pg-native \
  --external:oracledb --external:tedious
```

Without the `external` options, the build fails with errors like `Could not resolve "tedious"`. A package that is external has to be in `node_modules` only if the app uses it. Drivers with native code, `sqlite3` and `better-sqlite3`, can't be bundled: keep the one that you use external, and install it where the app runs.

With `--format=esm`, a bundle of objection and knex also needs `require()`, which ES modules don't have. Otherwise the app stops with an error like `Dynamic require of "events" is not supported`:

```bash
  --format=esm --outfile=dist/app.mjs \
  "--banner:js=import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);"
```

## Next.js

Tell Next.js to load both packages from `node_modules`:

<!-- doc-test: skip: a Next.js config -->

```js
// next.config.mjs
export default {
  serverExternalPackages: ['@abedmurrar/objection', 'knex'],
};
```

## What to look out for

- **Give a relation its model class, not a path.** `modelClass: path.join(__dirname, 'Movie')` and [modelPaths](/api/model/static-properties.md#static-modelpaths) load a file while the app runs, and that file is inside of the bundle. Use the class, or a function that returns it: `modelClass: () => Movie`.
- **Bundlers rename classes.** In a minified file, `Movie.name` is a letter or two. objection uses it in error messages only. Don't build a `tableName` from it.
- **The errors of objection keep their names** since 5.24.0, so `err.name === 'ValidationError'` works. Before, the name was `ValidationError2` or a letter, unless the bundler was told to keep the names, like with esbuild's `--keep-names`. The names of your own error classes still need that. `err instanceof ValidationError` works in every version, see [Error handling](/recipes/error-handling.md).
- **Bundle objection once.** Two bundles that each have a copy of it, like an app and a plugin, have two `ValidationError` classes, and `instanceof` doesn't know the other one's errors.
