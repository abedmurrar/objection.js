const expect = require('expect.js');
const { wrapDbError } = require('../../../lib/utils/wrapDbError');

// The errors that knex's `sqlite3` and `better-sqlite3` clients throw for the same
// failures, as they are, copied from SQLite 3 with knex 3.3. `better-sqlite3`'s
// error is the driver's `SqliteError`, with an extended code and no errno.
class SqliteError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'SqliteError';
    this.code = code;
  }
}

function sqlite3Error(message, code) {
  return Object.assign(new Error(message), { code, errno: code === 'SQLITE_ERROR' ? 1 : 19 });
}

const cases = [
  {
    sql: "insert into `p` (`id`, `name`) values (2, 'x')",
    text: 'UNIQUE constraint failed: p.name',
    code: 'SQLITE_CONSTRAINT_UNIQUE',
    expected: { name: 'UniqueViolationError', table: 'p', columns: ['name'] },
  },
  {
    sql: "insert into `p` (`id`, `name`) values (1, 'y')",
    text: 'UNIQUE constraint failed: p.id',
    code: 'SQLITE_CONSTRAINT_PRIMARYKEY',
    expected: { name: 'UniqueViolationError', table: 'p', columns: ['id'] },
  },
  {
    sql: "insert into `p` (`a`, `b`, `id`, `name`) values ('a', 'b', 6, 'v')",
    text: 'UNIQUE constraint failed: p.a, p.b',
    code: 'SQLITE_CONSTRAINT_UNIQUE',
    expected: { name: 'UniqueViolationError', table: 'p', columns: ['a', 'b'] },
  },
  {
    sql: 'insert into `p` (`id`) values (3)',
    text: 'NOT NULL constraint failed: p.name',
    code: 'SQLITE_CONSTRAINT_NOTNULL',
    expected: { name: 'NotNullViolationError', table: 'p', column: 'name' },
  },
  {
    sql: "insert into `p` (`age`, `id`, `name`) values (-1, 4, 'z')",
    text: 'CHECK constraint failed: age',
    code: 'SQLITE_CONSTRAINT_CHECK',
    expected: { name: 'CheckViolationError' },
  },
  {
    sql: "insert into `p` (`id`, `name`, `oid`) values (5, 'w', 9)",
    text: 'FOREIGN KEY constraint failed',
    code: 'SQLITE_CONSTRAINT_FOREIGNKEY',
    expected: { name: 'ForeignKeyViolationError' },
  },
  {
    sql: 'select * from nope',
    text: 'no such table: nope',
    code: 'SQLITE_ERROR',
    expected: { name: 'DBError' },
  },
];

describe('wrapDbError', () => {
  for (const { sql, text, code, expected } of cases) {
    it(`should wrap better-sqlite3's ${code} like sqlite3's error: ${text}`, () => {
      const nativeError = new SqliteError(`${sql} - ${text}`, code);
      const wrapped = wrapDbError(nativeError);

      const baseCode = code.startsWith('SQLITE_CONSTRAINT') ? 'SQLITE_CONSTRAINT' : code;
      const sqlite3Wrapped = wrapDbError(sqlite3Error(`${sql} - ${baseCode}: ${text}`, baseCode));

      for (const error of [wrapped, sqlite3Wrapped]) {
        expect(error.constructor.name).to.equal(expected.name);
        expect(error.client).to.equal('sqlite');
        expect(error.table).to.eql(expected.table);
        expect(error.columns).to.eql(expected.columns);
        expect(error.column).to.eql(expected.column);
      }

      expect(wrapped.nativeError).to.equal(nativeError);
      expect(wrapped.message).to.equal(nativeError.message);
    });
  }

  it('should read the columns from the last match, after the values of the SQL', () => {
    const sql = "insert into `p` (`name`) values ('UNIQUE constraint failed: q.x')";
    const wrapped = wrapDbError(
      new SqliteError(`${sql} - UNIQUE constraint failed: p.name`, 'SQLITE_CONSTRAINT_UNIQUE'),
    );

    expect(wrapped.table).to.equal('p');
    expect(wrapped.columns).to.eql(['name']);
  });

  it('should wrap a constraint error of another kind as a ConstraintViolationError', () => {
    const wrapped = wrapDbError(
      new SqliteError('update `p` set `id` = 1 - constraint failed', 'SQLITE_CONSTRAINT_TRIGGER'),
    );

    expect(wrapped.constructor.name).to.equal('ConstraintViolationError');
  });

  // The errors of MySQL 8.4 with knex's `mysql2` client and of MariaDB 11.4
  // with its `mariadb` client, as they are, without their stack.
  describe('MySQL and MariaDB errors of SQLSTATE 23000', () => {
    function mysql2Error(sql, code, errno, sqlMessage) {
      return Object.assign(new Error(`${sql} - ${sqlMessage}`), {
        code,
        errno,
        sqlState: '23000',
        sqlMessage,
        sql,
      });
    }

    function mariadbError(sql, code, errno, sqlMessage) {
      const err = new Error(
        `${sql} - (conn:5, no: ${errno}, SQLState: 23000) ${sqlMessage}\nsql: ${sql} - parameters:[]`,
      );

      return Object.assign(err, {
        name: 'SqlError',
        sqlMessage,
        text: sqlMessage,
        sql,
        fatal: false,
        errno,
        sqlState: '23000',
        code,
      });
    }

    const sql = 'select name from a join b on a.id = b.id';

    it("should wrap an ambiguous column as a DBError, not a constraint's error", () => {
      for (const nativeError of [
        mysql2Error(sql, 'ER_NON_UNIQ_ERROR', 1052, "Column 'name' in field list is ambiguous"),
        mariadbError(sql, 'ER_NON_UNIQ_ERROR', 1052, "Column 'name' in SELECT is ambiguous"),
      ]) {
        const wrapped = wrapDbError(nativeError);

        expect(wrapped.constructor.name).to.equal('DBError');
        expect(wrapped.client).to.equal('mysql');
        expect(wrapped.nativeError).to.equal(nativeError);
        expect(wrapped.message).to.equal(nativeError.message);
      }
    });

    it('should keep the errors of constraints', () => {
      const insert = 'insert into a (id) values (1)';

      for (const make of [mysql2Error, mariadbError]) {
        const unique = wrapDbError(
          make(insert, 'ER_DUP_ENTRY', 1062, "Duplicate entry '1' for key 'a.a_id_unique'"),
        );
        expect(unique.constructor.name).to.equal('UniqueViolationError');
        expect(unique.constraint).to.equal('a.a_id_unique');

        const notNull = wrapDbError(
          make(insert, 'ER_BAD_NULL_ERROR', 1048, "Column 'name' cannot be null"),
        );
        expect(notNull.constructor.name).to.equal('NotNullViolationError');
        expect(notNull.column).to.equal('name');
      }
    });
  });

  it('should leave errors that are not from a database as they are', () => {
    const err = new TypeError('x is not a function');
    expect(wrapDbError(err)).to.equal(err);

    const named = Object.assign(new Error('not sqlite'), { name: 'SqliteError', code: 'EOTHER' });
    expect(wrapDbError(named)).to.equal(named);
  });
});
