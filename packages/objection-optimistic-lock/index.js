'use strict';

// The error of a write that found no row with the version that it was given:
// the row was changed or deleted after that version was read.
class OptimisticLockError extends Error {
  constructor({ modelClass, version }) {
    super(
      `${modelClass.name} was changed or deleted after version ${version} was read. ` +
        'Read it again, then retry.',
    );

    this.name = 'OptimisticLockError';
    this.statusCode = 409;
    this.modelClass = modelClass;
    this.version = version;
  }
}

function optimisticLock(options = {}) {
  const prop = options.column ?? 'version';

  if (typeof prop !== 'string' || prop.length === 0) {
    throw new TypeError(
      '@abedmurrar/objection-optimistic-lock: the column option must be a column name',
    );
  }

  // The version that a write gives, or `undefined` for none. A SQL value, like
  // `raw('version + 1')`, gives none.
  function versionOf(model) {
    const version = model?.[prop];
    return version === null || (typeof version === 'object' && version !== null)
      ? undefined
      : version;
  }

  function isVersion(version) {
    if (typeof version === 'bigint') {
      return true;
    }

    if (typeof version === 'string') {
      return /^-?\d+$/.test(version) && Number.isSafeInteger(Number(version));
    }

    return Number.isSafeInteger(version);
  }

  function isModel(value) {
    return value !== null && typeof value === 'object' && value.$isObjectionModel === true;
  }

  // Whether a write found no row: a count of 0, no model, or no rows.
  function foundNothing(result) {
    return result === 0 || result == null || (Array.isArray(result) && result.length === 0);
  }

  // Makes the write of `builder` check `version`, the version of `data` or of
  // the model of `$query()`: the write only changes the row if it still has the
  // version, and rejects with an `OptimisticLockError` if no row has it.
  function checkVersion(builder, data, write) {
    const version = versionOf(data) ?? versionOf(builder.optimisticLockInstance);

    if (version === undefined) {
      return write;
    }

    if (!isVersion(version)) {
      return write.reject(
        new TypeError(
          `@abedmurrar/objection-optimistic-lock: the ${prop} of a write must be an integer, got ${String(version)}`,
        ),
      );
    }

    builder.optimisticLockVersion = version;
    // `$beforeUpdate()` raises the version of this model, which is put back
    // if the write finds no row.
    builder.optimisticLockModel = isModel(data) ? data : null;

    return write.runAfter((result, builder) => {
      if (!(builder.isUpdate() || builder.isDelete()) || !foundNothing(result)) {
        return result;
      }

      // `$query()` sets the values of the patch on its model, also when the
      // patch finds no row. A retry with the raised version could match the
      // row that the other write changed.
      for (const model of [builder.optimisticLockInstance, builder.optimisticLockModel]) {
        if (model) {
          model[prop] = version;
        }
      }

      throw new OptimisticLockError({ modelClass: builder.modelClass(), version });
    });
  }

  return (ModelClass) => {
    // Extends the query builder of the model class, so that a custom query
    // builder keeps its methods.
    class OptimisticLockQueryBuilder extends ModelClass.QueryBuilder {
      constructor(...args) {
        super(...args);
        // The model of `$query()`.
        this.optimisticLockInstance = null;
        // The version that the row of the write must have, if the write
        // checks one.
        this.optimisticLockVersion = undefined;
        // The model that the write was given.
        this.optimisticLockModel = null;

        this.onBuild((builder) => {
          if (
            builder.optimisticLockVersion === undefined ||
            !(builder.isUpdate() || builder.isDelete())
          ) {
            return;
          }

          const modelClass = builder.modelClass();
          // The table or its alias.
          const table = builder.tableRefFor(modelClass);
          const column = modelClass.propertyNameToColumnName(prop);

          builder.where(`${table}.${column}`, builder.optimisticLockVersion);
        });
      }

      update(data, ...args) {
        return checkVersion(this, data, super.update(data, ...args));
      }

      updateAndFetch(data) {
        return checkVersion(this, data, super.updateAndFetch(data));
      }

      updateAndFetchById(id, data) {
        return checkVersion(this, data, super.updateAndFetchById(id, data));
      }

      patch(data, ...args) {
        return checkVersion(this, data, super.patch(data, ...args));
      }

      patchAndFetch(data) {
        return checkVersion(this, data, super.patchAndFetch(data));
      }

      patchAndFetchById(id, data) {
        return checkVersion(this, data, super.patchAndFetchById(id, data));
      }

      // Only `$query().delete()` checks a version: the version of its model.
      delete(...args) {
        return checkVersion(this, undefined, super.delete(...args));
      }
    }

    return class extends ModelClass {
      static QueryBuilder = OptimisticLockQueryBuilder;

      static get versionColumn() {
        return prop;
      }

      $query(trx) {
        const builder = super.$query(trx);
        builder.optimisticLockInstance = this;
        return builder;
      }

      $beforeInsert(context) {
        if (this[prop] === undefined) {
          this[prop] = 1;
        }

        return super.$beforeInsert(context);
      }

      // Every update raises the version: to the next one of the version that
      // it checks, or with SQL, `version + 1`, when it checks none.
      $beforeUpdate(opt, context) {
        const version = versionOf(this) ?? versionOf(opt.old);

        if (version === undefined) {
          const column = this.constructor.propertyNameToColumnName(prop);
          // `$setJson()` keeps the SQL out of the model's values, so that it
          // isn't set on the model of `$query()` or returned.
          this.$setJson(
            { [prop]: this.constructor.raw('?? + 1', [column]) },
            { patch: true, skipValidation: true },
          );
        } else if (typeof version === 'bigint') {
          this[prop] = version + 1n;
        } else if (isVersion(version)) {
          // Otherwise the query rejects, see `checkVersion()`.
          this[prop] = Number(version) + 1;
        }

        return super.$beforeUpdate(opt, context);
      }
    };
  };
}

module.exports = optimisticLock;
module.exports.optimisticLock = optimisticLock;
module.exports.default = optimisticLock;
module.exports.OptimisticLockError = OptimisticLockError;
