# Changelog

## 1.0.5 (2026-12-28)

- `onlyDeleted()` also limits updates and deletes to the deleted rows. It only applied to finds, so `Review.query().onlyDeleted().hardDelete()`, which reads like emptying the trash, really deleted every review, also those that weren't deleted. `onlyDeleted().patch()` changed every row, and `onlyDeleted().delete()` soft-deleted every row.
- With `@abedmurrar/objection` 5.19.6 or newer, `restore()` works through a many-to-many relation, and with a `limit()` or a join on PostgreSQL and SQLite, where it restored nothing. And a `delete()` with an `orWhere()` keeps the date of the rows that are deleted already.
- `delete()` works with an alias: `Review.query().alias('r').delete()` threw, since its condition named the table and not the alias.

## 1.0.4 (2026-12-23)

- `restore()` only changes the deleted rows, and resolves to the number it restored. It patched every row of its query, so `Review.query().findById(2).restore()` resolved to 1 for a review that was never deleted, and an admin page couldn't tell a restore from nothing to restore. `onlyDeleted()` didn't change that, as only finds were filtered.

## 1.0.3 (2026-12-22)

- Finds with `orWhere()` no longer bring back deleted rows: `Review.query().where('score', 9).orWhere('score', 7)` found the deleted reviews with a score of 7, since the plugin's `deletedAt is null` wasn't grouped apart from the query's conditions. The fix is in `@abedmurrar/objection` 5.2.6, which this version needs.

## 1.0.2 (2026-12-22)

- The error for a bad `column` option names the package with its scope, `@abedmurrar/objection-soft-delete`.

## 1.0.1 (2026-12-22)

- Published from GitHub Actions with npm provenance, which links the package to the commit and the workflow that built it. No changes to the code.

## 1.0.0 (2026-12-22)

- The first version: `delete()` sets a column to the time of the delete, finds leave the deleted rows out, also in relations, and the query builder gets `withDeleted()`, `onlyDeleted()`, `restore()` and `hardDelete()`. Typed for TypeScript. It needs `@abedmurrar/objection` 5.2.1 or later, installed as `objection`.
