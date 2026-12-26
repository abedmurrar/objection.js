import type { KnexLike } from './QueryBuilderOperationSupport';

interface CompiledSql {
  sql: string;
  bindings?: readonly unknown[];
}

interface MySqlClientLike {
  dialect?: string;
  driver?: { format?: (sql: string, values: unknown[]) => string };
}

// Whether a knex client's driver puts the values into the SQL itself without
// skipping quoted names: the `mysql` driver and mysql2 before 3.17.0, which
// use `sqlstring`. Asked once per client.
const FORMATS_ACROSS_NAMES = new WeakMap<object, boolean>();

function formatsAcrossNames(client: MySqlClientLike): boolean {
  let answer = FORMATS_ACROSS_NAMES.get(client);

  if (answer === undefined) {
    const format = client.driver?.format;
    answer = false;

    if (typeof format === 'function') {
      try {
        answer = format.call(client.driver, '`?`', [1]) !== '`?`';
      } catch {
        answer = false;
      }
    }

    FORMATS_ACROSS_NAMES.set(client, answer);
  }

  return answer;
}

// knex leaves a `?` of a name in its quotes, like `` `a?b` `` (knex #6632).
// A driver that formats the SQL across quoted names puts a value there
// instead: with `select('name as n?x').where('name', value)` and a value from
// a request, the value is SQL. On those drivers, the SQL of each query is
// checked when knex compiles it, before it is sent.
function guardPlaceholders(knexQuery: KnexLike): void {
  const client = (knexQuery as { client?: MySqlClientLike }).client;

  if (client === undefined || client.dialect !== 'mysql' || !formatsAcrossNames(client)) {
    return;
  }

  const query = knexQuery as { toSQL(...args: unknown[]): CompiledSql | CompiledSql[] };
  const toSQL = query.toSQL;

  query.toSQL = function (this: unknown, ...args: unknown[]) {
    const compiled = toSQL.apply(this, args);

    for (const statement of Array.isArray(compiled) ? compiled : [compiled]) {
      assertPlaceholders(statement);
    }

    return compiled;
  };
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
