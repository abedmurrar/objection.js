import { contextOf } from '../queryMethods';
import { ref } from '../../queryBuilder/ReferenceBuilder';
import { isEmpty } from '../../utils/objectUtils';
import { isKnexRaw, isKnexQueryBuilder, isMySql, isSqlite } from '../../utils/knexUtils';
import { parseFieldExpression } from '../../utils/parseFieldExpression';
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
import { getQueryProps, isQueryProp, removeOverriddenValues } from '../../model/modelQueryProps';
import { surelyHasColumns } from '../../model/modelToJson';
import { createWriteInput, renewModels } from './writeInput';
import type { WriteInput } from './writeInput';
import { ValidationErrorType } from '../../model/ValidationError';
import { toJsonText } from '../../utils/jsonText';

class UpdateOperation extends QueryBuilderOperation {
  // `null` until `onAdd()`, which runs before all the other hooks. The hooks
  // need a model: `ensureModel()` returns `null` only when there's nothing to
  // update, and `InstanceUpdateOperation` uses its instance then.
  declare model: Model;
  declare input: WriteInput | null;
  declare modelOptions: ModelOptions;
  // Set when the query is resolved because the model has nothing to write to
  // its table: the update still applies to everything else, like join rows.
  declare hasNothingToUpdate: boolean;
  // Set by `filterJoinedWriteByIds()` on databases whose updates can't have
  // joins: a query of the updated row with the joins, that SQL values like
  // `ref('joined.column')` are read from.
  declare joinedValueQuery: QueryBuilder | null;
  // Set by `pickRowsOfOwnTable()`: a find of the updated rows, which the update
  // joins as a derived table with the ids and the SQL values.
  declare pickedRowsQuery: QueryBuilder | null;

  constructor(name: string | null, opt?: OperationOptions) {
    super(name, opt);

    this.model = null!;
    this.input = null;
    this.modelOptions = Object.assign({}, this.opt.modelOptions || {});
    this.hasNothingToUpdate = false;
    this.joinedValueQuery = null;
    this.pickedRowsQuery = null;
  }

  // `update()` without an argument has no model, and can still be asked about
  // its conditions, like with `hasWheres()`.
  hasSqlValues(): boolean {
    return this.model !== null && hasSqlValue(this.model);
  }

  // The values that are SQL, like a subquery, `raw()` or `ref()`.
  sqlValues(): unknown[] {
    return this.model === null ? [] : sqlValuesOf(this.model);
  }

  onAdd(builder: QueryBuilder, args: unknown[]): boolean {
    const json = args[0];
    const modelClass = builder.$$fields.modelClass;

    this.input = createWriteInput(args);
    this.model = modelClass.ensureModel(json, this.modelOptions)!;
    return true;
  }

  // Only returns a promise when a hook does.
  onBefore2(builder: QueryBuilder, result: unknown): unknown {
    renewModels(this, builder);

    const maybePromise = this.model.$beforeUpdate(this.modelOptions, contextOf(builder));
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
    if (this.pickedRowsQuery !== null) {
      const rowsQuery = this.pickedRowsQuery.clone();
      const json = convertFieldExpressionsToRaw(rowsQuery, this.model.$toDatabaseJson(rowsQuery));
      return updatePickedRows(knexBuilder, builder, json, rowsQuery);
    }

    const json = this.model.$toDatabaseJson(builder);
    const convertedJson = convertFieldExpressionsToRaw(builder, json);

    if (this.joinedValueQuery !== null) {
      readSqlValuesFromJoinedRow(builder, json, convertedJson, this.joinedValueQuery);
    }

    if (builder.$$fields.summary().hasJoinOperation && isMySql(builder.$$fields.knex())) {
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
    const maybePromise = this.model.$afterUpdate(this.modelOptions, contextOf(builder));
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
    clone.input = this.input;
    clone.hasNothingToUpdate = this.hasNothingToUpdate;
    return clone;
  }
}

function sqlValuesOf(model: Model): unknown[] {
  const queryProps = getQueryProps(model);
  // A hook can set one as a property of the model.
  const values = Object.values(model).filter(isQueryProp);
  return queryProps === undefined ? values : [...values, ...Object.values(queryProps)];
}

function hasSqlValue(model: Model): boolean {
  if (getQueryProps(model) !== undefined) {
    return true;
  }

  // A hook can set one as a property of the model.
  const keys = Object.keys(model);

  for (let i = 0; i < keys.length; ++i) {
    if (isQueryProp(model[keys[i]])) {
      return true;
    }
  }

  return false;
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
  const modelClass = builder.$$fields.modelClass;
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

function isSqlValue(value: unknown): boolean {
  return !!(isKnexQueryBuilder(value) || isKnexRaw(value));
}

// The keys of `json`, in the order in which their values are written.
//
// A model keeps the SQL values of a patch, like a `ref()`, apart from the other
// values, so they come last in its json, and a field could be written before
// the one it's in, or an item before the ones in front of it: the databases
// append an item with an index past the end, so `{ 'tags:[0]': ref('a'),
// 'tags:[1]': 'b' }` put `b` first in an empty array, and then replaced it. With
// both kinds of values, the outer fields come first, and items by their index.
// The columns keep their places, as MySQL sets them in this order.
function keysInWriteOrder(json: Record<string, unknown>): string[] {
  const keys = Object.keys(json);
  const fields = keys.filter((key) => key.indexOf(':') > -1);

  if (fields.length < 2) {
    return keys;
  }

  const numSqlValues = fields.filter((key) => isSqlValue(json[key])).length;

  if (numSqlValues === 0 || numSqlValues === fields.length) {
    return keys;
  }

  const places = new Map<string, [depth: number, index: number]>();

  for (const key of fields) {
    const { access } = parseFieldExpression(key);
    const last = access[access.length - 1];
    places.set(key, [access.length, last?.type === 'array' ? Number(last.ref) : -1]);
  }

  fields.sort((a, b) => {
    const [depthA, indexA] = places.get(a)!;
    const [depthB, indexB] = places.get(b)!;
    return depthA - depthB || indexA - indexB;
  });

  let next = 0;
  return keys.map((key) => (places.has(key) ? fields[next++] : key));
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
        // In a raw, which puts a subquery in parentheses.
        .select(builder.knex().raw('?', [convertedJson[key] as RawBinding]) as never)
        .limit(1)
        .subqueryOf(builder)
        .toKnexQuery();
    }
  }
}

const PICKED_ROWS_ALIAS = 'objection_picked_rows';

// `update foo inner join (select id, (...) as value from foo where ...) as picked
// on picked.id = foo.id set foo.bar = picked.value`, for the values and the
// conditions that read the table of the update, see `pickRowsOfOwnTable()`. On
// SQLite, `update foo set bar = picked.value from (select ...) as picked where
// picked.id = foo.id`. Adds the columns to `rowsQuery`.
function updatePickedRows(
  knexBuilder: KnexBuilder,
  builder: QueryBuilder,
  json: Record<string, unknown>,
  rowsQuery: QueryBuilder,
): KnexBuilder {
  const knex = builder.knex();
  const tableRef = builder.tableRef();
  const idColumns = builder.$$fields.modelClass.getIdColumnArray();

  idColumns.forEach((column, i) => {
    rowsQuery.select(knex.raw('?? as ??', [`${tableRef}.${column}`, `id${i}`]));
  });

  Object.keys(json).forEach((column, i) => {
    if (isSqlValue(json[column])) {
      rowsQuery.select(knex.raw('? as ??', [json[column] as RawBinding, `value${i}`]));
      json[column] = knex.raw('??', [`${PICKED_ROWS_ALIAS}.value${i}`]);
    }
  });

  if (isSqlite(knex)) {
    // knex has no `from` for the updates of SQLite. It comes after the last value.
    const last = Object.keys(json)
      .filter((column) => json[column] !== undefined)
      .at(-1)!;
    const rows = rowsQuery.as(PICKED_ROWS_ALIAS).subqueryOf(builder).toKnexQuery();
    json[last] = knex.raw('? from ?', [json[last], rows] as RawBinding[]);

    idColumns.forEach((column, i) => {
      knexBuilder.whereRaw('?? = ??', [`${PICKED_ROWS_ALIAS}.id${i}`, `${tableRef}.${column}`]);
    });

    return knexBuilder.update(json);
  }

  if (!rowsQuery.has(/^limit$/)) {
    // MySQL merges a derived table without a limit into the update, and then
    // rejects it for reading its own table.
    rowsQuery.limit(Number.MAX_SAFE_INTEGER);
  }

  const rows = rowsQuery.as(PICKED_ROWS_ALIAS).subqueryOf(builder).toKnexQuery();

  return knexBuilder
    .join(rows, (join: KnexBuilder) => {
      idColumns.forEach((column, i) => {
        join.on(`${PICKED_ROWS_ALIAS}.id${i}`, `${tableRef}.${column}`);
      });
    })
    .update(qualifyColumns(json, tableRef));
}

// `table` is the table of the json columns that the values are built from, for
// the statements in which a column alone is ambiguous.
function convertFieldExpressionsToRaw(
  builder: QueryBuilder,
  json: Record<string, unknown>,
  table: string | null = null,
): Record<string, unknown> {
  const knex = builder.knex();
  const convertedJson: Record<string, unknown> = {};

  for (const key of keysInWriteOrder(json)) {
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
      const isSql = isSqlValue(val);
      // When the column is set by an earlier key, that expression is used instead.
      const target =
        convertedJson[parsed.column] ||
        (table === null ? parsed.column : `${table}.${parsed.column}`);
      const isFirstSet = !convertedJson[parsed.column];

      if (!isSql) {
        val = toJsonText(val);
      }

      const dialect = getJsonDialect(knex, key);

      if (dialect === 'sqlite') {
        // `json(?)` makes the value JSON, which `json_set()` nests instead of
        // storing a string. SQLite's path syntax is MySQL's.
        const empty = access[0].type === 'array' ? 'json_array()' : 'json_object()';
        const column = isFirstSet ? `COALESCE(??, ${empty})` : '??';
        const value = isSql ? '?' : 'json(?)';

        convertedJson[parsed.column] = knex.raw(`json_set(${column}, ?, ${value})`, [
          target,
          toMySqlJsonPath(access),
          val,
        ] as RawBinding[]);
      } else if (dialect === 'mysql') {
        const empty = access[0].type === 'array' ? 'JSON_ARRAY()' : 'JSON_OBJECT()';
        const column = isFirstSet ? `COALESCE(??, ${empty})` : '??';
        const value = isSql ? '?' : toJsonSql('?', knex);

        convertedJson[parsed.column] = knex.raw(`JSON_SET(${column}, ?, ${value})`, [
          target,
          toMySqlJsonPath(access),
          val,
        ] as RawBinding[]);
      } else {
        const empty = access[0].type === 'array' ? `'[]'::jsonb` : `'{}'::jsonb`;
        const column = isFirstSet ? `COALESCE(??, ${empty})` : '??';
        const value = isSql ? 'to_jsonb(?)' : '?';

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

export {
  UpdateOperation,
  convertFieldExpressionsToRaw,
  hasSqlValue,
  removeFieldExpressions,
  sqlValuesOf,
  updatePickedRows,
};
