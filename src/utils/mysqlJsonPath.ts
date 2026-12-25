import { isMariaDb } from './knexUtils';
import type { FieldExpressionAccess } from './parseFieldExpression';

// SQL types of `ReferenceBuilder` casts that MySQL's `CAST()` calls differently.
// `CAST(x AS integer)` for example is a syntax error on MySQL.
const MYSQL_CAST_TYPES: Record<string, string> = {
  text: 'CHAR',
  varchar: 'CHAR',
  integer: 'SIGNED',
  int: 'SIGNED',
  smallint: 'SIGNED',
  bigint: 'SIGNED',
  float: 'FLOAT',
  real: 'DOUBLE',
  double: 'DOUBLE',
  'double precision': 'DOUBLE',
  decimal: 'DECIMAL(65,30)',
  numeric: 'DECIMAL(65,30)',
  json: 'JSON',
  jsonb: 'JSON',
};

// A key that a JSON path takes without quotes: an identifier of ASCII
// letters, digits and `_`.
const PLAIN_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Converts the `access` part of a parsed field expression into a MySQL JSON
 * path like `$.a[1]."b.c"`. A key that isn't a plain identifier is quoted, so
 * it can contain any characters.
 *
 * A plain key is written without quotes, `$.year`, as an index is written: a
 * functional or multi-valued index on `metadata->>'$.year'` doesn't match
 * `'$."year"'`, so MySQL scanned the whole table.
 */
function toMySqlJsonPath(access: readonly FieldExpressionAccess[]): string {
  return (
    '$' +
    access
      .map((it) => {
        if (it.type === 'array' && Number.isInteger(it.ref)) {
          return `[${it.ref}]`;
        }

        const key = String(it.ref);
        return PLAIN_KEY.test(key) ? `.${key}` : `.${JSON.stringify(key)}`;
      })
      .join('')
  );
}

// A path of plain keys and indexes, which has no quote, backslash or `?`.
const LITERAL_PATH = /^\$(?:\.[A-Za-z_][A-Za-z0-9_]*|\[\d+\])*$/;

/**
 * The SQL of the JSON path of `access`, for `JSON_EXTRACT()`: a string literal
 * like `'$.year'` when the path has only plain keys and indexes, and a binding
 * otherwise.
 *
 * MySQL matches an index on an expression only to the same expression with
 * the same literal path. With a bound path it can't, and a prepared statement
 * sends the path as a parameter. The literal has only letters, digits, `_`,
 * `$`, `.` and brackets, so it can't end the string or add a binding, in any
 * `sql_mode`. Any other path is bound.
 */
function mySqlJsonPathSql(access: readonly FieldExpressionAccess[]): {
  sql: string;
  bindings: string[];
} {
  const path = toMySqlJsonPath(access);
  return LITERAL_PATH.test(path)
    ? { sql: `'${path}'`, bindings: [] }
    : { sql: '?', bindings: [path] };
}

function toMySqlCastType(sqlType: string): string {
  return MYSQL_CAST_TYPES[sqlType.toLowerCase()] || sqlType;
}

function isBooleanType(sqlType: string): boolean {
  const type = sqlType.toLowerCase();
  return type === 'boolean' || type === 'bool';
}

// The SQL that makes `sql` a JSON value. MariaDB has no JSON type to cast to:
// its JSON columns are text. `JSON_COMPACT()` returns the value as JSON, which
// `JSON_SET()` nests instead of storing a string, and in the compact form
// objection stores JSON in, so comparisons with columns work.
function toJsonSql(sql: string, knex: unknown): string {
  return isMariaDb(knex) ? `JSON_COMPACT(${sql})` : `CAST(${sql} AS JSON)`;
}

const JSON_CAST = 'CAST(? AS JSON)';

// For SQL that objection generates before the knex instance is known, like the
// conditions of the `whereJson*` methods: replaces `CAST(? AS JSON)` with
// `JSON_COMPACT(?)` on MariaDB. The values are always bindings, so the text
// only contains what objection generated.
function jsonCastsForDialect(sql: string, knex: unknown): string {
  return isMariaDb(knex) ? sql.replaceAll(JSON_CAST, 'JSON_COMPACT(?)') : sql;
}

export {
  toMySqlJsonPath,
  mySqlJsonPathSql,
  toMySqlCastType,
  isBooleanType,
  toJsonSql,
  jsonCastsForDialect,
  JSON_CAST,
};
