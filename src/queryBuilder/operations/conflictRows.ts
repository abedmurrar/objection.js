import { chunk, isObject, isString } from '../../utils/objectUtils';
import { isKnexQueryBuilder, isKnexRaw, isMySql } from '../../utils/knexUtils';
import { readDatabaseRows } from '../../model/modelJsonAttributes';
import type { Model, QueryBuilder, RawBinding } from './types';

type DatabaseRow = Record<string, unknown>;

// The models of one query of `mergeRowsByQuery()`. It compares each row it finds
// with the keys of these models, so a query of n models does about n * n / 2
// comparisons, like a statement of `patchMany()`.
const MODELS_PER_QUERY = 500;

function getConflictColumns(builder: QueryBuilder): string[] {
  // `onConflict` is a `KnexOperation`, which has `args`.
  const op = builder.findOperation('onConflict') as { args?: unknown[] } | null;

  if (!op) {
    return [];
  }

  const arg = op.args ? op.args[0] : undefined;
  const columns = Array.isArray(arg) ? arg : [arg];

  // Raw conflict targets (or no target at all) can't be used for matching.
  return columns.every(isString) ? (columns as string[]) : [];
}

// Merges the rows returned by an insert with `onConflict()` into the models with
// matching key values. Models whose rows were not returned are left untouched.
// Rows that can't be matched throw. Returns the models, or a promise of them when
// it has to ask the database.
function mergeMatchingRows(
  builder: QueryBuilder,
  models: Model[],
  rows: DatabaseRow[],
): Model[] | Promise<Model[]> {
  // Without a `returning` clause of the user, a MariaDB insert that can't match
  // its rows leaves the models without ids, as before it read them.
  const skipUnmatched = isMySql(builder.knex()) && !builder.has(/returning/);
  const jsons = models.map((model) => model.$toDatabaseJson(builder) as DatabaseRow);
  const idColumns = builder.$$fields.modelClass.getIdColumnArray();

  // Use the conflict columns, or else the identifiers, to match the rows to
  // the models. The columns must be present in the input and the result.
  const keyColumns = [getConflictColumns(builder), idColumns].find((columns) => {
    return (
      columns.length > 0 &&
      columns.every((col) => {
        return (
          rows.every((row) => row[col] !== undefined) &&
          jsons.every((json) => json[col] !== undefined)
        );
      })
    );
  });

  if (!keyColumns) {
    if (skipUnmatched) {
      return models;
    }

    throw createMatchError();
  }

  const indicesByKey = new Map<string, number[]>();

  jsons.forEach((json, index) => {
    // Only the database knows the value of a `raw()` or a subquery. The index is
    // a key that no row has, so `mergeRowsByQuery()` finds the row.
    const key = keyColumns.some((col) => isSqlValue(json[col]))
      ? `${index}`
      : createKey(json, keyColumns);
    const indices = indicesByKey.get(key);

    if (indices) {
      indices.push(index);
    } else {
      indicesByKey.set(key, [index]);
    }
  });

  const unmatchedRows: DatabaseRow[] = [];

  for (const row of rows) {
    const index = indicesByKey.get(createKey(row, keyColumns))?.shift();

    if (index === undefined) {
      unmatchedRows.push(row);
    } else {
      models[index].$setDatabaseJson(row);
    }
  }

  if (unmatchedRows.length === 0) {
    return models;
  }

  // The other models, in the order of the input.
  const indices = Array.from(indicesByKey.values())
    .flat()
    .sort((a, b) => a - b);
  const others = indices.map((index) => ({ model: models[index], json: jsons[index] }));

  return mergeRowsByQuery(builder, others, unmatchedRows, keyColumns).then((mergedAll) => {
    if (!mergedAll && !skipUnmatched) {
      throw createMatchError();
    }

    return models;
  });
}

// Merges the rows whose key the database returns in another form than the model
// has it: a `date` as a `Date` for `'2026-01-01'`, a `numeric` as `'1.50'` for
// `1.5`, or a `uuid` in lower case. The database compares the keys, which is
// right for every type, and returns those of its rows in the form of `rows`:
//
//   select "day", case when "day" = ? then 0 when "day" = ? then 1 end as "modelindex"
//   from "views" where "day" in (?, ?)
//
// Resolves to whether all the rows were merged.
async function mergeRowsByQuery(
  builder: QueryBuilder,
  models: { model: Model; json: DatabaseRow }[],
  rows: DatabaseRow[],
  keyColumns: string[],
): Promise<boolean> {
  const knex = builder.knex();
  const rowsByKey = new Map(rows.map((row) => [createKey(row, keyColumns), row]));
  const condition = keyColumns.map(() => '?? = ?').join(' and ');

  // Two rows with one key: a unique key can't tell them apart.
  if (rowsByKey.size !== rows.length) {
    return false;
  }

  for (const batch of chunk(models, MODELS_PER_QUERY)) {
    const cases = batch.map((_, index) => `when ${condition} then ${index}`);
    const bindings = batch.flatMap(({ json }) => keyColumns.flatMap((col) => [col, json[col]]));
    const query = (builder.$$fields.modelClass.query() as QueryBuilder)
      .childQueryOf(builder)
      .table(builder.tableName())
      .select(
        ...keyColumns,
        knex.raw(`case ${cases.join(' ')} end as ??`, [...bindings, 'modelindex'] as RawBinding[]),
      )
      .whereInComposite(
        keyColumns,
        batch.map(({ json }) => keyColumns.map((col) => json[col])),
      );
    const found: DatabaseRow[] = await query.toKnexQuery();

    for (const { modelindex, ...key } of found) {
      const row = rowsByKey.get(createKey(key, keyColumns));

      if (row !== undefined && modelindex !== null) {
        const { model } = batch[Number(modelindex)];
        rowsByKey.delete(createKey(key, keyColumns));
        readDatabaseRows(builder.$$fields.knex(), setDatabaseRow, model, row);
      }
    }

    if (rowsByKey.size === 0) {
      return true;
    }
  }

  return false;
}

function setDatabaseRow(model: Model, row: DatabaseRow): void {
  model.$setDatabaseJson(row);
}

function createKey(row: DatabaseRow, keyColumns: string[]): string {
  return JSON.stringify(keyColumns.map((col) => normalizeKey(row[col])));
}

function isSqlValue(value: unknown): boolean {
  return isObject(value) && (!!isKnexRaw(value) || isKnexQueryBuilder(value));
}

function normalizeKey(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  } else if (isObject(value)) {
    return JSON.stringify(value);
  } else {
    return String(value);
  }
}

function createMatchError(): Error {
  return new Error(
    'Could not match the rows returned by an insert with `onConflict()` to the inserted models. ' +
      'Pass the conflict columns to `onConflict()` and make sure they are returned, or provide ' +
      'the identifiers of the inserted models.',
  );
}

export { getConflictColumns, mergeMatchingRows };
