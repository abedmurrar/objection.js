# Changelog

## 1.0.0 (Unreleased)

- The first version: `delete()` sets a column to the time of the delete, finds leave the deleted rows out, also in relations, and the query builder gets `withDeleted()`, `onlyDeleted()`, `restore()` and `hardDelete()`. Typed for TypeScript. It needs `@abedmurrar/objection` 5.2.1 or later, installed as `objection`.
