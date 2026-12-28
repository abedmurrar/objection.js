import { hash } from 'node:crypto';
import { QueryBuilderOperation } from './QueryBuilderOperation';
import { withWhereScope } from '../whereScopes';
import { JoinEagerOperation } from './eager/JoinEagerOperation';
import { isObject } from '../../utils/objectUtils';
import { isPromise } from '../../utils/promiseUtils';
import { ValidationErrorType } from '../../model/ValidationError';
import { isMySql, isMsSql, sortsNullsLast } from '../../utils/knexUtils';
import type { Model, OperationOptions, QueryBuilder } from './types';

// The longest cursor that `cursorPage()` decodes. A cursor holds one value per
// sort column, so a longer one isn't a cursor that `cursorPage()` made.
const MAX_CURSOR_LENGTH = 4096;

// The methods that set what a query reads from.
const TableMethods =
  /^(from|fromRaw|into|table|with|withRaw|withRecursive|withMaterialized|withNotMaterialized)$/;

// The columns of MySQL and MariaDB that sort by a number that isn't the value
// the drivers return, with the SQL of that number: an `enum` sorts by the
// position of its value, a `set` by its bits, and a `float` is returned with
// six digits. `?? + 0` isn't for every column: MariaDB has none of a `uuid`.
// The position comes with the value, like `2 active`, see `Position`.
const PositionSql = "concat(cast(?? as unsigned), ' ', ??)";
const FloatSql = '?? + 0e0';

type NumberColumns = ReadonlyMap<string, string>;
const NoNumberColumns: NumberColumns = new Map();

// The types of the columns of a result, as mysql, mysql2 and mariadb have them.
const FLOAT_TYPE = 4;
const ENUM_OR_SET_FLAGS = 256 | 2048;

// The value of an `enum` or a `set` column in a cursor. The rows after it are
// found by the position, and the rows with the same value by the value, which
// an index can find.
class Position {
  declare position: unknown;
  declare value: string;

  constructor(position: unknown, value: string) {
    this.position = position;
    this.value = value;
  }
}

interface CursorKey {
  // The column as the query sorts by it, maybe with the table.
  column: string;
  // The column without the table.
  name: string;
  // The property of the models that holds its value.
  property: string;
  desc: boolean;
  // Whether the rows without a value come before the others in the order.
  nullsFirst: boolean;
  // Whether a row can have no value. The id columns always have one.
  nullable: boolean;
}

interface CursorPage {
  results: unknown;
  next: string | null;
}

// `cursorPage(limit, after)`: the rows after the cursor, in the order of the
// query's `orderBy()` columns and then the id columns, and a cursor for the
// next page. No count query, and as fast on the last page as on the first.
//
// The rows whose first sort column is null are a part of their own at the start
// or the end of the order. A page reads the rest of the part that the cursor is
// in, and a page that isn't full by then reads the other part with a second
// query, if it comes after. In one query, `a >= ? or a is null` isn't a range
// of an index on every database, and a page deep in the result would read all
// the rows before it.
//
// MySQL and MariaDB have no ranges of an `enum` or a `set` either, only single
// values. So the rows with the cursor's value are a part of their own, and the
// rows after them are the other part.
class CursorPageOperation extends QueryBuilderOperation {
  declare limit: number;
  declare after: string | null;
  declare keys: CursorKey[];
  declare next: string | null;
  // The values of the sort columns of the last row of the page as the
  // database writes them as text, see `onBuild()`.
  declare lastRowText: unknown[] | null;
  // Whether the part of the order after the cursor's may have rows.
  declare hasOtherPart: boolean;
  // Whether the query being built reads that part.
  declare readsOtherPart: boolean;
  // The sort columns whose cursor value is a number, see `readNumberColumns()`.
  declare numberColumns: NumberColumns;

  constructor(name: string | null, opt?: OperationOptions) {
    super(name, opt);
    this.limit = 0;
    this.after = null;
    this.keys = [];
    this.next = null;
    this.lastRowText = null;
    this.hasOtherPart = false;
    this.readsOtherPart = false;
    this.numberColumns = NoNumberColumns;
  }

  onAdd(_: QueryBuilder, args: unknown[]): boolean {
    const [limit, after] = args;

    if (!Number.isSafeInteger(limit) || (limit as number) < 1) {
      throw new Error(`cursorPage(): the limit must be a positive integer, got ${String(limit)}.`);
    }

    if (after !== undefined && after !== null && typeof after !== 'string') {
      throw new Error('cursorPage(): the cursor must be a string, null or undefined.');
    }

    this.limit = limit as number;
    this.after = (after as string | null | undefined) ?? null;

    // The first page is always one query, and stays on the shorter path of
    // queries without `onAfterBuild` hooks.
    if (this.after !== null) {
      this.onAfterBuild = noop;
      this.queryBatches = this.partBatches;
      this.hooksPerInstance();
    }

    return true;
  }

  // Fails before the other hooks run, like the one of `withGraphJoined()` that
  // reads the columns of the tables.
  onBefore1(builder: QueryBuilder, result: unknown): unknown {
    assertCursorPageable(builder);
    return result;
  }

  // After the `beforeFind()` hooks, which can add an `orderBy()`.
  onBefore3(builder: QueryBuilder, result: unknown): unknown {
    const numberColumns = isMySql(builder.knex())
      ? readNumberColumns(builder, sortKeys(builder))
      : NoNumberColumns;

    if (isPromise(numberColumns)) {
      return numberColumns.then((columns) => {
        this.numberColumns = columns as NumberColumns;
        return result;
      });
    }

    this.numberColumns = numberColumns as NumberColumns;
    return result;
  }

  // Checks the operations that `onBuild()` added, too.
  onBuild(builder: QueryBuilder): void {
    assertCursorPageable(builder);

    const keys = cursorKeys(builder);
    this.keys = keys;

    if (this.after !== null) {
      const values = decodeCursor(builder, this.after, keys);
      const [first] = keys;
      const isInNulls = values[0] === null;
      const isValuePart = values[0] instanceof Position && keys.length > 1;
      this.hasOtherPart = isValuePart || (first.nullable && first.nullsFirst === isInNulls);

      withWhereScope(builder, () =>
        // Called each time that the query is built, see `partBatches()`.
        builder.where((qb: QueryBuilder) => {
          if (!this.readsOtherPart) {
            whereAfter(qb, keys, values, isValuePart);
          } else if (isValuePart) {
            whereValueAfter(qb, first, values[0]);
          } else if (isInNulls) {
            qb.whereNotNull(first.column);
          } else {
            qb.whereNull(first.column);
          }
        }),
      );
    }

    // One row more than the page tells if there's a next page.
    builder.limit(this.limit + 1);

    // The sort columns again, as text. The drivers return timestamps as
    // `Date`s, which have milliseconds, and a column can have microseconds:
    // a cursor of the rounded value would return the rows of the same
    // millisecond on every page. Integers from 2^53 on are rounded, too.
    // `onRawResult()` takes the text of the last row, and removes the columns
    // before the rows become models.
    const knex = builder.knex();
    const textType = isMySql(knex) ? 'char' : isMsSql(knex) ? 'nvarchar(max)' : 'text';

    if (!builder.hasSelects()) {
      builder.select(`${builder.tableRef()}.*`);
    }

    builder.select(
      keys.map((key, i) => {
        const value = this.numberColumns.get(key.name) ?? '??';
        const columns = value === PositionSql ? [key.column, key.column] : [key.column];
        return knex.raw(`cast(${value} as ${textType}) as ${textColumn(i)}`, columns);
      }),
    );
  }

  // The `queryBatches` hook of a page after a cursor, see `onAdd()`.
  partBatches(): Iterable<unknown> | null {
    return this.hasOtherPart ? this.readParts() : null;
  }

  *readParts(): Generator<undefined, void, unknown> {
    const rows = yield;

    if (Array.isArray(rows) && rows.length <= this.limit) {
      this.readsOtherPart = true;

      try {
        yield;
      } finally {
        this.readsOtherPart = false;
      }
    }
  }

  onRawResult(_: QueryBuilder, rows: unknown): unknown {
    this.lastRowText = null;

    if (!Array.isArray(rows)) {
      return rows;
    }

    if (rows.length > this.limit) {
      const row = rows[this.limit - 1] as Record<string, unknown>;
      this.lastRowText = this.keys.map((_, i) => row[textColumn(i)]);
    }

    for (const row of rows as Record<string, unknown>[]) {
      for (let i = 0, l = this.keys.length; i < l; ++i) {
        delete row[textColumn(i)];
      }
    }

    return rows;
  }

  // Before the relations are loaded and the `afterFind()` hooks run, so that
  // they only see the models of the page.
  onAfter1(builder: QueryBuilder, result: unknown): unknown {
    this.next = null;

    if (Array.isArray(result) && result.length > this.limit) {
      result.length = this.limit;
      this.next = encodeCursor(
        builder,
        this.keys,
        result[result.length - 1] as Model,
        this.lastRowText,
        this.numberColumns,
      );
    }

    return result;
  }

  onAfter3(_: QueryBuilder, results: unknown): CursorPage {
    return { results, next: this.next };
  }

  clone(): this {
    const clone = super.clone();
    clone.limit = this.limit;
    clone.after = this.after;
    clone.keys = this.keys;
    clone.next = this.next;
    clone.lastRowText = this.lastRowText;
    clone.hasOtherPart = this.hasOtherPart;
    clone.numberColumns = this.numberColumns;
    return clone;
  }
}

function noop(): void {}

function assertCursorPageable(builder: QueryBuilder): void {
  let reason: string | null = null;

  if (!builder.isFind()) {
    reason = 'only queries that find rows can be paged';
  } else if (builder.has(/^(limit|offset|range|first)$/)) {
    reason =
      "it sets the limit itself, and can't be used with limit(), offset(), page(), range() or first()";
  } else if (
    builder.hasWithGraph() &&
    builder.operationsSummary().eagerOperation instanceof JoinEagerOperation
  ) {
    reason =
      "it can't be used with withGraphJoined(), whose rows aren't one per model. Use withGraphFetched()";
  }

  if (reason !== null) {
    throw new Error(`cursorPage(): ${reason}.`);
  }
}

// The columns of the query's `orderBy()` calls.
function sortKeys(builder: QueryBuilder): CursorKey[] {
  const modelClass = builder.resultModelClass();
  const keys: CursorKey[] = [];

  builder.forEachOperation(/^orderBy/, (op) => {
    if (op.name !== 'orderBy') {
      throw new Error(
        `cursorPage(): it can't be used with ${op.name}(), only with orderBy() columns.`,
      );
    }

    const args = (op as unknown as { args: unknown[] }).args;

    if (Array.isArray(args[0])) {
      for (const item of args[0]) {
        if (typeof item === 'string') {
          keys.push(createKey(builder, modelClass, item, undefined, undefined));
        } else if (isObject(item) && typeof (item as { column?: unknown }).column === 'string') {
          const { column, order, nulls } = item as {
            column: string;
            order?: unknown;
            nulls?: unknown;
          };
          keys.push(createKey(builder, modelClass, column, order, nulls));
        } else {
          throw orderByError();
        }
      }
    } else if (typeof args[0] === 'string') {
      keys.push(createKey(builder, modelClass, args[0], args[1], args[2]));
    } else {
      throw orderByError();
    }
  });

  return keys;
}

// The sort columns of the query, then the id columns that aren't among them,
// so that every row has its own place in the order.
function cursorKeys(builder: QueryBuilder): CursorKey[] {
  const modelClass = builder.resultModelClass();
  const tableRef = builder.tableRef();
  const keys = sortKeys(builder);

  for (const idColumn of modelClass.getIdColumnArray()) {
    const sorted = keys.some(
      (key) => key.column === idColumn || key.column === `${tableRef}.${idColumn}`,
    );

    if (!sorted) {
      const column = `${tableRef}.${idColumn}`;
      builder.orderBy(column, 'asc');
      keys.push(createKey(builder, modelClass, column, 'asc', undefined));
    }
  }

  return keys;
}

function createKey(
  builder: QueryBuilder,
  modelClass: ReturnType<QueryBuilder['resultModelClass']>,
  column: string,
  order: unknown,
  nulls: unknown,
): CursorKey {
  if (order !== undefined && order !== null && !/^(asc|desc)$/i.test(String(order))) {
    throw new Error(`cursorPage(): the order of ${column} must be 'asc' or 'desc'.`);
  }

  const dot = column.lastIndexOf('.');
  const columnName = dot === -1 ? column : column.slice(dot + 1);

  // The value of a sort column is read from the models, which only have the
  // columns of the query's table under their property names. A column of a
  // joined table could be another one with the same name.
  if (dot !== -1) {
    const table = column.slice(0, dot);

    if (table !== builder.tableRef() && table !== builder.tableName()) {
      throw new Error(
        `cursorPage(): it can only sort by the columns of ${builder.tableRef()}, not ${column}.`,
      );
    }
  }

  const desc = typeof order === 'string' && order.toLowerCase() === 'desc';

  return {
    column,
    name: columnName,
    property: modelClass.columnNameToPropertyName(columnName),
    desc,
    // `orderBy()` has checked `nulls`: 'first', 'last' or nothing.
    nullsFirst: nulls ? nulls === 'first' : sortsNullsLast(builder.knex()) === desc,
    nullable: !modelClass.getIdColumnArray().includes(columnName),
  };
}

// The number columns of the tables that were read, for each knex configuration
// (transactions share the configuration of their knex).
const knownNumberColumns = new WeakMap<object, Map<string, NumberColumns>>();
const MAX_KNOWN_TABLES = 1000;

interface ResultColumn {
  columnType?: unknown;
  type?: unknown;
  flags?: unknown;
}

interface KnexEvents {
  on(
    event: 'query-response',
    listener: (response: unknown, query: { response?: unknown }) => void,
  ): PromiseLike<unknown>;
}

// Which of the sort columns are number columns. Asks the database once for each
// table and its sort columns: the drivers return the types with a result, and
// one without rows is enough.
function readNumberColumns(
  builder: QueryBuilder,
  keys: CursorKey[],
): NumberColumns | Promise<NumberColumns> {
  if (keys.length === 0) {
    return NoNumberColumns;
  }

  const query = () =>
    builder
      .modelClass()
      .query()
      .childQueryOf(builder)
      .copyFrom(builder, TableMethods)
      .select(keys.map((key) => key.column))
      .limit(0)
      .toKnexQuery();

  const { config } = builder.knex().client;
  let tables = knownNumberColumns.get(config);

  if (tables === undefined || tables.size >= MAX_KNOWN_TABLES) {
    tables = new Map();
    knownNumberColumns.set(config, tables);
  }

  const table = builder.has(TableMethods)
    ? query().toSQL().sql
    : JSON.stringify([
        builder.internalOptions().schema,
        builder.tableName(),
        keys.map((key) => key.name),
      ]);
  const known = tables.get(table);

  return known ?? askNumberColumns(query(), keys, tables, table);
}

async function askNumberColumns(
  query: KnexEvents,
  keys: CursorKey[],
  tables: Map<string, NumberColumns>,
  table: string,
): Promise<NumberColumns> {
  let types: unknown;

  await query.on('query-response', (_, { response }) => {
    // `[rows, columns]`
    types = Array.isArray(response) ? response[1] : undefined;
  });

  const columns = new Map<string, string>();

  if (Array.isArray(types) && types.length === keys.length) {
    for (const [i, { columnType, type, flags }] of (types as ResultColumn[]).entries()) {
      if (typeof flags === 'number' && (flags & ENUM_OR_SET_FLAGS) !== 0) {
        columns.set(keys[i].name, PositionSql);
      } else if ((columnType ?? type) === FLOAT_TYPE) {
        columns.set(keys[i].name, FloatSql);
      }
    }
  }

  tables.set(table, columns);
  return columns;
}

function orderByError(): Error {
  return new Error(
    'cursorPage(): the orderBy() arguments must be column names, optionally with an order.',
  );
}

// `a > ? or (a = ? and b > ?) or ...`, with `<` for descending columns, which
// works on every database and with mixed directions. The first column also gets
// `a >= ?`, or `a is null`, so that the database can use an index on it for the
// range, and only the rows of the cursor's part of the order are found.
//
// With `isValuePart`, those are the rows with the cursor's value of an `enum` or
// a `set`. `a in (?, '')` finds them, without the rows of `''` that `a >= ?`
// leaves out: MariaDB 10 doesn't read the rows of `a = ?` in the order of the
// index, it reads and sorts all of them. That took 24 ms instead of 0.3 ms for
// a page of 33,000 rows with the same value.
function whereAfter(
  qb: QueryBuilder,
  keys: CursorKey[],
  values: unknown[],
  isValuePart: boolean,
): void {
  const first = keys[0];

  if (values[0] === null) {
    qb.whereNull(first.column);
  } else if (isValuePart) {
    const { position, value } = values[0] as Position;
    qb.whereIn(first.column, [value, '']).where(first.column, '>=', position);
  } else {
    qb.where(first.column, first.desc ? '<=' : '>=', orderValue(values[0]));
  }

  // There is always a condition here, as the id columns are never null.
  qb.where((or: QueryBuilder) => {
    const start = isValuePart ? 1 : 0;

    for (let i = start; i < keys.length; ++i) {
      const { column, nullsFirst } = keys[i];

      // The rows after the nulls of the first column are the other part, and
      // nothing comes after nulls that are last.
      if (values[i] === null && (i === 0 || !nullsFirst)) {
        continue;
      }

      or.orWhere((and: QueryBuilder) => {
        for (let j = start; j < i; ++j) {
          if (values[j] === null) {
            and.whereNull(keys[j].column);
          } else {
            and.where(keys[j].column, equalValue(values[j]));
          }
        }

        if (values[i] === null) {
          and.whereNotNull(column);
        } else if (i === 0) {
          and.where(column, keys[i].desc ? '<' : '>', orderValue(values[i]));
        } else {
          whereValueAfter(and, keys[i], values[i]);
        }
      });
    }
  });
}

// The rows whose column comes after `value`, with the nulls if they do.
function whereValueAfter(qb: QueryBuilder, key: CursorKey, value: unknown): void {
  const { column, desc, nullsFirst, nullable } = key;
  const operator = desc ? '<' : '>';

  if (nullsFirst || !nullable) {
    qb.where(column, operator, orderValue(value));
  } else {
    qb.where((after: QueryBuilder) =>
      after.where(column, operator, orderValue(value)).orWhereNull(column),
    );
  }
}

// What a column is compared with to find the rows with the value of a cursor.
function equalValue(value: unknown): unknown {
  return value instanceof Position ? value.value : value;
}

// What a column is compared with to find the rows before or after it.
function orderValue(value: unknown): unknown {
  return value instanceof Position ? value.position : value;
}

// The alias of the text of the `i`th sort column. Lowercase without
// underscores, so that identifier mappers like `knexSnakeCaseMappers()`
// keep it as it is.
function textColumn(i: number): string {
  return `objectioncursortext${i}`;
}

// Tells the sort columns of a cursor from those of another query. Without the
// names, which a client could read, and without the directions: a query with
// the opposite ones reads the rows before the cursor.
function hashOfColumns(keys: CursorKey[]): string {
  return hash('sha256', JSON.stringify(keys.map((key) => key.name)), 'base64url').slice(0, 8);
}

// A cursor is `{ "k": hashOfColumns(), "v": the values of the sort columns of
// the last row of a page }`, as base64url-encoded JSON. Dates are kept as `{ "$date": iso string, "$text":
// the value as the database writes it }`: the text keeps the microseconds that
// the `Date` loses, and is what the next page compares with. Numbers that the
// drivers don't return as the database sorts them are `{ "$number": text }`,
// with the value of an `enum` or a `set` as `$text`.
function encodeCursor(
  builder: QueryBuilder,
  keys: CursorKey[],
  model: Model,
  text: unknown[] | null,
  numberColumns: NumberColumns,
): string {
  const values = keys.map((key, i) => {
    const value = (model as Record<string, unknown>)[key.property];

    if (value === undefined) {
      throw new Error(
        `cursorPage(): the rows have no ${key.property} property for the sort column ${key.column}. Select the column.`,
      );
    }

    if (value === null) {
      if (key.nullable) {
        return null;
      }

      throw new Error(`cursorPage(): the id column ${key.column} is null in a row.`);
    }

    const exact = text !== null ? text[i] : null;

    if (numberColumns.get(key.name) === PositionSql && typeof exact === 'string') {
      const space = exact.indexOf(' ');
      return { $number: exact.slice(0, space), $text: exact.slice(space + 1) };
    }

    if (typeof exact === 'string' && isNumberText(exact)) {
      const isRounded = typeof value === 'number' && Math.abs(value) > Number.MAX_SAFE_INTEGER;

      if (numberColumns.has(key.name) || (isRounded && !exact.includes('e'))) {
        return { $number: exact };
      }
    }

    if (value instanceof Date) {
      return typeof exact === 'string' && isDateText(exact)
        ? { $date: value.toISOString(), $text: exact }
        : { $date: value.toISOString() };
    }

    if (typeof value === 'bigint') {
      return value.toString();
    }

    if (!isCursorScalar(value)) {
      throw new Error(
        `cursorPage(): the sort column ${key.column} has a value that isn't a string, number, boolean or date.`,
      );
    }

    return value;
  });

  return Buffer.from(JSON.stringify({ k: hashOfColumns(keys), v: values })).toString('base64url');
}

function decodeCursor(builder: QueryBuilder, cursor: string, keys: CursorKey[]): unknown[] {
  let values: unknown = null;

  if (cursor.length <= MAX_CURSOR_LENGTH && /^[A-Za-z0-9_-]+$/.test(cursor)) {
    try {
      values = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    } catch {
      values = null;
    }
  }

  // The cursors of older versions are only the array of the values.
  if (isObject(values) && !Array.isArray(values)) {
    const { k, v } = values as { k?: unknown; v?: unknown };
    values = k === hashOfColumns(keys) ? v : null;
  }

  if (!Array.isArray(values) || values.length !== keys.length) {
    throw invalidCursor(builder);
  }

  return values.map((value, i) => {
    if (isCursorScalar(value) || (value === null && keys[i].nullable)) {
      return value;
    }

    if (isObject(value)) {
      const props = Object.keys(value as object);
      const {
        $date: date,
        $text: text,
        $number: number,
      } = value as { $date?: unknown; $text?: unknown; $number?: unknown };

      const hasText = props.length === 2 && props.includes('$text');

      if ((props.length === 1 || hasText) && typeof number === 'string' && isNumberText(number)) {
        const exact = numberOfText(builder, number);

        if (!hasText) {
          return exact;
        }

        if (typeof text === 'string') {
          return new Position(exact, text);
        }
      }

      if ((props.length === 1 || hasText) && typeof date === 'string') {
        const parsed = new Date(date);

        if (!Number.isNaN(parsed.getTime())) {
          if (!hasText) {
            return parsed;
          }

          // Compared as the database's own text of the value, bound like
          // every value of a cursor.
          if (typeof text === 'string' && isDateText(text)) {
            return text;
          }
        }
      }
    }

    throw invalidCursor(builder);
  });
}

// A date or a timestamp as databases write them, like `2026-01-01
// 12:00:00.123456+00`.
function isDateText(value: string): boolean {
  return value.length <= 40 && /^[0-9][0-9 :.T+Z-]*$/.test(value);
}

// A number as databases write it, like `-1.5` or `1e300`.
function isNumberText(value: string): boolean {
  return value.length <= 100 && /^-?[0-9]+(\.[0-9]+)?(e[+-]?[0-9]+)?$/.test(value);
}

// The value to bind for a number of a cursor. An integer is bound as a number,
// as an `enum` is only compared by its position with a number. Others stay
// text, which the databases read with all its digits.
function numberOfText(builder: QueryBuilder, text: string): number | bigint | string {
  if (!/^-?[0-9]+$/.test(text)) {
    return text;
  }

  const value = Number(text);

  if (Number.isSafeInteger(value)) {
    return value;
  }

  // MySQL compares an integer column and a string as doubles.
  return isMySql(builder.knex()) ? BigInt(text) : text;
}

function isCursorScalar(value: unknown): boolean {
  return (
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function invalidCursor(builder: QueryBuilder): Error {
  return builder.modelClass().createValidationError({
    type: ValidationErrorType.InvalidCursor,
    message: 'cursorPage(): invalid cursor.',
    data: {},
  });
}

export { CursorPageOperation };
