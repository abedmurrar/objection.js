import type { KnexLike } from './QueryBuilderOperationSupport';

interface CompiledSql {
  sql: string;
  bindings?: readonly unknown[];
}

interface MySqlDriver {
  format?: (sql: string, values: unknown[]) => string;
}

interface MySqlClientLike {
  dialect?: string;
  driverName?: string;
  driver?: MySqlDriver;
  connectionSettings?: { stringifyObjects?: unknown };
}

// What a driver that puts the values into the SQL itself does with the
// placeholders. The `mysql` driver and mysql2 before 3.17.0 use `sqlstring`,
// which does both.
interface DriverFormat {
  // Doesn't skip the `?` of a quoted name.
  acrossNames: boolean;
  // Writes an object as SQL: `{ a: 1 }` as `` `a` = 1 ``.
  objectsAsSql: boolean;
}

// Asked once per driver.
const FORMATS = new WeakMap<MySqlDriver, DriverFormat>();

function formatOf(driver: MySqlDriver): DriverFormat {
  let format = FORMATS.get(driver);

  if (format === undefined) {
    const name = tryFormat(driver, '`?`', 1);
    const object = tryFormat(driver, '?', { a: 1 });

    format = {
      acrossNames: name !== null && name !== '`?`',
      objectsAsSql: object !== null && !object.startsWith("'"),
    };
    FORMATS.set(driver, format);
  }

  return format;
}

function tryFormat(driver: MySqlDriver, sql: string, value: unknown): string | null {
  try {
    return typeof driver.format === 'function' ? driver.format(sql, [value]) : null;
  } catch {
    return null;
  }
}

// Checks each query on the drivers that would let a value change the SQL, when
// knex compiles it, before it is sent:
//
// - knex leaves a `?` of a name in its quotes, like `` `a?b` `` (knex #6632).
//   A driver that formats the SQL across quoted names puts a value there
//   instead: with `select('name as n?x').where('name', value)` and a value from
//   a request, the value is SQL.
// - An object is a value of a request too, as its body is JSON. A driver that
//   writes objects as SQL turns `patch({ name: { name: 1, isAdmin: 1 } })` into
//   `` set `name` = `name` = 1, `isAdmin` = 1 ``. knex checks the values of
//   `where()` and `whereRaw()`, and writes the objects of inserts and `IN` lists
//   as JSON, but passes on the others.
// - The mariadb driver writes an invalid `Date` as 'NaN-NaN-NaN NaN:NaN:NaN.NaN'.
//   An insert or an update with it fails in strict mode, but in a find or a
//   delete every date is later than it, so
//   `delete().where('createdAt', '>=', new Date('oops'))` deleted every row. The
//   other MySQL drivers write NULL, which no condition matches.
function guardPlaceholders(knexQuery: KnexLike): void {
  const client = (knexQuery as { client?: MySqlClientLike }).client;

  if (client === undefined || client.dialect !== 'mysql' || !client.driver) {
    return;
  }

  const { acrossNames, objectsAsSql } = formatOf(client.driver);
  // With this setting of the connection, the driver writes objects as strings.
  const checksObjects = objectsAsSql && !client.connectionSettings?.stringifyObjects;
  const checksDates = client.driverName === 'mariadb';

  if (!acrossNames && !checksObjects && !checksDates) {
    return;
  }

  const query = knexQuery as { toSQL(...args: unknown[]): CompiledSql | CompiledSql[] };
  const toSQL = query.toSQL;

  query.toSQL = function (this: unknown, ...args: unknown[]) {
    const compiled = toSQL.apply(this, args);

    for (const statement of Array.isArray(compiled) ? compiled : [compiled]) {
      if (acrossNames) {
        assertPlaceholders(statement);
      }

      if (checksObjects) {
        assertNoObjects(statement);
      }

      if (checksDates) {
        assertNoInvalidDates(statement);
      }
    }

    return compiled;
  };
}

function assertNoObjects({ bindings }: CompiledSql): void {
  if (bindings?.some(isWrittenAsSql)) {
    throw new Error(
      'A value of the query is an object. This MySQL driver would write it into the SQL as `key` = value, so it could change other columns or the condition. Pass a string, a number or another single value, list the JSON columns of the model in jsonAttributes, or use mysql2 3.17.0 or newer.',
    );
  }
}

// `sqlstring` writes the items of an array as values, also when they are
// objects. A `toSqlString()` is code of the app, not a value of a request.
function isWrittenAsSql(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !Buffer.isBuffer(value) &&
    Object.prototype.toString.call(value) !== '[object Date]' &&
    typeof (value as { toSqlString?: unknown }).toSqlString !== 'function'
  );
}

function assertNoInvalidDates({ bindings }: CompiledSql): void {
  if (bindings?.some(isInvalidDate)) {
    throw new Error(
      "A value of the query is an invalid Date, like new Date('oops'). The mariadb driver would send it as 'NaN-NaN-NaN', and every date is later than that in a condition, so the query could find or delete every row. Check the date with Number.isNaN(date.getTime()) before the query.",
    );
  }
}

// The driver writes the items of an array as values too.
function isInvalidDate(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  return Array.isArray(value)
    ? value.some(isInvalidDate)
    : Object.prototype.toString.call(value) === '[object Date]' &&
        Number.isNaN((value as Date).getTime());
}

const QUESTION_MARK = 63;
const SINGLE_QUOTE = 39;
const DOUBLE_QUOTE = 34;
const BACKTICK = 96;
const BACKSLASH = 92;
const HASH = 35;
const DASH = 45;
const SLASH = 47;
const STAR = 42;
const BANG = 33;

// `sqlstring` takes each run of one or two `?` for the next value, in order,
// whatever quotes it is in, until the values run out. knex writes one `?` for
// each value, outside quotes, so when the runs and the values are as many,
// every run is one of knex's. Otherwise the SQL is read for a run inside a
// quoted name, a string or a comment that comes before the values run out:
// one after the last value stays as it is.
function assertPlaceholders({ sql, bindings }: CompiledSql): void {
  const values = bindings?.length ?? 0;

  if (countRuns(sql) !== values && takesValueInQuotes(sql, values)) {
    throw new Error(
      `The SQL has a "?" that isn't a value, inside a quoted name, a string or a comment, like in a column name such as "a?b". This MySQL driver puts the values into the SQL itself and doesn't skip quotes, so it would put a value in its place. Leave "?" out of names, or use mysql2 3.17.0 or newer.`,
    );
  }
}

function countRuns(sql: string): number {
  let runs = 0;

  for (let i = sql.indexOf('?'); i !== -1; ) {
    const end = endOfRun(sql, i);

    if (end - i <= 2) {
      runs++;
    }

    i = sql.indexOf('?', end);
  }

  return runs;
}

function endOfRun(sql: string, start: number): number {
  let end = start + 1;

  while (sql.charCodeAt(end) === QUESTION_MARK) {
    end++;
  }

  return end;
}

function takesValueInQuotes(sql: string, values: number): boolean {
  let used = 0;
  let i = 0;

  while (i < sql.length && used < values) {
    const char = sql.charCodeAt(i);
    let end: number;

    if (char === QUESTION_MARK) {
      end = endOfRun(sql, i);

      if (end - i <= 2) {
        used++;
      }

      i = end;
      continue;
    }

    if (char === SINGLE_QUOTE || char === DOUBLE_QUOTE || char === BACKTICK) {
      end = endOfQuoted(sql, i, char);
    } else if (char === HASH || (char === DASH && isLineComment(sql, i))) {
      end = sql.indexOf('\n', i);
      end = end === -1 ? sql.length : end;
    } else if (
      char === SLASH &&
      sql.charCodeAt(i + 1) === STAR &&
      // `/*! ... */` is SQL that MySQL runs.
      sql.charCodeAt(i + 2) !== BANG
    ) {
      end = sql.indexOf('*/', i + 2);
      end = end === -1 ? sql.length : end + 2;
    } else {
      i++;
      continue;
    }

    // Values are left, so the first run in there takes one.
    if (hasRun(sql, i, end)) {
      return true;
    }

    i = end;
  }

  return false;
}

// The index after the closing quote. Quotes are doubled inside, and a
// backslash escapes the next character of a string.
function endOfQuoted(sql: string, start: number, quote: number): number {
  let i = start + 1;

  while (i < sql.length) {
    const char = sql.charCodeAt(i);

    if (char === BACKSLASH && quote !== BACKTICK) {
      i += 2;
    } else if (char !== quote) {
      i++;
    } else if (sql.charCodeAt(i + 1) === quote) {
      i += 2;
    } else {
      return i + 1;
    }
  }

  return sql.length;
}

// `-- ` starts a comment when a space or a control character follows.
function isLineComment(sql: string, i: number): boolean {
  return sql.charCodeAt(i + 1) === DASH && !(sql.charCodeAt(i + 2) > 32);
}

function hasRun(sql: string, start: number, end: number): boolean {
  for (let i = sql.indexOf('?', start); i !== -1 && i < end; ) {
    const runEnd = endOfRun(sql, i);

    if (runEnd - i <= 2) {
      return true;
    }

    i = sql.indexOf('?', runEnd);
  }

  return false;
}

export { guardPlaceholders };
