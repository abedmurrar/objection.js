import {
  UpdateOperation,
  convertFieldExpressionsToRaw,
  hasSqlValue,
  removeFieldExpressions,
  sqlValuesOf,
  updatePickedRows,
} from './UpdateOperation';
import { QueryBuilderOperation } from './QueryBuilderOperation';
import { withWhereScope } from '../whereScopes';
import { callStaticBeforeHook, callStaticAfterHook } from '../StaticHookArguments';
import { after, afterReturn, mapAfterAllReturn } from '../../utils/promiseUtils';
import { isKnexRaw, isMySql, maxBoundValues } from '../../utils/knexUtils';
import { removeOverriddenValues } from '../../model/modelQueryProps';
import { valuesKey } from '../../model/modelValues';
import {
  dateFormOf,
  isDateText,
  readEqualTexts,
  readStoredKeys,
  similarTexts,
} from '../../relations/equalTexts';
import type { Key } from '../../relations/equalTexts';
import { FloatSql, NoNumberColumns, readNumberColumns } from './numberColumns';
import { createWriteInput, renewModels } from './writeInput';
import type { NumberColumns } from './numberColumns';
import { ValidationErrorType } from '../../model/ValidationError';
import type { KnexBuilder, Model, OperationOptions, QueryBuilder, RawBinding } from './types';

// The rows of one `update` statement when `batchSize` isn't given. Each row
// adds a `when` to the `case` of each column it sets, which the database tries
// in order for every row it updates, so a statement of n rows does about n * n
// comparisons per column. Patching 10,000 rows of two columns took 130 ms on
// MySQL 8.4 and 170 ms on postgres 18 in batches of 500, 150 ms and 190 ms in
// batches of 1,000, and 450 ms and 3,200 ms in batches of 5,000.
const DEFAULT_BATCH_SIZE = 500;

// A row of the statement: the values of its id columns, and the columns it
// sets, as `$toDatabaseJson()` gives them, with the field expressions converted
// to SQL.
interface UpdateRow {
  readonly id: unknown[];
  readonly values: Record<string, unknown>;
}

// `updateMany(rows)` and `patchMany(rows)`: updates each row by its id, with one
// statement of all the rows (or one per batch of them):
//
//   update "movies" set
//     "title" = case "id" when ? then ? when ? then ? else "title" end,
//     "runtimeMinutes" = case "id" when ? then ? else "runtimeMinutes" end
//   where "id" in (?, ?)
//
// A row that doesn't set a column keeps its value, through `else`. The `else`
// also gives the `case` the type of the column on postgres, whose bound values
// have no type of their own.
//
// The models are validated like those of `update()` and `patch()`, and get the
// same `$beforeUpdate()` and `$afterUpdate()` calls. The id filter is a where
// clause of its own, see `UpdateManyIdsOperation`, so the query's other where
// clauses still apply.
class UpdateManyOperation extends UpdateOperation {
  declare models: Model[];
  declare batchSize: number;
  // The index of the row with each id.
  declare indexesById: Map<Key, number>;
  // The rows to write, read in `onBefore3()` after the hooks.
  declare rows: UpdateRow[] | null;
  // The rows of the batch that is being written, while the query runs.
  declare batch: UpdateRow[] | null;
  declare batches: UpdateRow[][] | null;
  // The `float` columns whose own values need more digits, see `onBefore3()`.
  declare numberColumns: NumberColumns;

  constructor(name: string | null, opt?: OperationOptions) {
    super(name, opt);

    this.models = [];
    this.indexesById = new Map();
    this.batchSize = (this.opt.opt?.batchSize as number | undefined) ?? DEFAULT_BATCH_SIZE;
    this.rows = null;
    this.batch = null;
    this.batches = null;
    this.numberColumns = NoNumberColumns;
  }

  onAdd(builder: QueryBuilder, args: unknown[]): boolean {
    const rows = args[0];
    const modelClass = builder.$$fields.modelClass;

    if (!Array.isArray(rows)) {
      throw new Error(`${this.name}() takes an array of rows, each with its id.`);
    }

    const batchSize = this.batchSize;

    if (!(Number.isSafeInteger(batchSize) && batchSize > 0)) {
      throw new Error(`expected batchSize option value "${batchSize}" to be a positive integer`);
    }

    this.input = createWriteInput(args);
    this.models = modelClass.ensureModelArray(rows, { ...this.modelOptions, idFindsRow: true });
    this.assertIds(builder);

    return true;
  }

  // Every row needs its id, and only one row may have it: the `case` would use
  // the first row's value, and drop the others.
  assertIds(builder: QueryBuilder): void {
    const modelClass = builder.$$fields.modelClass;
    const idProps = modelClass.getIdPropertyArray();
    const seen = new Map<Key, number>();

    for (let i = 0; i < this.models.length; ++i) {
      const model = this.models[i];
      const missing = idProps.find((prop) => model[prop] === undefined || model[prop] === null);

      if (missing !== undefined) {
        throw idError(
          builder,
          missing,
          `is required in every row of ${this.name}(): the row at index ${i} has none`,
        );
      }

      const key = valuesKey(idProps.map((prop) => model[prop]));
      const first = seen.get(key);

      if (first !== undefined) {
        throw this.sameIdError(builder, first, i);
      }

      seen.set(key, i);
    }

    this.indexesById = seen;
  }

  // Two different ids of the list can be the same one to the database, like `us`
  // and `US` on MySQL, or `'2026-01-02'` and the `Date` of that day. Only returns
  // a promise when there are ids that could be.
  assertDifferentIds(builder: QueryBuilder): void | Promise<void> {
    const groups = similarTexts([...this.indexesById.keys()]);
    const ids = this.idsWithDates(builder);

    if (groups.length !== 0 || ids.length !== 0) {
      return this.assertDifferentRows(builder, groups, ids);
    }
  }

  // The ids with a date, when the list writes them in more than one way: as a `Date`
  // and a text, or as two forms of texts.
  idsWithDates(builder: QueryBuilder): unknown[][] {
    const idProps = builder.$$fields.modelClass.getIdPropertyArray();
    const ids = this.models
      .filter((model) => idProps.some((prop) => isDate(model[prop])))
      .map((model) => idProps.map((prop) => model[prop]));
    const forms = new Set(ids.map((id) => id.map(formOfDate).join()));

    return forms.size > 1 ? ids : [];
  }

  async assertDifferentRows(
    builder: QueryBuilder,
    groups: string[][],
    idsWithDates: unknown[][],
  ): Promise<void> {
    const indexes = this.indexesById;
    const modelClass = builder.$$fields.modelClass;
    const idColumns = {
      table: builder.tableNameFor(modelClass),
      columns: modelClass.getIdColumnArray(),
    };

    if (groups.length !== 0) {
      const keyOf = await readEqualTexts(builder, idColumns, groups);

      for (const [key, index] of indexes) {
        const first = keyOf(key);

        if (first !== key) {
          throw this.sameIdError(builder, indexes.get(first)!, index);
        }
      }
    }

    const indexesOfRows = new Map<string | number, number>();

    for (const [id, storedKey] of await readStoredKeys(builder, idColumns, idsWithDates)) {
      const index = indexes.get(valuesKey(id))!;
      const other = indexesOfRows.get(storedKey);

      if (other !== undefined && other !== index) {
        throw this.sameIdError(builder, Math.min(index, other), Math.max(index, other));
      }

      indexesOfRows.set(storedKey, index);
    }
  }

  sameIdError(builder: QueryBuilder, first: number, second: number): Error {
    return idError(
      builder,
      builder.$$fields.modelClass.getIdPropertyArray()[0],
      `must be unique in ${this.name}(): the rows at index ${first} and ${second} have the same id`,
    );
  }

  // Only returns a promise when a hook does, or when it asks the database.
  onBefore2(builder: QueryBuilder, result: unknown): unknown {
    return after(this.assertDifferentIds(builder), () => this.runBeforeHooks(builder, result));
  }

  runBeforeHooks(builder: QueryBuilder, result: unknown): unknown {
    renewModels(this, builder);

    const models = this.models;
    const instanceHooks = mapAfterAllReturn(
      models,
      (model: Model) => model.$beforeUpdate(this.modelOptions, builder.context()),
      null,
    );
    const hooks = after(instanceHooks, () => callStaticBeforeHook(builder, 'beforeUpdate'));
    // The query properties are written over the values that the hooks set.
    const removed = after(hooks, () => {
      for (const model of models) {
        removeOverriddenValues(model);
      }
    });

    return afterReturn(removed, result);
  }

  // Only returns a promise when it asks the database.
  onBefore3(builder: QueryBuilder): void | PromiseLike<void> {
    this.rows = this.rowsToWrite(builder);

    if (this.rows.length === 0) {
      // Resolve the query if there is nothing to update, like `patch({})`.
      this.hasNothingToUpdate = !builder.isExplicitlyResolvedOrRejected();
      builder.resolve(0);
    }

    // Next to a string, the `case` of a column has strings only on MySQL and
    // MariaDB, and they write a `float` with six digits: the value of a row that
    // doesn't set the column, too.
    if (isMySql(builder.knex())) {
      const numberColumns = readNumberColumns(builder, columnsNextToNumberTexts(this.rows));

      return after(numberColumns, (columns) => {
        this.numberColumns = columns;
      });
    }
  }

  hasSqlValues(): boolean {
    return this.models.some(hasSqlValue);
  }

  sqlValues(): unknown[] {
    return this.models.flatMap(sqlValuesOf);
  }

  onBuild(builder: QueryBuilder): void {
    const summary = builder.$$fields.summary();

    if (summary.hasJoinOperation || summary.hasRangeOperation) {
      throw new Error(
        `${this.name}() can't have joins, limit() or offset(): it updates the rows by their ids. Filter them with where clauses of the table, like whereExists() for related rows.`,
      );
    }

    // In a where scope of its own, so that an `orWhere()` of the query can't
    // match rows that aren't in the list.
    withWhereScope(builder, () => {
      builder.addOperation(idsOperation(this), []);
    });
  }

  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const rows = this.batch ?? this.rows ?? this.rowsToWrite(builder);
    const knex = builder.knex();
    const idColumns = builder.$$fields.modelClass.getIdColumnArray();
    const update: Record<string, unknown> = {};
    // MySQL and MariaDB compare a number column and a string as doubles, which
    // takes neighbours from 2^53 on for the same.
    const hasLargeIds = isMySql(knex) && rows.some((row) => row.id.some(isLargeIntegerText));
    const isSimpleCase = idColumns.length === 1 && !hasLargeIds;

    for (const column of columnsInWriteOrder(rows)) {
      const sql: string[] = [];
      const bindings: unknown[] = [];

      if (isSimpleCase) {
        sql.push('case ??');
        bindings.push(idColumns[0]);
      } else {
        sql.push('case');
      }

      for (const row of rows) {
        if (!Object.hasOwn(row.values, column)) {
          continue;
        }

        if (isSimpleCase) {
          sql.push('when ? then ?');
          bindings.push(row.id[0], row.values[column]);
        } else {
          const conditions: string[] = [];

          for (let i = 0; i < idColumns.length; ++i) {
            const id = row.id[i];

            // The number is exact for a number column, and the string for a
            // text column.
            if (hasLargeIds && isLargeIntegerText(id)) {
              conditions.push('?? = ?');
              bindings.push(idColumns[i], BigInt(id));
            }

            conditions.push('?? = ?');
            bindings.push(idColumns[i], id);
          }

          sql.push(`when ${conditions.join(' and ')} then ?`);
          bindings.push(row.values[column]);
        }
      }

      sql.push(`else ${this.numberColumns.get(column) === FloatSql ? FloatSql : '??'} end`);
      bindings.push(column);
      update[column] = knex.raw(sql.join(' '), bindings as RawBinding[]);
    }

    if (this.pickedRowsQuery !== null) {
      // It has the ids of the batch, from the where clause of `onBuild()`.
      return updatePickedRows(knexBuilder, builder, update, this.pickedRowsQuery.clone());
    }

    return knexBuilder.update(update);
  }

  // The rows are written in batches, see `queryBatches()`. Not called for
  // `toKnexQuery()`, which shows one statement of all the rows.
  onAfterBuild(builder: QueryBuilder): void {
    this.batches = batchesOf(this.rows ?? this.rowsToWrite(builder), builder, this.batchSize);
  }

  queryBatches(builder: QueryBuilder): Iterable<unknown> | null {
    return this.batches === null ? null : this.writeBatches(this.batches);
  }

  *writeBatches(batches: UpdateRow[][]): Generator<UpdateRow[]> {
    try {
      for (const batch of batches) {
        this.batch = batch;
        yield batch;
      }
    } finally {
      this.rows = null;
      this.batch = null;
      this.batches = null;
    }
  }

  // The rows that set something. `$beforeUpdate()` can add values, so they are
  // read when the query is built.
  rowsToWrite(builder: QueryBuilder): UpdateRow[] {
    const idColumns = builder.$$fields.modelClass.getIdColumnArray();
    const rows: UpdateRow[] = [];

    for (const model of this.models) {
      const json = model.$toDatabaseJson(builder);
      const id = idColumns.map((column) => json[column]);

      if (id.some((value) => value === undefined || value === null)) {
        throw new Error(
          `${this.name}(): a row lost its id ${idColumns.join(', ')} before the update, in a hook or in $formatDatabaseJson().`,
        );
      }

      for (const column of idColumns) {
        delete json[column];
      }

      const values = convertFieldExpressionsToRaw(builder, json);

      if (Object.keys(values).length !== 0) {
        rows.push({ id, values });
      }
    }

    return rows;
  }

  // Only returns a promise when a hook does.
  onAfter2(builder: QueryBuilder, numUpdated: unknown): unknown {
    const models = this.models;
    const instanceHooks = mapAfterAllReturn(
      models,
      (model: Model) => model.$afterUpdate(this.modelOptions, builder.context()),
      null,
    );
    const result = after(instanceHooks, () =>
      callStaticAfterHook(builder, 'afterUpdate', numUpdated),
    );

    return after(result, (result: unknown) => {
      for (const model of models) {
        removeFieldExpressions(model);
      }

      return result;
    });
  }

  // The find query of the static hooks' `asFindQuery()` finds the rows of the
  // list, with the query's other where clauses.
  toFindOperation(): QueryBuilderOperation {
    const op = idsOperation(this);
    op.whereScope = {};
    return op;
  }

  clone(): this {
    const clone = super.clone();
    clone.models = this.models;
    clone.indexesById = this.indexesById;
    clone.batchSize = this.batchSize;
    return clone;
  }
}

// `where <id> in (...)` with the ids of the rows that an `UpdateManyOperation`
// writes: those of the current batch while it runs.
class UpdateManyIdsOperation extends QueryBuilderOperation {
  declare updateOperation: UpdateManyOperation;

  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const updateOp = this.updateOperation;
    const rows = updateOp.batch ?? updateOp.rows ?? updateOp.rowsToWrite(builder);
    const table = builder.tableRef();
    const columns = builder
      .modelClass()
      .getIdColumnArray()
      .map((column) => `${table}.${column}`);

    if (columns.length === 1) {
      return knexBuilder.whereIn(
        columns[0],
        rows.map((row) => row.id[0]),
      );
    }

    return knexBuilder.whereIn(
      columns,
      rows.map((row) => row.id),
    );
  }

  clone(): this {
    const clone = super.clone();
    clone.updateOperation = this.updateOperation;
    return clone;
  }
}

// The name makes it a where clause that only adds conditions with `and`, see
// `whereScopes.ts`.
function idsOperation(updateOperation: UpdateManyOperation): UpdateManyIdsOperation {
  const op = new UpdateManyIdsOperation('whereInComposite');
  op.updateOperation = updateOperation;
  return op;
}

// An integer from 2^53 on as text, as the drivers return them. MySQL has no
// integers of more digits than a `decimal` has, 65.
function isLargeIntegerText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 16 &&
    value.length <= 65 &&
    /^-?[0-9]+$/.test(value) &&
    !Number.isSafeInteger(Number(value))
  );
}

// The columns that some of the rows set to a number in a string, and others
// don't set.
function columnsNextToNumberTexts(rows: UpdateRow[]): { column: string; name: string }[] {
  return Array.from(columnsOf(rows))
    .filter(
      (column) =>
        rows.some((row) => isNumberText(row.values[column])) &&
        rows.some((row) => !Object.hasOwn(row.values, column)),
    )
    .map((column) => ({ column, name: column }));
}

function isNumberText(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value));
}

// The columns that the rows set, in the order they first appear. MySQL and MariaDB set them
// from left to right, so a SQL value comes before the columns that its row has after it, which
// it can read, also when an earlier row has only those.
function columnsInWriteOrder(rows: UpdateRow[]): string[] {
  const columns: string[] = [];
  const known = new Set<string>();

  for (const { values } of rows) {
    const rowColumns = Object.keys(values);

    for (const [i, column] of rowColumns.entries()) {
      if (known.has(column)) {
        continue;
      }

      const next = isKnexRaw(values[column])
        ? rowColumns.slice(i + 1).find((it) => known.has(it))
        : undefined;

      columns.splice(next === undefined ? columns.length : columns.indexOf(next), 0, column);
      known.add(column);
    }
  }

  return columns;
}

// The columns that the rows set.
function columnsOf(rows: UpdateRow[]): Set<string> {
  const columns = new Set<string>();

  for (const row of rows) {
    for (const column of Object.keys(row.values)) {
      columns.add(column);
    }
  }

  return columns;
}

// Splits the rows so that no statement has more than `batchSize` rows, or more
// bound values than the database takes.
function batchesOf(rows: UpdateRow[], builder: QueryBuilder, batchSize: number): UpdateRow[][] {
  const maxValues = maxBoundValues(builder.knex());
  const batches: UpdateRow[][] = [];
  let batch: UpdateRow[] = [];
  let values = 0;

  for (const row of rows) {
    const rowValues = boundValuesOf(row);

    if (batch.length !== 0 && (batch.length === batchSize || values + rowValues > maxValues)) {
      batches.push(batch);
      batch = [];
      values = 0;
    }

    batch.push(row);
    values += rowValues;
  }

  if (batch.length !== 0) {
    batches.push(batch);
  }

  return batches;
}

// The values that a row binds: its id in the where clause, and its id and its
// value in the `case` of each column it sets.
function boundValuesOf(row: UpdateRow): number {
  let count = row.id.length;

  for (const column of Object.keys(row.values)) {
    const value = row.values[column] as { bindings?: unknown[] } | null;
    count += row.id.length + (isKnexRaw(value) ? (value!.bindings?.length ?? 0) : 1);
  }

  return count;
}

function isDate(value: unknown): boolean {
  return value instanceof Date || isDateText(value);
}

function formOfDate(value: unknown): string {
  return value instanceof Date ? 'Date' : typeof value === 'string' ? dateFormOf(value) : '';
}

function idError(builder: QueryBuilder, property: string, message: string): Error {
  const item = { message, keyword: null, params: { property } };

  return builder.$$fields.modelClass.createValidationError({
    type: ValidationErrorType.ModelValidation,
    data: { [property]: [item] },
  });
}

export { UpdateManyOperation };
