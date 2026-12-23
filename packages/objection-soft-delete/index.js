'use strict';

// Marks the delete queries of `hardDelete()` in their context. A symbol can't
// collide with the keys of a user's context.
const hardDeleteKey = Symbol('@abedmurrar/objection-soft-delete: hard delete');

function softDelete(options = {}) {
  const column = options.column ?? 'deletedAt';

  if (typeof column !== 'string' || column.length === 0) {
    throw new TypeError(
      '@abedmurrar/objection-soft-delete: the column option must be a column name',
    );
  }

  return (ModelClass) => {
    // Extends the query builder of the model class, so that a custom query
    // builder keeps its methods.
    class SoftDeleteQueryBuilder extends ModelClass.QueryBuilder {
      constructor(...args) {
        super(...args);
        // 'hide' leaves the deleted rows out of finds, 'include' keeps them,
        // and 'only' only finds them.
        this.softDeleteMode = 'hide';
        // Set by `restore()`, which only changes the deleted rows.
        this.softDeleteRestore = false;

        this.onBuild((builder) => {
          // The table or its alias, which joins and subqueries change.
          const ref = `${builder.tableRefFor(builder.modelClass())}.${column}`;

          if (builder.softDeleteRestore) {
            builder.whereNotNull(ref);
            return;
          }

          if (!builder.isFind() || builder.softDeleteMode === 'include') {
            return;
          }

          if (builder.softDeleteMode === 'only') {
            builder.whereNotNull(ref);
          } else {
            builder.whereNull(ref);
          }
        });
      }

      withDeleted() {
        this.softDeleteMode = 'include';
        return this;
      }

      onlyDeleted() {
        this.softDeleteMode = 'only';
        return this;
      }

      // Clears the column of the deleted rows among those of the query, and
      // resolves to how many it restored: a row that isn't deleted isn't
      // counted, so a restore of a row that was never deleted finds nothing.
      restore() {
        this.softDeleteRestore = true;
        return this.patch({ [column]: null });
      }

      hardDelete() {
        return this.context({ [hardDeleteKey]: true }).delete();
      }
    }

    return class extends ModelClass {
      static QueryBuilder = SoftDeleteQueryBuilder;

      static get softDeleteColumn() {
        return column;
      }

      static async beforeDelete(args) {
        await super.beforeDelete(args);

        if (args.context[hardDeleteKey]) {
          return;
        }

        const count = await args
          .asFindQuery()
          // Keep the date of a row that's already deleted.
          .whereNull(`${this.getTableName()}.${column}`)
          // The database's time, which needs no JSON schema for the column.
          .patch({ [column]: this.fn.now() });

        args.cancelQuery(count);
      }
    };
  };
}

module.exports = softDelete;
module.exports.softDelete = softDelete;
module.exports.default = softDelete;
