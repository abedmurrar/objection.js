import type { Knex } from 'knex';
import { RawBuilder, normalizeRawArgs } from './RawBuilder';
import { ref, type ReferenceBuilder } from './ReferenceBuilder';
import { val } from './ValueBuilder';
import { expression, type ExpressionQueryBuilder } from './expressions';
import { asArray, asSingle, isNumber, isObject, isPlainObject } from '../utils/objectUtils';
import { getDialect, isMySql, isMariaDb, isPostgres, isSqlite } from '../utils/knexUtils';
import { hasQueryBuilderMarker } from '../utils/markers';
import { limitedInSubquery } from './transformations/derivedTable';
import type { QueryBuilder } from './QueryBuilder';
import { checkCastType } from '../utils/castType';
import { copyBuilder } from '../utils/copyBuilder';
import { jsonCastsForDialect, JSON_CAST } from '../utils/mysqlJsonPath';
import {
  FUNCTIONS,
  MARIADB_UNSUPPORTED,
  SQLITE_UNSUPPORTED,
  buildOrderBy,
  type FunctionOptions,
} from './functions/mysql';

// The options of `over()`.
interface OverOptions {
  partitionBy?: unknown;
  orderBy?: unknown;
  // The frame, `[start, end]`: a negative number is that many rows (or values
  // of `orderBy`, for `range`) before the current one, 0 the current row, a
  // positive number after it, and `null` unbounded.
  rows?: unknown;
  range?: unknown;
}

const OVER_OPTIONS = new Set(['partitionBy', 'orderBy', 'rows', 'range']);

class FunctionBuilder extends RawBuilder {
  declare _mysqlFunction: string | null;
  declare _mariaDbError: string | null;
  // The name of a helper that SQLite doesn't have.
  declare _notOnSqlite: string | null;
  declare _aggregated: number | '*' | null;
  declare _windowFunction: string | null;
  declare _filters: unknown[];
  declare _over: OverOptions | null;
  declare readonly isObjectionFunctionBuilder: true;

  constructor(sql: unknown, args: unknown[]) {
    super(sql, args);
    // The name of the `fn` helper of a MySQL only function.
    this._mysqlFunction = null;
    // Why the helper can't be used on MariaDB, if it can't.
    this._mariaDbError = null;
    this._notOnSqlite = null;
    // For aggregate functions, the number of the first `?`s that are aggregated,
    // or '*' for `COUNT(*)`.
    this._aggregated = null;
    // The name of the `fn` helper of a window function.
    this._windowFunction = null;
    this._filters = [];
    this._over = null;
  }

  // Only aggregates the rows that match `condition`:
  //
  //   fn.count().filter(Pet.ref('species').eq('dog'))
  //
  // is `COUNT(CASE WHEN species = 'dog' THEN 1 END)`. That works on every
  // database, unlike `FILTER (WHERE ...)`.
  filter(condition: unknown): this {
    if (this._aggregated === null) {
      throw new Error(
        'filter() only works with the aggregate functions of fn, like fn.count() and fn.sum().',
      );
    }

    const copy = copyBuilder(this);
    copy._filters = [...this._filters, condition];
    return copy;
  }

  // `fn.rowNumber().over({ partitionBy: 'ownerId', orderBy: ['createdAt', 'desc'] })`.
  over(window: OverOptions = {}): this {
    for (const key of Object.keys(window)) {
      if (!OVER_OPTIONS.has(key)) {
        throw new Error(
          `over(): unknown option "${key}". Use partitionBy, orderBy, and rows or range.`,
        );
      }
    }

    if (window.rows !== undefined && window.range !== undefined) {
      throw new Error('over(): use rows or range, not both.');
    }

    if (window.rows !== undefined) {
      checkFrame('rows', window.rows);
    } else if (window.range !== undefined) {
      checkFrame('range', window.range);
    }

    const copy = copyBuilder(this);
    copy._over = window;
    return copy;
  }

  toKnexRaw(builder: ExpressionQueryBuilder): Knex.Raw {
    const knex = builder.$$fields.knex();

    if (this._mysqlFunction && knex && !isMySql(knex)) {
      throw new Error(
        `fn.${this._mysqlFunction}() is a MySQL function and can't be used with ${getDialect(knex)}.`,
      );
    }

    // The SQL of the helpers is created before the database is known.
    if (knex && isMariaDb(knex) && this._sql.includes(JSON_CAST)) {
      const copy = copyBuilder(this);
      copy._sql = jsonCastsForDialect(this._sql, knex);
      return copy.toKnexRaw(builder);
    }

    if (this._mariaDbError && knex && isMariaDb(knex)) {
      throw new Error(this._mariaDbError);
    }

    if (this._notOnSqlite && knex && isSqlite(knex)) {
      throw new Error(`fn.${this._notOnSqlite}() doesn't exist on SQLite.`);
    }

    if (this._windowFunction && !this._over) {
      throw new Error(`fn.${this._windowFunction}() is a window function and needs over().`);
    }

    if (this._filters.length === 0 && !this._over) {
      return super.toKnexRaw(builder);
    }

    return new RawBuilder(...this._buildFilterAndOver()).as(this._as).toKnexRaw(builder);
  }

  _buildFilterAndOver(): [string, unknown[]] {
    let sql = this._sql;
    let args = this._args;

    if (this._filters.length !== 0) {
      const condition =
        this._filters.length === 1
          ? this._filters[0]
          : expression(`(${this._filters.map(() => '?').join(' AND ')})`, this._filters);

      if (this._aggregated === '*') {
        sql = sql.replace('*', 'CASE WHEN ? THEN 1 END');
        args = [condition];
      } else {
        const filtered: unknown[] = [];
        let i = 0;

        sql = sql.replace(/\?/g, () => {
          const arg = args[i++];

          // A number: `filter()` needs an aggregate, and '*' is handled above.
          if (i <= (this._aggregated as number)) {
            filtered.push(condition, arg);
            return 'CASE WHEN ? THEN ? END';
          } else {
            filtered.push(arg);
            return '?';
          }
        });

        args = filtered;
      }
    }

    if (this._over) {
      const [overSql, overArgs] = buildOver(this._over);
      sql = `${sql} OVER (${overSql})`;
      args = [...args, ...overArgs];
    }

    return [sql, args];
  }
}

// `fn.case()` is `CASE WHEN condition THEN result ... END` and `fn.case(value)` is
// `CASE value WHEN other THEN result ... END`.
class CaseBuilder extends FunctionBuilder {
  declare _hasValue: boolean;
  declare _value: unknown;
  declare _whens: [unknown, unknown][];
  declare _hasElse: boolean;
  declare _else: unknown;

  constructor(hasValue: boolean, value: unknown) {
    super('', []);
    this._hasValue = hasValue;
    this._value = value;
    this._whens = [];
    this._hasElse = false;
    this._else = null;
  }

  when(condition: unknown, result: unknown): this {
    const copy = copyBuilder(this);
    copy._whens = [...this._whens, [condition, result]];
    return copy;
  }

  else(result: unknown): this {
    const copy = copyBuilder(this);
    copy._hasElse = true;
    copy._else = result;
    return copy;
  }

  toKnexRaw(builder: ExpressionQueryBuilder): Knex.Raw {
    if (this._whens.length === 0) {
      throw new Error('fn.case() needs at least one when().');
    }

    const args: unknown[] = this._hasValue ? [this._value] : [];
    let sql = this._hasValue ? '(CASE ?' : '(CASE';

    for (const [condition, result] of this._whens) {
      sql += ' WHEN ? THEN ?';
      args.push(condition, objectToJson(result));
    }

    if (this._hasElse) {
      sql += ' ELSE ?';
      args.push(objectToJson(this._else));
    }

    this._sql = `${sql} END)`;
    this._args = args;

    return super.toKnexRaw(builder);
  }
}

// The value an upsert tried to insert: `VALUES(col)` on MySQL, `excluded.col` on
// postgres and SQLite.
class ExcludedBuilder extends FunctionBuilder {
  declare _column: string;

  constructor(column: unknown) {
    super('', []);

    if (isObject(column) && (column as ReferenceBuilder).isObjectionReferenceBuilder) {
      column = (column as ReferenceBuilder).column;
    }

    if (typeof column !== 'string') {
      throw new Error('fn.excluded() takes a column name.');
    }

    this._column = column;
  }

  toKnexRaw(builder: ExpressionQueryBuilder): Knex.Raw {
    if (isMySql(builder.$$fields.knex())) {
      this._sql = 'VALUES(??)';
      this._args = [this._column];
    } else {
      // The database gives the row its name, so knex must not convert it.
      this._sql = 'excluded.??';
      this._args = [this._column];
    }

    return super.toKnexRaw(builder);
  }
}

// `JSON_TABLE(json, path columns (...))`: a table with a row for each item that
// `path` finds in `json`. A path can't be a binding, and the types aren't values.
class JsonTableBuilder extends FunctionBuilder {
  declare _json: unknown;
  declare _path: string;
  // The name, the type and the path of each column. `for ordinality` has no path.
  declare _columns: [name: string, type: string, path: string | null][];

  constructor(json: unknown, path: unknown, columns: unknown) {
    super('', []);

    if (!isPlainObject(columns) || Object.keys(columns).length === 0) {
      throw new Error(
        "fn.jsonTable() takes the columns as an object, like { email: 'varchar(255)' }.",
      );
    }

    this._json = json;
    this._path = checkJsonTablePath(path);
    this._columns = Object.entries(columns).map(([name, column]) => {
      // Its type, or its type and the path of its value.
      const { type, path } = (isPlainObject(column) ? column : { type: column }) as {
        type?: unknown;
        path?: unknown;
      };
      const sqlType = checkCastType(type, `fn.jsonTable(), column "${name}"`);

      if (sqlType.trim().toLowerCase() === 'for ordinality') {
        return [name, sqlType, null];
      }

      return [name, sqlType, checkJsonTablePath(path ?? `$.${JSON.stringify(name)}`)];
    });
  }

  toKnexRaw(builder: ExpressionQueryBuilder): Knex.Raw {
    const knex = builder.$$fields.knex();

    if (isSqlite(knex)) {
      throw new Error("fn.jsonTable(): SQLite has no JSON_TABLE(). Use raw('json_each(...)').");
    }

    // A value is JSON text for the database: an array would become a list.
    const isValue = !isObject(this._json) || Array.isArray(this._json) || isPlainObject(this._json);
    const json =
      isValue && typeof this._json !== 'string' ? JSON.stringify(this._json) : this._json;
    const document = isValue && isPostgres(knex) ? 'CAST(? AS jsonb)' : '?';
    const args: unknown[] = [json];

    const columns = this._columns.map(([name, type, path]) => {
      args.push(name);
      return path === null ? `?? ${type}` : `?? ${type} PATH '${path}'`;
    });

    this._sql = `JSON_TABLE(${document}, '${this._path}' COLUMNS (${columns.join(', ')}))`;
    this._args = args;

    return super.toKnexRaw(builder);
  }
}

function checkJsonTablePath(path: unknown): string {
  // It becomes a string literal, in which a `?` would be a binding.
  if (typeof path !== 'string' || !path.trim() || /['\\?]/.test(path)) {
    throw new Error(
      `fn.jsonTable(): ${JSON.stringify(path)} is not a path that it can write. ` +
        "Pass a JSON path like '$[*]' without quotes ('), backslashes and question marks, " +
        'and use raw() for any other.',
    );
  }

  return path;
}

// `CURRENT_TIMESTAMP(precision)`. SQLite's `CURRENT_TIMESTAMP` has whole
// seconds and takes no precision, and `strftime()` gives at most 3 fractional
// digits, with `%f`. There `fn.now()` stays `CURRENT_TIMESTAMP`, and a
// precision that is given is kept up to 3 and throws above.
class NowBuilder extends FunctionBuilder {
  declare _precision: number;
  declare _given: boolean;

  constructor(precision: number, given: boolean) {
    super('', []);
    this._precision = precision;
    this._given = given;
  }

  toKnexRaw(builder: ExpressionQueryBuilder): Knex.Raw {
    // We need to use a literal precision instead of a binding here
    // for the CURRENT_TIMESTAMP to work. This is okay here since `fn.now()`
    // makes sure `precision` is a number. There's no chance of SQL
    // injection here.
    this._sql = isSqlite(builder.$$fields.knex())
      ? sqliteNow(this._given ? this._precision : 0)
      : `CURRENT_TIMESTAMP(${this._precision})`;

    return super.toKnexRaw(builder);
  }
}

function sqliteNow(precision: number): string {
  if (precision <= 0) {
    return 'CURRENT_TIMESTAMP';
  } else if (precision > 3) {
    throw new Error(
      `fn.now(${precision}): SQLite keeps at most 3 fractional digits of a time. Use fn.now(3), or fn.now() for whole seconds.`,
    );
  }

  // `YYYY-MM-DD HH:MM:SS.SSS`, cut after `precision` digits.
  const time = "strftime('%Y-%m-%d %H:%M:%f', 'now')";
  return precision === 3 ? time : `substr(${time}, 1, ${20 + precision})`;
}

function buildOver({ partitionBy, orderBy, rows, range }: OverOptions): [string, unknown[]] {
  const parts: string[] = [];
  const args: unknown[] = [];

  if (partitionBy !== undefined) {
    const columns = asArray(partitionBy).map((it: unknown) =>
      typeof it === 'string' ? ref(it) : it,
    );
    parts.push(`PARTITION BY ${columns.map(() => '?').join(', ')}`);
    args.push(...columns);
  }

  if (orderBy !== undefined) {
    const [orderBySql, orderByArgs] = buildOrderBy('over()', orderBy);
    parts.push(`ORDER BY ${orderBySql}`);
    args.push(...orderByArgs);
  }

  if (rows !== undefined) {
    parts.push(buildFrame('ROWS', rows as FrameBounds));
  } else if (range !== undefined) {
    parts.push(buildFrame('RANGE', range as FrameBounds));
  }

  return [parts.join(' '), args];
}

type FrameBounds = [number | null, number | null];

// The bounds are written into the SQL, so they must be integers or `null`.
function checkFrame(option: string, frame: unknown): void {
  const isBound = (bound: unknown) => bound === null || Number.isSafeInteger(bound);

  if (!Array.isArray(frame) || frame.length !== 2 || !isBound(frame[0]) || !isBound(frame[1])) {
    throw new Error(
      `over(): ${option} takes [start, end], integers or null, like ${option}: [-2, 0] for the 2 rows before the current one and the current row.`,
    );
  }

  if (frame[0] !== null && frame[1] !== null && frame[0] > frame[1]) {
    throw new Error(`over(): the start of ${option}, ${frame[0]}, is after its end, ${frame[1]}.`);
  }
}

function buildFrame(unit: string, [start, end]: FrameBounds): string {
  return `${unit} BETWEEN ${frameBound(start, 'PRECEDING')} AND ${frameBound(end, 'FOLLOWING')}`;
}

function frameBound(bound: number | null, unbounded: string): string {
  if (bound === null) {
    return `UNBOUNDED ${unbounded}`;
  } else if (bound === 0) {
    return 'CURRENT ROW';
  }

  return bound < 0 ? `${-bound} PRECEDING` : `${bound} FOLLOWING`;
}

// `fn` with the helpers that the loops below add by name.
type FnWithHelpers = typeof fn & Record<string, (...args: never[]) => FunctionBuilder>;

function fn(...argsIn: unknown[]): FunctionBuilder {
  const { sql, args } = normalizeRawArgs(argsIn);
  return new FunctionBuilder(`${sql}(${args.map(() => '?').join(', ')})`, args.map(objectToJson));
}

// An object as an argument of a function is a JSON value, as it is for `val()`. A
// `RawBuilder` takes one alone for named bindings, and the driver would get the
// others. The objects of comparisons, like `ref('a').eq(value)`, stay as they are: a
// column that is compared with JSON can't use its index, and a value of a request
// can be an object.
function objectToJson(arg: unknown): unknown {
  return isPlainObject(arg) ? val(arg) : arg;
}

for (const func of ['coalesce', 'concat', 'upper', 'lower']) {
  (fn as FnWithHelpers)[func] = (...args: unknown[]) => fn(func.toUpperCase(), args);
}

for (const func of ['sum', 'avg', 'min', 'max']) {
  (fn as FnWithHelpers)[func] = (...args: unknown[]) =>
    aggregate(fn(func.toUpperCase(), args), args.length);
}

// `fn.count()` and `fn.count('*')` are `COUNT(*)`.
fn.count = (...args: unknown[]): FunctionBuilder => {
  if (args.length === 0 || (args.length === 1 && args[0] === '*')) {
    return aggregate(new FunctionBuilder('COUNT(*)', []), '*');
  }

  return aggregate(fn('COUNT', args), args.length);
};

fn.now = (precision: unknown): FunctionBuilder => {
  // `parseInt()` converts a number to a string first.
  precision = parseInt(asSingle(precision) as string, 10);

  // A number, from `parseInt()`.
  const given = !isNaN(precision as number) && isNumber(precision);

  return new NowBuilder(given ? (precision as number) : 6, given);
};

fn.case = (...args: unknown[]): CaseBuilder => new CaseBuilder(args.length !== 0, args[0]);

fn.exists = (subquery: unknown): FunctionBuilder => {
  if (!isObject(subquery) || !hasQueryBuilderMarker(subquery)) {
    throw new Error('fn.exists() takes a query.');
  }

  return new FunctionBuilder('(EXISTS ?)', [subquery]);
};

fn.jsonTable = (json: unknown, path: unknown, columns: unknown): JsonTableBuilder =>
  new JsonTableBuilder(json, path, columns);

fn.excluded = (column: unknown): ExcludedBuilder => new ExcludedBuilder(column);

for (const [name, sql, , , options = {}] of FUNCTIONS) {
  // `defineProperty` since `fn.length` is a read-only property of functions.
  Object.defineProperty(fn, name, {
    configurable: true,
    enumerable: true,
    writable: true,
    value: createMySqlFunction(name, sql, options),
  });
}

function createMySqlFunction(
  name: string,
  sql: string,
  options: FunctionOptions,
): (...args: unknown[]) => FunctionBuilder {
  return (...args) => {
    const [text, values] = options.build
      ? options.build(name, sql, args)
      : [`${sql}(${args.map(() => '?').join(', ')})`, args];

    const builder = createWithJsonArgs(text, values, options.json);

    if (!options.portable) {
      builder._mysqlFunction = name;
    }

    const mariaDbReason = MARIADB_UNSUPPORTED[name] && MARIADB_UNSUPPORTED[name](args);

    if (mariaDbReason) {
      builder._mariaDbError = `fn.${name}() ${mariaDbReason}.`;
    }

    if (SQLITE_UNSUPPORTED.has(name)) {
      builder._notOnSqlite = name;
    }

    if (options.window) {
      builder._windowFunction = name;
    }

    if (options.aggregate) {
      aggregate(builder, options.aggregate === true ? args.length : options.aggregate(args));
    }

    return builder;
  };
}

function aggregate(builder: FunctionBuilder, aggregated: number | '*'): FunctionBuilder {
  builder._aggregated = aggregated;
  return builder;
}

// Objects and arrays passed as JSON documents are cast to JSON. Without the cast
// MySQL would get a string (or knex would expand an array into a list).
function createWithJsonArgs(
  text: string,
  values: unknown[],
  json: FunctionOptions['json'],
): FunctionBuilder {
  const casts = values.map((value, i) => isJsonArg(json, i) && isJsonValue(value));
  let i = 0;

  text = text.replace(/\?/g, () => (casts[i++] ? 'CAST(? AS JSON)' : '?'));
  values = values.map((value, i) => (casts[i] ? JSON.stringify(value) : objectToJson(value)));

  return new FunctionBuilder(text, values);
}

function isJsonArg(json: FunctionOptions['json'], i: number): boolean {
  if (json === 'all') {
    return true;
  } else if (json === 'even') {
    return i % 2 === 0;
  } else if (json === 'odd') {
    return i % 2 === 1;
  } else {
    return Array.isArray(json) && json.includes(i);
  }
}

function isJsonValue(value: unknown): boolean {
  return Array.isArray(value) || isPlainObject(value);
}

Object.defineProperties(FunctionBuilder.prototype, {
  isObjectionFunctionBuilder: {
    enumerable: false,
    writable: false,
    value: true,
  },
});

// `a.isDistinctFrom(b)` and `a.isNotDistinctFrom(b)`: comparisons where `null`
// is a value, equal to `null` and different from the rest. Each database writes
// them its own way, so the SQL is picked once the database is known.
class DistinctFromBuilder extends FunctionBuilder {
  declare _distinct: boolean;

  toKnexRaw(builder: ExpressionQueryBuilder): Knex.Raw {
    this._sql = distinctFromSql(builder.$$fields.knex(), this._distinct);
    return super.toKnexRaw(builder);
  }
}

function distinctFromSql(knex: unknown, distinct: boolean): string {
  if (isMySql(knex)) {
    // The null-safe equality of MySQL and MariaDB, which have no `IS DISTINCT FROM`.
    return distinct ? '(NOT (? <=> ?))' : '(? <=> ?)';
  } else if (isSqlite(knex)) {
    // SQLite's `IS` compares like `IS NOT DISTINCT FROM`, which it has only
    // since 3.39.
    return distinct ? '(? IS NOT ?)' : '(? IS ?)';
  }

  return distinct ? '(? IS DISTINCT FROM ?)' : '(? IS NOT DISTINCT FROM ?)';
}

function distinctFrom(left: unknown, right: unknown, distinct: boolean): FunctionBuilder {
  const builder = new DistinctFromBuilder(distinctFromSql(null, distinct), [left, right]);
  builder._distinct = distinct;
  return builder;
}

// `a.collate(name)`: compares or sorts `a` by another collation. The name can't be
// a binding.
class CollateBuilder extends FunctionBuilder {
  declare _collation: string;

  toKnexRaw(builder: ExpressionQueryBuilder): Knex.Raw {
    // PostgreSQL makes a name without quotes lower case: `"C"`, `"de-DE-x-icu"`.
    const isQuoted = isPostgres(builder.$$fields.knex());
    const name = isQuoted ? this._collation.replace(/[^.]+/g, '"$&"') : this._collation;
    this._sql = `(? COLLATE ${name})`;
    return super.toKnexRaw(builder);
  }
}

const COLLATION = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?$/;

function collate(value: unknown, collation: unknown): FunctionBuilder {
  // A `-` is only in the names of PostgreSQL. Two of them start a comment.
  if (typeof collation !== 'string' || !COLLATION.test(collation) || collation.includes('--')) {
    throw new Error(
      `collate(): ${JSON.stringify(collation)} is not the name of a collation. ` +
        "Pass a name like 'utf8mb4_bin', and use raw() for any other.",
    );
  }

  const builder = new CollateBuilder('(? COLLATE ?)', [value]);
  builder._collation = collation;
  return builder;
}

// `a.in(query)` and `a.notIn(query)`. MySQL and MariaDB need another SQL for a
// query with a limit, see `limitedInSubquery()`.
class InSubqueryBuilder extends FunctionBuilder {
  toKnexRaw(builder: ExpressionQueryBuilder): Knex.Raw {
    const [left, subquery] = this._args;
    const limited = limitedInSubquery(subquery as QueryBuilder, builder as QueryBuilder);
    return new RawBuilder(this._sql, [left, limited ?? subquery]).as(this._as).toKnexRaw(builder);
  }
}

function inSubquery(left: unknown, subquery: unknown, operator: string): FunctionBuilder {
  const Builder = hasQueryBuilderMarker(subquery as object) ? InSubqueryBuilder : FunctionBuilder;
  return new Builder(`(? ${operator} ?)`, [left, subquery]);
}

export { FunctionBuilder, fn, collate, distinctFrom, inSubquery };
