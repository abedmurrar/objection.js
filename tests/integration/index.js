const os = require('node:os');
const path = require('node:path');
const TestSession = require('./../../testUtils/TestSession');

// Helps debugging.

// DATABASES environment variable can contain a comma separated list
// of databases to test.
const DATABASES = (process.env.DATABASES && process.env.DATABASES.split(',')) || [];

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
    {
      name: 'mariadb10',
      client: 'mariadb',
      // The server version, which objection uses for MariaDB's differences.
      version: '10.6.0-MariaDB',
      connection: {
        host: '127.0.0.1',
        port: 3307,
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
    },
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
    {
      name: 'mariadb11',
      client: 'mariadb',
      // The server version, which objection uses for MariaDB's differences.
      version: '11.4.0-MariaDB',
      connection: {
        host: '127.0.0.1',
        port: 3308,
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
    },
    {
      client: 'postgres',
      connection: {
        host: '127.0.0.1',
        user: 'objection',
        database: 'objection_test',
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
      require('./onConflictIds')(session);
      require('./batchInsert')(session);
      require('./insertGraph')(session);
      require('./upsertGraph')(session);
      require('./update')(session);
      require('./patch')(session);
      require('./delete')(session);
      require('./relate')(session);
      require('./unrelate')(session);
      require('./manyToManyModify')(session);
      require('./withGraph')(session);
      require('./transactions')(session);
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
      require('./modifiers')(session);
      require('./toKnexQuery')(session);
      require('./relationOwnerGrouping')(session);
      require('./expressions')(session);

      if (session.isPostgres() || session.isMySql()) {
        require('./jsonQueries')(session);
      }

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
