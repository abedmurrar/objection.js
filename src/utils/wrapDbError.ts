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

type SqliteError = Error & { code: string; errno?: number };

type MySqlError = Error & { code: string; errno: number; sqlState: string; sqlMessage: string };

// Wraps an error that knex threw in the matching db-errors class.
//
// db-errors takes the class of some errors from their message, which has values of the
// query. Here it's the code of the error that decides, and the message only gives the names
// of the table, the columns and the constraint.
function wrapDbError(err: unknown): unknown {
  if (isSqliteError(err)) {
    return wrapSqliteError(err);
  }

  if (isMySqlServerError(err)) {
    return wrapMySqlError(err);
  }

  return wrapPostgresUniqueError(err) ?? wrapError(err as Error);
}

// PostgreSQL's `Key (email)=(a@b.c) already exists.` db-errors reads the class from it, so
// a duplicate `''`, one with a line break, or a server with another `lc_messages` gave a
// plain ConstraintViolationError. The detail is missing when the user may not read the
// columns.
const POSTGRES_KEY_REGEX = /\((.+?)\)=\(/;

function wrapPostgresUniqueError(err: unknown): Error | null {
  const { code, severity, detail, table, constraint } = (err ?? {}) as Record<string, unknown>;

  if (code !== '23505' || severity === undefined) {
    return null;
  }

  const columns = POSTGRES_KEY_REGEX.exec(String(detail))?.[1].split(', ');

  return new (UniqueViolationError as unknown as DbErrorClass)({
    nativeError: err,
    client: 'postgres',
    table,
    columns: columns?.map((column) => column.replace(/^"(.*)"$/, '$1')) ?? null,
    constraint,
  });
}

// SQLite names a CHECK constraint that has a name in its message, like
// `CHECK constraint failed: users_age_check`, and db-errors leaves it out. A
// CHECK without a name is named by its expression, like `age >= 0`, which
// isn't kept.
const SQLITE_CHECK_REGEX = /CHECK constraint failed: (\w+)$/;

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

// The names in the messages of MySQL and MariaDB, which aren't always in the language or
// the form of the manual: `lc_messages` sets another language, MySQL cuts the details of a
// foreign key error off, and a duplicate value can be empty or have any character. The
// placeholders of a message are in the same order in every language.
//
// `Duplicate entry 'value' for key 'name'`. The name is last, as the value can have quotes.
const LAST_QUOTED_REGEX = /'([^']+)'[^']*$/;
// `Column 'name' cannot be null`, and MySQL's `Check constraint 'name' is violated.`
const QUOTED_REGEX = /'([^']+)'/;
// MariaDB, also for the CHECK of a JSON column, named `table.column`:
// ``CONSTRAINT `name` failed for `database`.`table` ``.
const MARIADB_CHECK_REGEX = /`(.+?)`.*`(.+?)`/;
// ``... fails (`database`.`table`, CONSTRAINT `name` FOREIGN KEY (`column`) ...``, with `"`
// in the sql_mode ANSI_QUOTES, and with other parentheses in Chinese. A name without its
// closing quote is cut off, and left out.
const FOREIGN_KEY_REGEX = /(["`]).+?\1\.\1(.+?)\1(?:, CONSTRAINT \1(.+?)\1)?/;

// Errors are matched by number, as the `mysql2` client names the codes of MariaDB by
// MySQL's list. db-errors takes the class of a constraint violation from the message, so
// it made one that it couldn't read, like for a duplicate `''`, a plain
// ConstraintViolationError. It also knows the codes of MySQL up to 5.6 only (errno 1727),
// and leaves the errors of newer codes unwrapped, like invalid JSON text or a query
// timeout. Those are wrapped here by the same rules, by their SQLSTATE class.
function wrapMySqlError(err: MySqlError): unknown {
  const message = err.sqlMessage;
  const create = (ErrorClass: unknown, fields: Record<string, unknown> = {}): Error =>
    new (ErrorClass as DbErrorClass)({ nativeError: err, client: 'mysql', ...fields });

  switch (err.errno) {
    // An ambiguous column name has the SQLSTATE class 23 on MySQL and MariaDB, the one of
    // constraint violations. It's a mistake in the query, not a constraint that the data
    // failed, and the DBError that the other databases give.
    case 1052:
      return create(DBError);

    case 1062:
    case 1586:
      return create(UniqueViolationError, {
        constraint: LAST_QUOTED_REGEX.exec(message)?.[1] ?? null,
      });

    // A null, and a column without a value or a default.
    case 1048:
    case 1364:
      return create(NotNullViolationError, { column: QUOTED_REGEX.exec(message)?.[1] ?? null });

    // 1216 and 1217 are for users without rights to the other table, and name nothing.
    case 1216:
    case 1217:
    case 1451:
    case 1452: {
      const match = FOREIGN_KEY_REGEX.exec(message);

      return create(ForeignKeyViolationError, {
        table: match?.[2] ?? null,
        constraint: match?.[3] ?? null,
      });
    }

    // The message names no table.
    case 3819:
      return create(CheckViolationError, {
        table: null,
        constraint: QUOTED_REGEX.exec(message)?.[1] ?? null,
      });

    // An error of InnoDB on MySQL, whose message has no names.
    case 4025: {
      const match = MARIADB_CHECK_REGEX.exec(message);

      if (match) {
        return create(CheckViolationError, { table: match[2], constraint: match[1] });
      }
    }
  }

  // Typed as a DBError, but the error itself when db-errors doesn't know it.
  const wrapped: unknown = wrapError(err);

  if (wrapped !== err) {
    return wrapped;
  }

  switch (err.sqlState.slice(0, 2)) {
    case '22':
      return create(DataError);
    case '23':
      return create(ConstraintViolationError);
    default:
      return create(DBError);
  }
}

// An error of knex's `sqlite3` client, which has an `errno`, or of `better-sqlite3`, whose
// class is `SqliteError`.
function isSqliteError(err: unknown): err is SqliteError {
  const { name, code, errno } = (err ?? {}) as Partial<SqliteError>;

  return (
    typeof code === 'string' &&
    code.startsWith('SQLITE_') &&
    (name === 'SqliteError' || typeof errno === 'number')
  );
}

// `better-sqlite3` names the kind of constraint in the code, like
// `SQLITE_CONSTRAINT_UNIQUE`, and `sqlite3` in the message only, like
// `SQLITE_CONSTRAINT: UNIQUE constraint failed: t.a`. knex puts the SQL with its values in
// front of it, so the last match is SQLite's own.
function sqliteCodeOf({ code, message }: SqliteError): string {
  const text = `${code}: `;
  const kind = /^[A-Z ]+(?= constraint failed)/.exec(
    message.slice(message.lastIndexOf(text) + text.length),
  );

  return code === 'SQLITE_CONSTRAINT' && kind ? `${code}_${kind[0].replace(' ', '')}` : code;
}

// ditojs/objection wraps the errors of `better-sqlite3` in its copy of db-errors: 93e87c0d
// and bb52509d by Jürg Lehni.
function wrapSqliteError(err: SqliteError): Error {
  const args = { nativeError: err, client: 'sqlite' };

  switch (sqliteCodeOf(err)) {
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

    // SQLite names no columns for these.
    case 'SQLITE_CONSTRAINT_FOREIGNKEY':
      return new (ForeignKeyViolationError as unknown as DbErrorClass)(args);

    case 'SQLITE_CONSTRAINT_CHECK':
      return new (CheckViolationError as unknown as DbErrorClass)({
        ...args,
        constraint: SQLITE_CHECK_REGEX.exec(err.message)?.[1],
      });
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
