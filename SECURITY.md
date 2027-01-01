# Security

## Reporting a vulnerability

Report it privately: open [a security advisory](https://github.com/abedmurrar/objection.js/security/advisories/new) in this repository. Please don't open a public issue or pull request for it.

It helps to have:

- the version of `@abedmurrar/objection`, of knex and of the database driver, and the database
- the code of the query, and the input that causes the problem
- what the input can do, like reading rows of another tenant

## Supported versions

Fixes are released for the newest version only, `npm install @abedmurrar/objection@latest`. The [changelog](https://abedmurrar.github.io/objection.js/release-notes/changelog) lists them under "Security".

The [published advisories](https://github.com/abedmurrar/objection.js/security/advisories) say which versions have a problem, and what to do when you can't update yet. 5.25.0 and newer versions have none of them.

The original `objection` package is another project, at [Vincit/objection.js](https://github.com/Vincit/objection.js). A problem that it has too should be reported there as well.

## What counts

Values are always bound, so a value from a request that changes the SQL is a vulnerability. So is an input that gets past [filters()](https://abedmurrar.github.io/objection.js/recipes/named-filters), [allowGraph()](https://abedmurrar.github.io/objection.js/api/query-builder/eager-methods#allowgraph), a `jsonSchema` or `$formatJson()`, and one that blocks the process.

These are for the app to check:

- the names of columns, tables and relations from a request, like `orderBy(req.query.sort)`: they're quoted, but any column can be named. See [Filtering and sorting](https://abedmurrar.github.io/objection.js/recipes/filtering-and-sorting).
- the SQL of `raw()` and the methods with `Raw` in their name
- keys of a request that a `jsonSchema` without `additionalProperties: false` lets through
