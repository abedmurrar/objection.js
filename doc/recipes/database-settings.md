# Settings that change results

The same query can return other values, or fail, with other settings of the database or of its driver. objection doesn't change them. These are the ones that change what an app sees, with their defaults, checked on MySQL 8.4, MariaDB 10.6, PostgreSQL and SQLite with the `sqlite3` client. The examples use the [example schema](/guide/example-schema.md).

| Setting | MySQL and MariaDB | PostgreSQL | SQLite |
| --- | --- | --- | --- |
| `DECIMAL` / `numeric` read as | a string, `'12.30'` | a string, `'12.30'` | a number, `12.3` |
| `BIGINT` read as | a number, wrong past 2^53 | a string, `'5'` | a number |
| A value too long for its column | an error in strict mode, the default | an error | stored whole |
| A `DATETIME` / `timestamp` read and written in | the app's time zone (mysql2's default) | UTC for `timestamptz` | milliseconds since 1970 |
| Milliseconds in a `DATETIME` without precision | MySQL rounds them, MariaDB cuts them | kept | kept |
| `fn.now()` | the server's time | the server's time, with microseconds | `'2026-12-25 22:12:56'`, UTC, whole seconds |
| Foreign keys | checked | checked | not checked with `sqlite3`, checked with `better-sqlite3` |
| Case in `whereLike()` | compared | compared | compared since 5.16.0, before that not for ASCII letters |

## MySQL and MariaDB

Check what a server runs with:

<!-- doc-test: only mysql -->

```js
const [[settings]] = await knex.raw(
  'select @@sql_mode as sqlMode, @@character_set_server as charset, @@max_prepared_stmt_count as maxStatements',
);

// STRICT_TRANS_TABLES,... utf8mb4 16382
console.log(settings.sqlMode, settings.charset, settings.maxStatements);
```

- **Time zones.** mysql2 writes a `Date` in the time zone of the app's machine and reads a `DATETIME` back the same way, `timezone: 'local'`. A server or a second app in another time zone then sees other times: with a server in UTC and an app at +02:00, `select now()` comes back 2 hours early. Set the same time zone everywhere, UTC being the simplest:

<!-- doc-test: skip: a knex config -->

```js
const knex = require('knex')({
  client: 'mysql2',
  connection: { host: '127.0.0.1', user: 'app', database: 'app', timezone: 'Z' },
});
```

  knex's `mariadb` client is different: the mariadb driver always writes a `Date` in the app's time zone, and its `timezone` option sets the session's `time_zone` instead. So `timezone: 'Z'` makes the server read the app's local time as UTC, and `timezone: 'auto'` is the one that makes them agree, as long as the server has its time zone tables for a name like `Europe/Paris`. Running Node with `TZ=UTC` on a server in UTC works with both drivers. A `Date` written and read back by the same app looks right in every case. The difference shows when it's compared with a time the server set, like `now()`.

- **Days without a midnight.** Some time zones change their clocks at midnight, like `Asia/Beirut` on 2026-03-29, so the `Date` of that day is at 01:00. Both drivers write it as `2026-03-29 01:00:00`, which isn't the stored day. When a key has a date, `findById()` and `withGraphFetched()` don't find the row of that day then, and a patch by its id updates 0 rows. Read the dates as texts to avoid it: `dateStrings: ['DATE']` with mysql2, and `dateStrings: true` with the mariadb driver, where it's for every type. `timezone: 'Z'` avoids it with mysql2 only, and `TZ=UTC` with both. PostgreSQL finds these rows.
- **`BIGINT`** is read as a number, which is wrong past 2^53: `9007199254740993` comes back as `9007199254740992`. mysql2's `supportBigNumbers: true` reads those as strings, and `bigNumberStrings: true` reads every `BIGINT` as a string.
- **utf8mb4.** A column in utf8mb3 (`utf8`) or latin1 can't hold every character: an emoji throws "Incorrect string value" in strict mode. MySQL 8 creates tables in utf8mb4. For MariaDB, check `@@character_set_server`, and give the tables a charset in the migration if it isn't utf8mb4: `table.charset('utf8mb4')`.
- **Strict mode**, `STRICT_TRANS_TABLES` in `sql_mode`, is the default of both. Without it, a value too long for its column is cut, `'abcdef'` stored as `'abc'` with only warning 1265, and an invalid date becomes a zero date. Keep it on.
- **`DECIMAL` is a string** with mysql2, so that `12.30` stays exact. mysql2's `decimalNumbers: true` reads numbers instead, which lose digits past 15 or so. For money, keep strings, or store whole cents in an integer column.
- **Fractional seconds.** A `DATETIME` column without a precision has whole seconds. MySQL rounds the milliseconds of a `Date`, so 03:04:05.678 is stored as 03:04:06, and MariaDB cuts them, 03:04:05. Give the column a precision to keep them: `table.datetime('at', { precision: 3 })`.
- **`FOUND_ROWS`.** MySQL and MariaDB count only the rows that an update changed, and mysql2 and the mariadb driver ask them for the rows it found. Keep it that way: with `flags: ['-FOUND_ROWS']` of mysql2 or `foundRows: false` of the mariadb driver, `patch()` returns 0 for a row that already has the values, and `patchAndFetchById()` returns `undefined`, as if the row didn't exist.
- **`max_prepared_stmt_count`** limits the prepared statements of all connections of the server together, 16,382 by default. It matters with [usePreparedStatements](/recipes/sql-cache.md#prepared-statements).
- **`whereLike()`** works with a utf8mb4 connection: see [whereLike() on MySQL and MariaDB](/fork/knex.md#wherelike-on-mysql-and-mariadb).

## PostgreSQL

The `pg` driver reads `numeric` and `bigint` as strings, since a JavaScript number can't hold all their values. A type parser of `pg` changes that for every connection of the process:

<!-- doc-test: skip: changes the types of the whole process -->

```js
const pg = require('pg');

// bigint, OID 20, as a number: only for values below 2^53.
pg.types.setTypeParser(20, (value) => Number(value));
```

## SQLite

SQLite has no date and no decimal type, and its connection settings come from the client:

- **Foreign keys** aren't checked with the `sqlite3` client: `PRAGMA foreign_keys` is off, so a row can point to no row, and `onDelete('CASCADE')` deletes nothing. `better-sqlite3` is built with them on. Turn them on for every connection with `sqlite3`, so that both behave the same:

<!-- doc-test: skip: a knex config -->

```js
const knex = require('knex')({
  client: 'sqlite3',
  connection: { filename: './app.db' },
  useNullAsDefault: true,
  pool: {
    afterCreate: (connection, done) => connection.run('PRAGMA foreign_keys = ON', done),
  },
});
```

- **A busy database.** One connection writes at a time. Another one waits for its `busy_timeout`, 1,000 ms with `sqlite3` and 5,000 ms with `better-sqlite3`, and then fails with `SQLITE_BUSY`. In the default journal mode, `delete`, a commit also blocks the readers. `PRAGMA journal_mode = WAL`, which the file keeps, lets them read while a connection writes.
- **Numbers in text columns.** `better-sqlite3` sends every number as a decimal. A `7` for a text column is stored as `'7.0'`, and `where('code', 7)` doesn't find `'7'`, so a relation from an integer column to a text column finds no rows. `sqlite3` sends whole numbers as integers, and both work there. Give text columns strings, and both columns of a relation the same type.
- **Dates are milliseconds.** Both clients bind a `Date` as its milliseconds, and SQLite stores that number, whatever the column's type:

<!-- doc-test: only sqlite -->

```js
await knex('people').insert({ name: 'Ada', birthDate: new Date('1815-12-10T00:00:00Z') });
const ada = await Person.query().findOne({ name: 'Ada' });

// -4861728000000
console.log(ada.birthDate);
```

<!-- doc-test: run
if (typeof ada !== 'undefined') {
  require('node:assert/strict').equal(ada.birthDate, -4861728000000);
}
-->

`fn.now()` and `CURRENT_TIMESTAMP` are text instead, like `'2026-12-25 22:12:56'`, in UTC and whole seconds. A column that gets both holds numbers and strings, which don't compare with each other. Write one kind: `Date` values, or strings in the format of `CURRENT_TIMESTAMP`.

- **`LIKE` ignores case** for ASCII letters, in raw SQL and in `whereILike()`. `whereLike()` compares the case since 5.16.0, as it does on the other databases: see [whereLike() on SQLite](/fork/knex.md#wherelike-on-sqlite).

<!-- doc-test: only sqlite -->

```js
// [ 'Ada' ]
const ignoringCase = await Person.query().whereILike('name', 'ada').select('name');
// []
const comparingCase = await Person.query().whereLike('name', 'ada').select('name');
```

<!-- doc-test: run
if (typeof ignoringCase !== 'undefined') {
  require('node:assert/strict').deepEqual(ignoringCase.map((it) => it.name), ['Ada']);
  require('node:assert/strict').deepEqual(comparingCase, []);
}
-->

- **Lengths aren't checked**: a `varchar(3)` column stores `'abcdef'` whole.
- **Decimals are numbers**, stored as floating point: `12.30` comes back as `12.3`, and sums can have rounding errors. Store whole cents in an integer column for money.
