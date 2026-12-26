import type { KnexLike } from './QueryBuilderOperationSupport';

interface CompiledSql {
  sql: string;
  bindings?: readonly unknown[];
}

interface ClientLike {
  dialect?: string;
  driver?: { format?: (sql: string, values: unknown[]) => string };
  positionBindings?: (sql: string) => string;
}

// Whether a knex client's driver puts the values into the SQL itself without
// skipping quoted names: the `mysql` driver and mysql2 before 3.17.0, which
// use `sqlstring`. Asked once per client.
const FORMATS_ACROSS_NAMES = new WeakMap<object, boolean>();

function formatsAcrossNames(client: ClientLike): boolean {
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

// Whether knex numbers the placeholders of a client the way of PostgreSQL:
// each `?` becomes `$1`, `$2` and so on, also one inside a quoted name, and
// `\?` becomes a plain `?`. Asked once per client.
const NUMBERS_ACROSS_NAMES = new WeakMap<object, boolean>();

function numbersAcrossNames(client: ClientLike): boolean {
  let answer = NUMBERS_ACROSS_NAMES.get(client);

  if (answer === undefined) {
    answer = false;

    if (typeof client.positionBindings === 'function') {
      try {
        answer = client.positionBindings('"?" \\?') === '"$1" ?';
      } catch {
        answer = false;
      }
    }

    NUMBERS_ACROSS_NAMES.set(client, answer);
  }

  return answer;
}

// knex leaves a `?` of a name in its quotes, like `` `a?b` `` (knex #6632).
// A MySQL driver that formats the SQL across quoted names puts a value there
// instead: with `select('name as n?x').where('name', value)` and a value from
// a request, the value is SQL. On those drivers, the SQL of each query is
// checked when knex compiles it, before it is sent.
//
// On PostgreSQL, knex turns that `?` into `$1` before it sends the SQL, so
// the alias `a?b` came back as `a$1b`, and with a value in the query, the
// query failed. There, each `?` of a quoted name gets a backslash, which knex
// takes away again.
function guardPlaceholders(knexQuery: KnexLike): void {
  const client = (knexQuery as { client?: ClientLike }).client;

  if (client === undefined) {
    return;
  }

  let check: (statement: CompiledSql) => void;

  if (client.dialect === 'mysql') {
    if (!formatsAcrossNames(client)) {
      return;
    }

    check = assertPlaceholders;
  } else if (numbersAcrossNames(client)) {
    check = keepQuestionMarksOfNames;
  } else {
    return;
  }

  const query = knexQuery as { toSQL(...args: unknown[]): CompiledSql | CompiledSql[] };
  const toSQL = query.toSQL;

  query.toSQL = function (this: unknown, ...args: unknown[]) {
    const compiled = toSQL.apply(this, args);

    for (const statement of Array.isArray(compiled) ? compiled : [compiled]) {
      check(statement);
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
const DOLLAR = 36;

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

// knex writes one `?` for each value, outside quotes, and numbers every `?`
// that has no backslash, or an even number of them, in front. When those are
// as many as the values, no name has one. Otherwise each `?` of a quoted name
// gets a backslash, and those of strings and comments stay as they are.
function keepQuestionMarksOfNames(statement: CompiledSql): void {
  const { sql } = statement;

  if (countNumbered(sql) !== (statement.bindings?.length ?? 0)) {
    statement.sql = escapeQuestionMarksOfNames(sql);
  }
}

function countNumbered(sql: string): number {
  let count = 0;

  for (let i = sql.indexOf('?'); i !== -1; i = sql.indexOf('?', i + 1)) {
    if (backslashesBefore(sql, i) % 2 === 0) {
      count++;
    }
  }

  return count;
}

function backslashesBefore(sql: string, i: number): number {
  let count = 0;

  while (sql.charCodeAt(i - count - 1) === BACKSLASH) {
    count++;
  }

  return count;
}

// Reads the SQL the way PostgreSQL does: quoted names with doubled quotes
// inside, strings with doubled quotes, `E'...'` strings with backslash
// escapes, dollar-quoted strings, line comments and nested block comments.
function escapeQuestionMarksOfNames(sql: string): string {
  let out = '';
  let copied = 0;
  let i = 0;

  while (i < sql.length) {
    const char = sql.charCodeAt(i);
    let end: number;

    if (char === DOUBLE_QUOTE) {
      end = endOfDoubled(sql, i, '"');

      for (let q = sql.indexOf('?', i); q !== -1 && q < end; q = sql.indexOf('?', q + 1)) {
        if (backslashesBefore(sql, q) % 2 === 0) {
          out += sql.slice(copied, q) + '\\';
          copied = q;
        }
      }
    } else if (char === SINGLE_QUOTE) {
      end = isEscapeString(sql, i) ? endOfQuoted(sql, i, SINGLE_QUOTE) : endOfDoubled(sql, i, "'");
    } else if (char === DOLLAR && !isNameChar(sql.charCodeAt(i - 1))) {
      end = endOfDollarQuoted(sql, i);
    } else if (char === DASH && sql.charCodeAt(i + 1) === DASH) {
      end = sql.indexOf('\n', i);
      end = end === -1 ? sql.length : end;
    } else if (char === SLASH && sql.charCodeAt(i + 1) === STAR) {
      end = endOfBlockComment(sql, i);
    } else {
      i++;
      continue;
    }

    i = end;
  }

  return copied === 0 ? sql : out + sql.slice(copied);
}

// `E'...'` or `e'...'`, where a backslash escapes the next character.
function isEscapeString(sql: string, quote: number): boolean {
  const before = sql.charCodeAt(quote - 1);
  return (before === 69 || before === 101) && !isNameChar(sql.charCodeAt(quote - 2));
}

// The index after the closing quote of a name or a plain string, where only a
// doubled quote stands for itself.
function endOfDoubled(sql: string, start: number, quote: string): number {
  let i = start + 1;

  while (i < sql.length) {
    const end = sql.indexOf(quote, i);

    if (end === -1) {
      return sql.length;
    }

    if (sql[end + 1] !== quote) {
      return end + 1;
    }

    i = end + 2;
  }

  return sql.length;
}

// `$$...$$` or `$tag$...$tag$`. A `$` that starts no tag is one character.
function endOfDollarQuoted(sql: string, start: number): number {
  const tag = /^\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/.exec(
    sql.slice(start, start + 64),
  );

  if (tag === null) {
    return start + 1;
  }

  const end = sql.indexOf(tag[0], start + tag[0].length);
  return end === -1 ? sql.length : end + tag[0].length;
}

function endOfBlockComment(sql: string, start: number): number {
  let depth = 0;
  let i = start;

  while (i < sql.length) {
    if (sql.charCodeAt(i) === SLASH && sql.charCodeAt(i + 1) === STAR) {
      depth++;
      i += 2;
    } else if (sql.charCodeAt(i) === STAR && sql.charCodeAt(i + 1) === SLASH) {
      depth--;
      i += 2;

      if (depth === 0) {
        return i;
      }
    } else {
      i++;
    }
  }

  return sql.length;
}

function isNameChar(char: number): boolean {
  return (
    (char >= 48 && char <= 57) ||
    (char >= 65 && char <= 90) ||
    (char >= 97 && char <= 122) ||
    char === 95 ||
    char === DOLLAR ||
    char > 127
  );
}

export { guardPlaceholders };
