const os = require('node:os');
const path = require('node:path');
const TestSession = require('./../../testUtils/TestSession');
const { Model } = require('../../');

// OBJECTION_TEST_SQL_CACHE=1 runs the whole suite with `Model.useSqlCache` on,
// so every plain query of the tests goes through the SQL cache.
if (process.env.OBJECTION_TEST_SQL_CACHE) {
  Model.useSqlCache = true;
}

// OBJECTION_TEST_PREPARED_STATEMENTS=1 also turns on
// `Model.usePreparedStatements`: on MySQL and MariaDB, the queries that the SQL
// cache runs again go through the driver's `execute()`.
if (process.env.OBJECTION_TEST_PREPARED_STATEMENTS) {
  Model.usePreparedStatements = true;
}

// Helps debugging.

// DATABASES environment variable can contain a comma separated list
// of databases to test.
const DATABASES = (process.env.DATABASES && process.env.DATABASES.split(',')) || [];

// knex's `mariadb` client on the MariaDB server of docker-compose.yml at `port`.
// `version` is the server version, which objection uses for MariaDB's differences.
function mariaDbConfig(name, version, port) {
  return {
    name,
    client: 'mariadb',
    version,
    connection: {
      host: '127.0.0.1',
      port,
      user: 'objection',
      database: 'objection_test',
      // The mariadb driver returns BIGINT values and insert ids as BigInt
      // by default.
      insertIdAsNumber: true,
      bigIntAsNumber: true,
      // Queries like `select t.*, t.a + 1 as a` return two columns with the same
      // name, which the mariadb driver rejects by default. mysql2 keeps the last.
      checkDuplicate: false,
    },
    pool: {
      min: 2,
      max: 10,
      afterCreate: (conn, cb) => {
        conn.query(`SET SESSION sql_mode='NO_AUTO_VALUE_ON_ZERO'`, (err) => {
          cb(err, conn);
        });
      },
    },
  };
}

// Makes a query fail when its connection still runs another one, as pg 9 will.
// pg 8 lets it wait, and only warns, once per process, when a third one comes.
// In pipeline mode, a connection takes several queries at once.
//
// A `ROLLBACK` may wait: knex sends it as soon as the callback of a transaction
// rejects, also while a query runs that the callback didn't wait for, like the
// others of a `Promise.all()`. Without it, the connection would go back to the
// pool with the transaction open.
function rejectQueriesAtOnce(conn) {
  const { query } = conn;

  conn.query = function (...args) {
    const text = typeof args[0] === 'string' ? args[0] : args[0].text;
    const isBusy = !this.pipeline && (this._activeQuery || this._queryQueue.length > 0);

    if (isBusy && !/^rollback\b/i.test(text)) {
      throw new Error(`the connection still runs a query, and pg 9 would reject this one: ${text}`);
    }

    return query.apply(this, args);
  };
}

describe('integration tests', () => {
  const testDatabaseConfigs = [
    {
      client: 'sqlite3',
      useNullAsDefault: true,
      connection: {
        // Separate runs at the same time need separate files.
        filename: process.env.OBJECTION_SQLITE_FILE || path.join(os.tmpdir(), 'objection_test.db'),
      },
      pool: {
        afterCreate: (conn, cb) => {
          // node-sqlite3 doesn't keep the order of the statements of a
          // connection by default: a statement sent just before ROLLBACK can
          // run after it, outside the transaction. Remove when knex does this
          // itself: https://github.com/knex/knex/pull/6569
          conn.serialize();
          conn.run('PRAGMA foreign_keys = ON', cb);
        },
      },
    },
    {
      // Only runs when named in DATABASES: the driver isn't a dependency of the
      // tests. `npm install --no-save better-sqlite3` installs it.
      optIn: true,
      client: 'better-sqlite3',
      useNullAsDefault: true,
      connection: {
        filename: process.env.OBJECTION_SQLITE_FILE || path.join(os.tmpdir(), 'objection_test.db'),
      },
    },
    {
      name: 'mysql',
      client: 'mysql2',
      connection: {
        host: '127.0.0.1',
        user: 'objection',
        database: 'objection_test',
      },
      pool: {
        min: 2,
        max: 10,
        afterCreate: (conn, cb) => {
          conn.query(`SET SESSION sql_mode='NO_AUTO_VALUE_ON_ZERO'`, (err) => {
            cb(err, conn);
          });
        },
      },
    },
    mariaDbConfig('mariadb10', '10.6.0-MariaDB', 3307),
    {
      // The mysql2 driver on MariaDB 10.6, without a `version`: objection
      // learns from the server that it's MariaDB. Only runs when named in
      // DATABASES, since it runs the same tests on the same server as mariadb10.
      name: 'mariadb10-mysql2',
      optIn: true,
      client: 'mysql2',
      connection: {
        host: '127.0.0.1',
        port: 3307,
        user: 'objection',
        database: 'objection_test',
      },
      pool: {
        min: 2,
        max: 10,
        afterCreate: (conn, cb) => {
          conn.query(`SET SESSION sql_mode='NO_AUTO_VALUE_ON_ZERO'`, (err) => {
            cb(err, conn);
          });
        },
      },
    },
    mariaDbConfig('mariadb11', '11.4.0-MariaDB', 3308),
    mariaDbConfig('mariadb13', '13.1.0-MariaDB', 3309),
    {
      client: 'postgres',
      connection: {
        host: '127.0.0.1',
        user: 'objection',
        database: 'objection_test',
      },
      pool: {
        min: 2,
        max: 10,
        afterCreate: (conn, cb) => {
          rejectQueriesAtOnce(conn);
          cb(null, conn);
        },
      },
    },
  ]
    .filter((it) => {
      const name = it.name || it.client;
      return DATABASES.includes(name) || (DATABASES.length === 0 && !it.optIn);
    })
    .map(({ optIn, ...knexConfig }) => knexConfig);

  const sessions = testDatabaseConfigs.map((knexConfig) => {
    const session = new TestSession({
      knexConfig,
    });

    describe(knexConfig.name || knexConfig.client, () => {
      before(() => {
        return session.createDb();
      });

      require('./misc')(session);
      require('./find')(session);
      require('./stream')(session);
      require('./cursorPage')(session);
      require('./insert')(session);
      require('./insertSelect')(session);
      require('./onConflictIds')(session);
      require('./batchInsert')(session);
      require('./insertGraph')(session);
      require('./upsertGraph')(session);
      require('./graphStrict')(session);
      require('./graphMarkers')(session);
      require('./update')(session);
      require('./patch')(session);
      require('./delete')(session);
      require('./relate')(session);
      require('./unrelate')(session);
      require('./manyToManyModify')(session);
      require('./withGraph')(session);
      require('./transactions')(session);
      require('./transactionHooks')(session);
      require('./transactionCommit')(session);
      require('./transactionIsolation')(session);
      require('./transactionRetry')(session);
      require('./transactionSettings')(session);
      require('./transactionSignal')(session);
      require('./transactionImmediate')(session);
      require('./queryContext')(session);
      require('./compositeKeys')(session);
      require('./compositeKeysMatrix')(session);
      require('./customQueryBuilder')(session);
      require('./crossDb')(session);
      require('./viewsAndAliases')(session);
      require('./schema')(session);
      require('./knexSnakeCase')(session);
      require('./snakeCase')(session);
      require('./knexIdentifierMapping')(session);
      require('./graph/GraphInsert')(session);
      require('./relationModify')(session);
      require('./nonPrimaryKeyRelations')(session);
      require('./staticHooks')(session);
      require('./softDeletePlugin')(session);
      require('./optimisticLockPlugin')(session);
      require('./namedFilters')(session);
      require('./modifiers')(session);
      require('./timeoutAndOptions')(session);
      require('./toKnexQuery')(session);
      require('./relationOwnerGrouping')(session);
      require('./expressions')(session);

      require('./jsonQueries')(session);

      if (session.isPostgres()) {
        require('./jsonRelations')(session);
      }

      if (session.isMySql()) {
        require('./mysqlFunctions')(session);
        require('./mysqlServerDetection')(session);
      }
    });

    return session;
  });

  after(() => {
    return Promise.all(
      sessions.map((session) => {
        return session.destroy();
      }),
    );
  });
});
