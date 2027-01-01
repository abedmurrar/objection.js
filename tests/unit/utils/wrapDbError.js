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
    // A CHECK with a name is named in the message.
    sql: "insert into `p` (`age`, `id`, `name`) values (-1, 4, 'z')",
    text: 'CHECK constraint failed: p_age_check',
    code: 'SQLITE_CONSTRAINT_CHECK',
    expected: { name: 'CheckViolationError', constraint: 'p_age_check' },
  },
  {
    // One without a name by its expression, which isn't kept.
    sql: "insert into `p` (`age`, `id`, `name`) values (-1, 4, 'z')",
    text: 'CHECK constraint failed: age >= 0',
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
        expect(error.constraint).to.eql(expected.constraint);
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

  it('should take the kind of an error of sqlite3 from the message, not from the values', () => {
    const wrap = (value, text) =>
      wrapDbError(
        sqlite3Error(
          `insert into \`p\` (\`name\`) values ('${value}') - SQLITE_CONSTRAINT: ${text}`,
          'SQLITE_CONSTRAINT',
        ),
      );
    const value = 'SQLITE_CONSTRAINT: UNIQUE constraint failed: q.x';

    const notNull = wrap(value, 'NOT NULL constraint failed: p.age');
    expect(notNull.constructor.name).to.equal('NotNullViolationError');
    expect(notNull.table).to.equal('p');
    expect(notNull.column).to.equal('age');

    const unique = wrap(value, 'UNIQUE constraint failed: p.name');
    expect(unique.constructor.name).to.equal('UniqueViolationError');
    expect(unique.table).to.equal('p');
    expect(unique.columns).to.eql(['name']);

    const check = wrap(value, 'CHECK constraint failed: p_age_check');
    expect(check.constructor.name).to.equal('CheckViolationError');
    expect(check.constraint).to.equal('p_age_check');

    expect(wrap(value, 'FOREIGN KEY constraint failed').constructor.name).to.equal(
      'ForeignKeyViolationError',
    );
  });

  it('should wrap a constraint error of another kind as a ConstraintViolationError', () => {
    const wrapped = wrapDbError(
      new SqliteError('update `p` set `id` = 1 - constraint failed', 'SQLITE_CONSTRAINT_TRIGGER'),
    );

    expect(wrapped.constructor.name).to.equal('ConstraintViolationError');
  });

  // The errors of MySQL 8.4 with knex's `mysql2` client and of MariaDB 10.6
  // and 11.4 with both clients, as they are, without their stack.
  function mysql2Error(sql, code, errno, sqlMessage, sqlState = '23000') {
    return Object.assign(new Error(`${sql} - ${sqlMessage}`), {
      code,
      errno,
      sqlState,
      sqlMessage,
      sql,
    });
  }

  function mariadbError(sql, code, errno, sqlMessage, sqlState = '23000') {
    const err = new Error(
      `${sql} - (conn:5, no: ${errno}, SQLState: ${sqlState}) ${sqlMessage}\nsql: ${sql} - parameters:[]`,
    );

    return Object.assign(err, {
      name: 'SqlError',
      sqlMessage,
      text: sqlMessage,
      sql,
      fatal: false,
      errno,
      sqlState,
      code,
    });
  }

  describe('MySQL and MariaDB errors that db-errors does not know', () => {
    const insert = 'insert into ck_a (id, age) values (1, -1)';

    function expectWrapped(wrapped, nativeError, name, fields = {}) {
      expect(wrapped.constructor.name).to.equal(name);
      expect(wrapped.client).to.equal('mysql');
      expect(wrapped.nativeError).to.equal(nativeError);
      expect(wrapped.message).to.equal(nativeError.message);

      for (const [key, value] of Object.entries(fields)) {
        expect(wrapped[key]).to.eql(value);
      }
    }

    it('should wrap a CHECK violation of MySQL as a CheckViolationError', () => {
      const nativeError = mysql2Error(
        insert,
        'ER_CHECK_CONSTRAINT_VIOLATED',
        3819,
        "Check constraint 'ck_a_age_check' is violated.",
        'HY000',
      );

      expectWrapped(wrapDbError(nativeError), nativeError, 'CheckViolationError', {
        table: null,
        constraint: 'ck_a_age_check',
      });
    });

    it('should wrap a CHECK violation of MariaDB as a CheckViolationError, from both clients', () => {
      const sqlMessage = 'CONSTRAINT `ck_a_age_check` failed for `probe`.`ck_a`';

      for (const nativeError of [
        mariadbError(insert, 'ER_CONSTRAINT_FAILED', 4025, sqlMessage),
        // mysql2 names MariaDB's 4025 by MySQL's list of codes.
        mysql2Error(insert, 'ER_INNODB_AUTOEXTEND_SIZE_OUT_OF_RANGE', 4025, sqlMessage),
      ]) {
        expectWrapped(wrapDbError(nativeError), nativeError, 'CheckViolationError', {
          table: 'ck_a',
          constraint: 'ck_a_age_check',
        });
      }
    });

    it('should wrap invalid JSON of MariaDB as the CheckViolationError of the JSON column', () => {
      const nativeError = mariadbError(
        "insert into ck_a (id, doc) values (2, '{bad')",
        'ER_CONSTRAINT_FAILED',
        4025,
        'CONSTRAINT `ck_a.doc` failed for `probe`.`ck_a`',
      );

      expectWrapped(wrapDbError(nativeError), nativeError, 'CheckViolationError', {
        table: 'ck_a',
        constraint: 'ck_a.doc',
      });
    });

    it('should wrap invalid JSON of MySQL as a DataError, by its SQLSTATE', () => {
      const nativeError = mysql2Error(
        "insert into ck_a (id, doc) values (2, '{bad')",
        'ER_INVALID_JSON_TEXT',
        3140,
        `Invalid JSON text: "Missing a name for object member." at position 1 in value for column 'ck_a.doc'.`,
        '22032',
      );

      expectWrapped(wrapDbError(nativeError), nativeError, 'DataError');
    });

    it('should wrap a query timeout of MySQL as a DBError', () => {
      const nativeError = mysql2Error(
        'select sleep(1)',
        'ER_QUERY_TIMEOUT',
        3024,
        'Query execution was interrupted, maximum statement execution time exceeded',
        'HY000',
      );

      expectWrapped(wrapDbError(nativeError), nativeError, 'DBError');
    });

    it('should wrap a constraint error of an unknown code as a ConstraintViolationError', () => {
      const nativeError = mysql2Error(insert, 'ER_SOMETHING_NEW', 6999, 'Something new', '23000');

      expectWrapped(wrapDbError(nativeError), nativeError, 'ConstraintViolationError');
    });

    it("should leave the errors of the mariadb driver's own as they are", () => {
      const nativeError = mariadbError(
        '',
        'ER_GET_CONNECTION_TIMEOUT',
        45028,
        'retrieve connection from pool timeout after 10001ms',
        'HY000',
      );

      expect(wrapDbError(nativeError)).to.equal(nativeError);
    });
  });

  describe('MySQL and MariaDB errors of SQLSTATE 23000', () => {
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

  describe('MySQL and MariaDB errors with a value or a language that db-errors does not read', () => {
    const wrap = (code, errno, sqlMessage) =>
      [mysql2Error, mariadbError].map((make) =>
        wrapDbError(make('insert into a (id) values (1)', code, errno, sqlMessage)),
      );

    it('should wrap a duplicate key as a UniqueViolationError, whatever its value is', () => {
      for (const value of ['', 'a\nb', "it's", "x' for key 'y", "''"]) {
        for (const err of wrap(
          'ER_DUP_ENTRY',
          1062,
          `Duplicate entry '${value}' for key 'a.a_name_unique'`,
        )) {
          expect(err.constructor.name).to.equal('UniqueViolationError');
          expect(err.client).to.equal('mysql');
          expect(err.constraint).to.equal('a.a_name_unique');
        }
      }
    });

    it('should wrap the errors of constraints in another language', () => {
      for (const err of wrap(
        'ER_DUP_ENTRY',
        1062,
        "Doppelter Eintrag 'x' für Schlüssel 'a.a_name_unique'",
      )) {
        expect(err.constructor.name).to.equal('UniqueViolationError');
        expect(err.constraint).to.equal('a.a_name_unique');
      }

      for (const err of wrap('ER_BAD_NULL_ERROR', 1048, "Feld 'name' darf nicht NULL sein")) {
        expect(err.constructor.name).to.equal('NotNullViolationError');
        expect(err.column).to.equal('name');
      }

      for (const err of wrap(
        'ER_ROW_IS_REFERENCED_2',
        1451,
        'Kann Eltern-Zeile nicht löschen oder aktualisieren: eine Fremdschlüsselbedingung schlägt ' +
          'fehl (`db`.`pets`, CONSTRAINT `pets_owner` FOREIGN KEY (`owner`) REFERENCES `a` (`id`))',
      )) {
        expect(err.constructor.name).to.equal('ForeignKeyViolationError');
        expect(err.table).to.equal('pets');
        expect(err.constraint).to.equal('pets_owner');
      }
    });

    it('should read the names in the messages of MariaDB in Chinese', () => {
      for (const err of wrap('ER_DUP_ENTRY', 1062, "重复条目'x'键'a_name_unique'")) {
        expect(err.constraint).to.equal('a_name_unique');
      }

      for (const err of wrap(
        'ER_NO_REFERENCED_ROW_2',
        1452,
        '无法添加或更新子行：外键约束失败（`db`.`pets`, CONSTRAINT `pets_owner` FOREIGN KEY ' +
          '(`owner`) REFERENCES `a` (`id`)）',
      )) {
        expect(err.table).to.equal('pets');
        expect(err.constraint).to.equal('pets_owner');
      }

      for (const err of wrap(
        'ER_CONSTRAINT_FAILED',
        4025,
        'CONSTRAINT `pets_age_check`失败的`db`。`pets`',
      )) {
        expect(err.constructor.name).to.equal('CheckViolationError');
        expect(err.table).to.equal('pets');
        expect(err.constraint).to.equal('pets_age_check');
      }
    });

    it('should keep the class without the names that it can not read', () => {
      for (const [code, errno, name, field] of [
        ['ER_DUP_ENTRY', 1062, 'UniqueViolationError', 'constraint'],
        ['ER_BAD_NULL_ERROR', 1048, 'NotNullViolationError', 'column'],
        ['ER_NO_REFERENCED_ROW', 1216, 'ForeignKeyViolationError', 'constraint'],
      ]) {
        for (const err of wrap(code, errno, 'A message without names')) {
          expect(err.constructor.name).to.equal(name);
          expect(err[field]).to.equal(null);
        }
      }
    });

    it("should not take MySQL's own error 4025 for a CHECK of MariaDB", () => {
      const err = wrapDbError(
        mysql2Error(
          'alter table a autoextend_size = 1',
          'ER_INNODB_AUTOEXTEND_SIZE_OUT_OF_RANGE',
          4025,
          'AUTOEXTEND_SIZE should be between 4M and 4096M',
          'HY000',
        ),
      );

      expect(err.constructor.name).to.equal('DBError');
    });
  });

  describe('duplicate keys of PostgreSQL', () => {
    const wrap = (detail) =>
      wrapDbError(
        Object.assign(new Error('insert - duplicate key value violates unique constraint "a_u"'), {
          code: '23505',
          severity: 'ERROR',
          detail,
          internalQuery: undefined,
          table: 'a',
          constraint: 'a_u',
        }),
      );

    it('should be a UniqueViolationError with the columns, whatever the values are', () => {
      for (const [detail, columns] of [
        ['Key (name)=(x) already exists.', ['name']],
        ['Key (name)=() already exists.', ['name']],
        ['Key (name)=(a\nb) already exists.', ['name']],
        ['Key (name)=(x)=(y) already exists.', ['name']],
        ['Key ("listId", "position")=(1, 2) already exists.', ['listId', 'position']],
        ['Key (lower(name::text))=(x) already exists.', ['lower(name::text)']],
        ['Schlüssel »(name)=(x)« existiert bereits.', ['name']],
        [undefined, null],
      ]) {
        const err = wrap(detail);

        expect(err.constructor.name).to.equal('UniqueViolationError');
        expect(err.client).to.equal('postgres');
        expect(err.table).to.equal('a');
        expect(err.constraint).to.equal('a_u');
        expect(err.columns).to.eql(columns);
      }
    });
  });

  describe('foreign key errors of MySQL with a message that is cut off', () => {
    const start = 'Cannot add or update a child row: a foreign key constraint fails (';

    function wrap(details, errno = 1452) {
      const code = errno === 1452 ? 'ER_NO_REFERENCED_ROW_2' : 'ER_ROW_IS_REFERENCED_2';

      return [mysql2Error, mariadbError].map((make) =>
        wrapDbError(make('insert into pets (id) values (1)', code, errno, start + details)),
      );
    }

    it('should be a ForeignKeyViolationError with the names that are whole', () => {
      const constraint = 'pets_owner_id_foreign';

      for (const [details, expected] of [
        ['`db`.`pets`, CONSTRAINT `pets_owner_id_foreign` FOREIGN KEY (`own)', constraint],
        ['`db`.`pets`, CONSTRAINT `pets_owner_id_foreign`)', constraint],
        ['"db"."pets", CONSTRAINT "pets_owner_id_foreign" FOR)', constraint],
        ['`db`.`pets`, CONSTRAINT `pets_owner_id)', null],
        ['`db`.`pets`, CONS)', null],
      ]) {
        for (const err of [...wrap(details), ...wrap(details, 1451)]) {
          expect(err.constructor.name).to.equal('ForeignKeyViolationError');
          expect(err.client).to.equal('mysql');
          expect(err.table).to.equal('pets');
          expect(err.constraint).to.equal(expected);
        }
      }
    });

    it('should be one without names when the message has none', () => {
      for (const err of wrap('`db`.`pe')) {
        expect(err.constructor.name).to.equal('ForeignKeyViolationError');
        expect(err.table).to.equal(null);
        expect(err.constraint).to.equal(null);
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
