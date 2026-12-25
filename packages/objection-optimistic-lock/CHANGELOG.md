# Changelog

## 1.0.0 (2026-12-25)

- The first version: every update raises a version column, and a write that gives the version it read rejects with an `OptimisticLockError` (status 409) when the row no longer has it. Checks `$query()` writes, patches and updates with a version in their data, the rows that `upsertGraph()` patches, and `$query().delete()`. Typed for TypeScript. It needs `@abedmurrar/objection` 5.11.0 or later, installed as `objection`.
