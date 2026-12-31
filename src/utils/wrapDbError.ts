import {
  wrapError,
  DBError,
  ConstraintViolationError,
  UniqueViolationError,
  NotNullViolationError,
  ForeignKeyViolationError,
  CheckViolationError,
  DataError,
} from 'db-errors';

// The error classes of db-errors take the fields they set as one object, which
// its typings leave out.
type DbErrorClass = new (args: Record<string, unknown>) => Error;

type SqliteError = Error & { code: string };

type MySqlError = Error & { code: string; errno: number; sqlState: string; sqlMessage: string };

// Wraps an error that knex threw in the matching db-errors class.
//
// db-errors recognizes the errors of knex's `sqlite3` client by their `errno`
// and a message like `SQLITE_CONSTRAINT: UNIQUE constraint failed: t.a`. knex's
// `better-sqlite3` client throws the driver's `SqliteError`, which has no
// `errno` and names the kind of constraint in its code instead, like
// `SQLITE_CONSTRAINT_UNIQUE`. Those are wrapped here, with the same fields.
// ditojs/objection fixes the same in its copy of db-errors: 93e87c0d and
// bb52509d by Jürg Lehni.
function wrapDbError(err: unknown): unknown {
  if (isBetterSqliteError(err)) {
    return wrapBetterSqliteError(err);
  }

  if (isMySqlServerError(err)) {
    return wrapMySqlError(err);
  }

  return withSqliteCheckName(wrapError(err as Error), err);
}

// SQLite names a CHECK constraint that has a name in its message, like
// `CHECK constraint failed: users_age_check`, and db-errors leaves it out. A
// CHECK without a name is named by its expression, like `age >= 0`, which
// isn't kept.
const SQLITE_CHECK_REGEX = /CHECK constraint failed: (\w+)$/;

function withSqliteCheckName(wrapped: unknown, err: unknown): unknown {
  const check = wrapped as { constraint?: string | null; client?: string };

  if (wrapped instanceof CheckViolationError && !check.constraint && check.client === 'sqlite') {
    const match = SQLITE_CHECK_REGEX.exec((err as Error).message);

    if (match) {
      check.constraint = match[1];
    }
  }

  return wrapped;
}

// An error that a MySQL or MariaDB server sent, through knex's `mysql2` or
// `mariadb` client. The errors that the `mariadb` driver raises itself, like a
// timeout of its pool, have numbers from 45000 up and aren't the database's.
function isMySqlServerError(err: unknown): err is MySqlError {
  return (
    err instanceof Error &&
    typeof (err as MySqlError).code === 'string' &&
    typeof (err as MySqlError).errno === 'number' &&
    (err as MySqlError).errno < 45000 &&
    typeof (err as MySqlError).sqlMessage === 'string' &&
    typeof (err as MySqlError).sqlState === 'string' &&
    (err as MySqlError).sqlState.length === 5
  );
}

// MySQL 8.0.16 and later: `Check constraint 'name' is violated.`
const MYSQL_CHECK_REGEX = /^Check constraint '(.+)' is violated\.$/;
// MariaDB, also for the CHECK of a JSON column, named `table.column`:
// ``CONSTRAINT `name` failed for `database`.`table` ``.
const MARIADB_CHECK_REGEX = /^CONSTRAINT `(.+)` failed for `.+`\.`(.+)`$/;

// In the sql_mode ANSI_QUOTES, which db-errors doesn't know, MySQL and MariaDB
// quote the names of a foreign key error with `"`: `a foreign key constraint
// fails ("database"."table", CONSTRAINT "name" FOREIGN KEY ("column") ...`.
const ANSI_FOREIGN_KEY_REGEX =
  /a foreign key constraint fails \(".+"\."(.+)", CONSTRAINT "(.+)" FOREIGN KEY \("/;

// MySQL cuts the details of a foreign key error off after some length, so with
// long names, the message can end before the columns, or in the name of the
// constraint. A name without its closing quote is left out.
const CUT_FOREIGN_KEY_REGEX =
  /a foreign key constraint fails \((["`]).+?\1\.\1(.+?)\1(?:, CONSTRAINT \1(.+?)\1)?/;

// ER_ROW_IS_REFERENCED_2 and ER_NO_REFERENCED_ROW_2.
function isForeignKeyErrno(errno: number): boolean {
  return errno === 1451 || errno === 1452;
}

// db-errors knows the codes of MySQL up to 5.6 only (errno 1727), and leaves
// the errors of newer codes unwrapped, like a CHECK violation, invalid JSON
// text or a query timeout. Those are wrapped here by the same rules, by their
// SQLSTATE class, and CHECK violations as CheckViolationError, as on the other
// databases. Errors are matched by number and message, as the `mysql2` client
// names the codes of MariaDB by MySQL's list.
//
// db-errors also makes every error of SQLSTATE class 23 a
// ConstraintViolationError, and MySQL and MariaDB give that class to an
// ambiguous column name (1052), a mistake in the query, not a constraint that
// the data failed. It is the DBError that the other databases give.
function wrapMySqlError(err: MySqlError): unknown {
  const args = { nativeError: err, client: 'mysql' };

  switch (err.errno) {
    case 1052:
      return new (DBError as unknown as DbErrorClass)(args);

    case 1451:
    case 1452: {
      const match = ANSI_FOREIGN_KEY_REGEX.exec(err.sqlMessage);

      if (match) {
        return new (ForeignKeyViolationError as unknown as DbErrorClass)({
          ...args,
          table: match[1],
          constraint: match[2],
        });
      }

      break;
    }

    case 3819: {
      const match = MYSQL_CHECK_REGEX.exec(err.sqlMessage);

      if (match) {
        // The message names no table.
        return new (CheckViolationError as unknown as DbErrorClass)({
          ...args,
          table: null,
          constraint: match[1],
        });
      }

      break;
    }

    case 4025: {
      const match = MARIADB_CHECK_REGEX.exec(err.sqlMessage);

      if (match) {
        return new (CheckViolationError as unknown as DbErrorClass)({
          ...args,
          table: match[2],
          constraint: match[1],
        });
      }

      break;
    }
  }

  // Typed as a DBError, but the error itself when db-errors doesn't know it.
  const wrapped: unknown = wrapError(err);

  if (isForeignKeyErrno(err.errno) && !(wrapped instanceof ForeignKeyViolationError)) {
    const match = CUT_FOREIGN_KEY_REGEX.exec(err.sqlMessage);

    return new (ForeignKeyViolationError as unknown as DbErrorClass)({
      ...args,
      table: match?.[2] ?? null,
      constraint: match?.[3] ?? null,
    });
  }

  if (wrapped !== err) {
    return wrapped;
  }

  switch (err.sqlState.slice(0, 2)) {
    case '22':
      return new (DataError as unknown as DbErrorClass)(args);
    case '23':
      return new (ConstraintViolationError as unknown as DbErrorClass)(args);
    default:
      return new (DBError as unknown as DbErrorClass)(args);
  }
}

function isBetterSqliteError(err: unknown): err is SqliteError {
  return (
    err instanceof Error &&
    err.name === 'SqliteError' &&
    typeof (err as SqliteError).code === 'string' &&
    (err as SqliteError).code.startsWith('SQLITE_')
  );
}

function wrapBetterSqliteError(err: SqliteError): Error {
  const args = { nativeError: err, client: 'sqlite' };

  switch (err.code) {
    case 'SQLITE_CONSTRAINT_UNIQUE':
    // A duplicate primary key has a code of its own, and the message of a
    // unique violation.
    case 'SQLITE_CONSTRAINT_PRIMARYKEY': {
      const columns = failedColumns(err.message, 'UNIQUE');

      if (columns) {
        return new (UniqueViolationError as unknown as DbErrorClass)({
          ...args,
          table: columns[0][0],
          columns: columns.map((it) => it[1]),
        });
      }

      break;
    }

    case 'SQLITE_CONSTRAINT_NOTNULL': {
      const columns = failedColumns(err.message, 'NOT NULL');

      if (columns) {
        return new (NotNullViolationError as unknown as DbErrorClass)({
          ...args,
          table: columns[0][0],
          column: columns[0][1],
        });
      }

      break;
    }

    // SQLite names no columns for these, as with the `sqlite3` client.
    case 'SQLITE_CONSTRAINT_FOREIGNKEY':
      return new (ForeignKeyViolationError as unknown as DbErrorClass)(args);

    case 'SQLITE_CONSTRAINT_CHECK':
      return withSqliteCheckName(
        new (CheckViolationError as unknown as DbErrorClass)(args),
        err,
      ) as Error;
  }

  const ErrorClass = err.code.startsWith('SQLITE_CONSTRAINT') ? ConstraintViolationError : DBError;

  return new (ErrorClass as unknown as DbErrorClass)(args);
}

// The columns that SQLite names after `<kind> constraint failed: `, like
// `[['t', 'a'], ['t', 'b']]` for `t.a, t.b`. knex puts the SQL with its values
// in front of SQLite's message, so the last match is SQLite's own.
function failedColumns(message: string, kind: string): string[][] | null {
  const text = `${kind} constraint failed: `;
  const index = message.lastIndexOf(text);

  if (index === -1) {
    return null;
  }

  return message
    .slice(index + text.length)
    .split(',')
    .map((column) => column.split('.').map((part) => part.trim()));
}

export { wrapDbError };
