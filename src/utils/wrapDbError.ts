import {
  wrapError,
  DBError,
  ConstraintViolationError,
  UniqueViolationError,
  NotNullViolationError,
  ForeignKeyViolationError,
  CheckViolationError,
} from 'db-errors';

// The error classes of db-errors take the fields they set as one object, which
// its typings leave out.
type DbErrorClass = new (args: Record<string, unknown>) => Error;

type SqliteError = Error & { code: string };

type MySqlError = Error & { code: string; errno: number };

// Wraps an error that knex threw in the matching db-errors class.
//
// db-errors recognizes the errors of knex's `sqlite3` client by their `errno`
// and a message like `SQLITE_CONSTRAINT: UNIQUE constraint failed: t.a`. knex's
// `better-sqlite3` client throws the driver's `SqliteError`, which has no
// `errno` and names the kind of constraint in its code instead, like
// `SQLITE_CONSTRAINT_UNIQUE`. Those are wrapped here, with the same fields.
// ditojs/objection fixes the same in its copy of db-errors: 93e87c0d and
// bb52509d by Jürg Lehni.
//
// db-errors makes every error of SQLSTATE class 23 a ConstraintViolationError.
// MySQL and MariaDB also give that class to an ambiguous column name (1052,
// `ER_NON_UNIQ_ERROR`), a mistake in the query, not a constraint that the data
// failed. It is wrapped here as the DBError that the other databases give.
function wrapDbError(err: unknown): unknown {
  if (isBetterSqliteError(err)) {
    return wrapBetterSqliteError(err);
  }

  if (isMySqlAmbiguousColumnError(err)) {
    return new (DBError as unknown as DbErrorClass)({ nativeError: err, client: 'mysql' });
  }

  return wrapError(err as Error);
}

function isMySqlAmbiguousColumnError(err: unknown): err is MySqlError {
  return (
    err instanceof Error &&
    (err as MySqlError).code === 'ER_NON_UNIQ_ERROR' &&
    (err as MySqlError).errno === 1052
  );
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
      return new (CheckViolationError as unknown as DbErrorClass)(args);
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
