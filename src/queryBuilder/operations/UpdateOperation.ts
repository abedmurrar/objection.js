import { ref } from '../../queryBuilder/ReferenceBuilder';
import { isEmpty } from '../../utils/objectUtils';
import { isKnexRaw, isKnexQueryBuilder, isMySql } from '../../utils/knexUtils';
import { toPgJsonPathLiteral, getJsonDialect } from '../../utils/postgresJsonPath';
import { toMySqlJsonPath, toJsonSql } from '../../utils/mysqlJsonPath';
import { QueryBuilderOperation } from './QueryBuilderOperation';
import { callStaticBeforeHook, callStaticAfterHook } from '../StaticHookArguments';
import { after, afterReturn } from '../../utils/promiseUtils';
import type {
  KnexBuilder,
  Model,
  ModelOptions,
  OperationOptions,
  QueryBuilder,
  RawBinding,
} from './types';
import { removeOverriddenValues } from '../../model/modelQueryProps';
import { surelyHasColumns } from '../../model/modelToJson';
import { ValidationErrorType } from '../../model/ValidationError';

class UpdateOperation extends QueryBuilderOperation {
  // `null` until `onAdd()`, which runs before all the other hooks. The hooks
  // need a model: `ensureModel()` returns `null` only when there's nothing to
  // update, and `InstanceUpdateOperation` uses its instance then.
  declare model: Model;
  declare modelOptions: ModelOptions;
  // Set when the query is resolved because the model has nothing to write to
  // its table: the update still applies to everything else, like join rows.
  declare hasNothingToUpdate: boolean;
  // Set by `filterJoinedWriteByIds()` on databases whose updates can't have
  // joins: a query of the updated row with the joins, that SQL values like
  // `ref('joined.column')` are read from.
  declare joinedValueQuery: QueryBuilder | null;

  constructor(name: string | null, opt?: OperationOptions) {
    super(name, opt);

    this.model = null!;
    this.modelOptions = Object.assign({}, this.opt.modelOptions || {});
    this.hasNothingToUpdate = false;
    this.joinedValueQuery = null;
  }

  onAdd(builder: QueryBuilder, args: unknown[]): boolean {
    const json = args[0];
    const modelClass = builder.modelClass();

    this.model = modelClass.ensureModel(json, this.modelOptions)!;
    return true;
  }

  // Only returns a promise when a hook does.
  onBefore2(builder: QueryBuilder, result: unknown): unknown {
    const maybePromise = this.model.$beforeUpdate(this.modelOptions, builder.context());
    const beforeHooks = after(maybePromise, () => callStaticBeforeHook(builder, 'beforeUpdate'));
    // The query properties are written over the values that the hooks set.
    const removed = after(beforeHooks, () => removeOverriddenValues(this.model));

    return afterReturn(removed, result);
  }

  onBefore3(builder: QueryBuilder): void {
    // Most updates have a column, which shows without converting the model an
    // extra time before `onBuildKnex()` does.
    if (surelyHasColumns(this.model)) {
      return;
    }

    if (isEmpty(this.model.$toDatabaseJson(builder))) {
      // Resolve the query if there is nothing to update.
      this.hasNothingToUpdate = !builder.isExplicitlyResolvedOrRejected();
      builder.resolve(0);
    }
  }

  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const json = this.model.$toDatabaseJson(builder);
    const convertedJson = convertFieldExpressionsToRaw(builder, json);

    if (this.joinedValueQuery !== null) {
      readSqlValuesFromJoinedRow(builder, json, convertedJson, this.joinedValueQuery);
    }

    if (builder.operationsSummary().hasJoinOperation && isMySql(builder.unsafeKnex())) {
      // A column of the same name in a joined table, like `name`, made the
      // column ambiguous.
      return knexBuilder.update(qualifyColumns(convertedJson, builder.tableRef()));
    }

    return knexBuilder.update(convertedJson);
  }

  // Whether the query was resolved without updating anything, e.g. with
  // `none()` or `resolve()` in a hook, but not when it was only resolved
  // because there is nothing to update in the table (#2184).
  isResolvedWithoutUpdate(builder: QueryBuilder): boolean {
    return builder.isExplicitlyResolvedOrRejected() && !this.hasNothingToUpdate;
  }

  // Only returns a promise when a hook does.
  onAfter2(builder: QueryBuilder, numUpdated: unknown): unknown {
    const maybePromise = this.model.$afterUpdate(this.modelOptions, builder.context());
    const result = after(maybePromise, () =>
      callStaticAfterHook(builder, 'afterUpdate', numUpdated),
    );

    // The patched model is what the write returns, e.g. to `upsertGraph()` and
    // `patchAndFetch()`, or what it merges into the instance of `$query()`.
    return after(result, (result: unknown) => {
      removeFieldExpressions(this.model);
      return result;
    });
  }

  toFindOperation(): QueryBuilderOperation | null {
    return null;
  }

  clone(): this {
    const clone = super.clone();
    clone.model = this.model;
    clone.hasNothingToUpdate = this.hasNothingToUpdate;
    return clone;
  }
}

// Qualifies the columns of an update with the table that it updates.
function qualifyColumns(json: Record<string, unknown>, tableRef: string): Record<string, unknown> {
  const qualified: Record<string, unknown> = {};

  for (const column of Object.keys(json)) {
    qualified[column.includes('.') ? column : `${tableRef}.${column}`] = json[column];
  }

  return qualified;
}

// An item of the `access` path of a parsed field expression.
interface JsonAccess {
  readonly type: 'array' | 'object';
  readonly ref: string | number;
}

// Field expressions only describe the writes into json columns, they aren't
// properties of the models that the writes return. They are removed after the
// query, not while building it: a query can be built more than once, e.g. by
// `toKnexQuery()` or a clone, and a second build would lose them.
function removeFieldExpressions(model: Model): void {
  for (const key of Object.keys(model)) {
    if (key.indexOf(':') > -1) {
      delete model[key];
    }
  }
}

function createJsonColumnError(builder: QueryBuilder, key: string, column: string): Error {
  const modelClass = builder.modelClass();
  const property = modelClass.columnNameToPropertyName(column);

  const item = {
    message: `can't be combined with a value for the json column '${property}'`,
    keyword: null,
    params: { property },
  };

  return modelClass.createValidationError({
    type: ValidationErrorType.ModelValidation,
    data: { [modelClass.columnNameToPropertyName(key)]: [item] },
  });
}

// The joins of an update moved to a subquery that filters the rows by their
// ids, so a SQL value that reads a joined column, like
// `ref('actedIn.directorId')`, named a table that isn't in the update. Each SQL
// value is read from a query of the updated row with the joins instead. Like
// MySQL's `update ... join`, a row that the joins match several times gets the
// value of one of them.
function readSqlValuesFromJoinedRow(
  builder: QueryBuilder,
  json: Record<string, unknown>,
  convertedJson: Record<string, unknown>,
  joinedValueQuery: QueryBuilder,
): void {
  const isSqlValue = (value: unknown) => isKnexQueryBuilder(value) || isKnexRaw(value);
  // A field expression like `metadata:budget` is converted to SQL of its
  // column even for a plain value, which doesn't read the joins.
  const columnsWithSqlFieldValues = new Set(
    Object.keys(json)
      .filter((key) => key.indexOf(':') > -1 && isSqlValue(json[key]))
      .map((key) => ref(key).column),
  );

  for (const key of Object.keys(convertedJson)) {
    if ((key in json && isSqlValue(json[key])) || columnsWithSqlFieldValues.has(key)) {
      convertedJson[key] = joinedValueQuery
        .clone()
        .select(convertedJson[key] as never)
        .limit(1)
        .subqueryOf(builder)
        .toKnexQuery();
    }
  }
}

function convertFieldExpressionsToRaw(
  builder: QueryBuilder,
  json: Record<string, unknown>,
): Record<string, unknown> {
  const knex = builder.knex();
  const convertedJson: Record<string, unknown> = {};

  for (const key of Object.keys(json)) {
    let val = json[key];

    if (key.indexOf(':') > -1) {
      // 'col:attr' : ref('other:lol') is transformed to
      // "col" : raw(`jsonb_set(COALESCE("col", '{}'), '{attr}', to_jsonb("other"#>'{lol}'), true)`)
      // on postgres and to
      // `col` : raw("JSON_SET(COALESCE(`col`, JSON_OBJECT()), '$.\"attr\"', JSON_EXTRACT(`other`, '$.\"lol\"'))")
      // on mysql. A NULL column is treated as an empty object (or array).

      const parsed: { column: string; parsedExpr: { access: readonly JsonAccess[] } } = ref(key);

      // Next to a value for the whole json column, the field expression was
      // lost or applied to that value, depending on the order of the keys
      // (dito #206). It's reported with the property names.
      if (Object.hasOwn(json, parsed.column)) {
        throw createJsonColumnError(builder, key, parsed.column);
      }

      const access = parsed.parsedExpr.access;
      const isSqlValue = isKnexQueryBuilder(val) || isKnexRaw(val);
      // When the column is set by an earlier key, that expression is used instead.
      const target = convertedJson[parsed.column] || parsed.column;
      const isFirstSet = !convertedJson[parsed.column];

      if (!isSqlValue) {
        val = JSON.stringify(val);
      }

      const dialect = getJsonDialect(knex, key);

      if (dialect === 'sqlite') {
        // `json(?)` makes the value JSON, which `json_set()` nests instead of
        // storing a string. SQLite's path syntax is MySQL's.
        const empty = access[0].type === 'array' ? 'json_array()' : 'json_object()';
        const column = isFirstSet ? `COALESCE(??, ${empty})` : '??';
        const value = isSqlValue ? '?' : 'json(?)';

        convertedJson[parsed.column] = knex.raw(`json_set(${column}, ?, ${value})`, [
          target,
          toMySqlJsonPath(access),
          val,
        ] as RawBinding[]);
      } else if (dialect === 'mysql') {
        const empty = access[0].type === 'array' ? 'JSON_ARRAY()' : 'JSON_OBJECT()';
        const column = isFirstSet ? `COALESCE(??, ${empty})` : '??';
        const value = isSqlValue ? '?' : toJsonSql('?', knex);

        convertedJson[parsed.column] = knex.raw(`JSON_SET(${column}, ?, ${value})`, [
          target,
          toMySqlJsonPath(access),
          val,
        ] as RawBinding[]);
      } else {
        const empty = access[0].type === 'array' ? `'[]'::jsonb` : `'{}'::jsonb`;
        const column = isFirstSet ? `COALESCE(??, ${empty})` : '??';
        const value = isSqlValue ? 'to_jsonb(?)' : '?';

        convertedJson[parsed.column] = knex.raw(
          `jsonb_set(${column}, ${toPgJsonPathLiteral(access)}, ${value}, true)`,
          [target, val] as RawBinding[],
        );
      }
    } else {
      convertedJson[key] = val;
    }
  }

  return convertedJson;
}

export { UpdateOperation, convertFieldExpressionsToRaw, removeFieldExpressions };
