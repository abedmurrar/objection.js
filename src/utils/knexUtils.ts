import { isObject, isFunction } from '../utils/objectUtils';

// The parts of a knex client that are read here.
interface KnexClientLike {
  dialect?: string;
  driverName?: string;
  config?: { version?: unknown };
  // Set by knex's mysql clients when they connect for the first time, from the
  // server's `select version()`, or from the `version` of the knex config.
  isMariaDB?: boolean;
  version?: unknown;
  // Whether this is the client of a knex transaction.
  transacting?: boolean;
  pool?: unknown;
  checkVersion?: unknown;
  acquireConnection?: () => Promise<unknown>;
  releaseConnection?: (connection: unknown) => unknown;
}

// The parts of a knex instance that are read here. Anything can be passed in,
// and the functions check what they read.
interface KnexLike {
  client?: KnexClientLike;
  raw?: (sql: string) => PromiseLike<unknown>;
}

// The parts of knex builders and raws that are read here.
interface KnexValueLike {
  select?: unknown;
  column?: unknown;
  grouping?: unknown;
  isRawInstance?: boolean;
}

function getDialect(knex: unknown): string | null {
  const type = typeof knex;
  const knexLike = knex as KnexLike;

  return (
    (knex !== null &&
      (type === 'object' || type === 'function') &&
      knexLike.client &&
      knexLike.client.dialect) ||
    null
  );
}

function isPostgres(knex: unknown): boolean {
  return getDialect(knex) === 'postgresql';
}

function isOracle(knex: unknown): boolean {
  const dialect = getDialect(knex);
  return dialect === 'oracledb';
}

function isMySql(knex: unknown): boolean {
  const dialect = getDialect(knex);
  return dialect === 'mysql' || dialect === 'mysql2';
}

// knex reports MariaDB as the `mysql` dialect, with the mysql and mysql2
// drivers too. MariaDB is recognized from knex's `mariadb` client, from a
// `version` like '11.4.0-MariaDB' in the knex config, or else from the server,
// which knex asks for its version when it connects for the first time. A
// `version` in the config is used as it is, like knex does.
//
// The SQL of a query is built before knex connects. So `execute()` makes sure
// the server is known before it builds the first query of a mysql or mysql2
// client, see `learnMySqlServer()`. Queries that are only built, by
// `toKnexQuery()` or `toKnexQuery().toString()`, before the first one runs
// are built for MySQL.
function isMariaDb(knex: unknown): boolean {
  if (!isMySql(knex)) {
    return false;
  }

  // isMySql() returned true, so the client exists.
  const client = (knex as KnexLike).client!;

  if (client.driverName === 'mariadb') {
    return true;
  }

  const version = configVersion(client);

  if (version !== '') {
    return /mariadb/i.test(version);
  }

  return client.isMariaDB === true || servers.get(client.config!)?.mariaDb === true;
}

// The MariaDB version as [major, minor], from the knex config, or else from the
// server once it's known.
function getMariaDbVersion(knex: unknown): [number, number] | null {
  if (!isMariaDb(knex)) {
    return null;
  }

  const client = (knex as KnexLike).client!;
  let version = configVersion(client);

  if (version === '' && client.driverName !== 'mariadb') {
    version = serverVersion(client);
  }

  const match = /^(\d+)\.(\d+)/.exec(version);
  return match ? [Number(match[1]), Number(match[2])] : null;
}

// Whether an insert can read the rows it wrote back with a `returning` clause
// on the mysql dialect: knex's `mariadb` client builds the clause for MariaDB
// 10.5 and newer. Its mysql and mysql2 clients never build it, and MySQL has no
// such clause.
// The version must be known: knex builds the clause for an unknown version too,
// which an older server rejects. It comes from the `version` of the knex config,
// or else from the server once knex has connected. That is remembered for the
// transactions of the knex, whose clients don't know the server.
function mariaDbReturnsInsertedRows(knex: unknown): boolean {
  if (!isMySql(knex)) {
    return false;
  }

  // isMySql() returned true, so the client exists.
  const client = (knex as KnexLike).client!;

  if (client.driverName !== 'mariadb') {
    return false;
  }

  let version = configVersion(client);

  if (version === '') {
    version = serverVersion(client);

    if (version !== '' && client.config && !servers.has(client.config)) {
      servers.set(client.config, { mariaDb: true, version });
    }
  }

  const match = /^(\d+)\.(\d+)/.exec(version);

  if (match === null) {
    return false;
  }

  const major = Number(match[1]);
  return major > 10 || (major === 10 && Number(match[2]) >= 5);
}

function configVersion(client: KnexClientLike): string {
  const version = client.config && client.config.version;
  return typeof version === 'string' ? version : '';
}

interface MySqlServer {
  mariaDb: boolean;
  version: string;
}

// The servers of the mysql and mysql2 clients, for each knex configuration.
// knex copies the configuration to the clients of its transactions, but not
// what it learned from the server.
const servers = new WeakMap<object, MySqlServer>();

// The pending `learnMySqlServer()` calls, so that the queries that start before
// the first one finishes wait for it.
const learning = new WeakMap<object, Promise<void>>();

function serverVersion(client: KnexClientLike): string {
  const server = servers.get(client.config!);

  if (server !== undefined) {
    return server.version;
  }

  return client.isMariaDB === true && typeof client.version === 'string' ? client.version : '';
}

// Whether `knex` is a mysql or mysql2 client that has no `version` in its config
// and hasn't connected yet, so it isn't known if the server is MariaDB. This is
// checked before every query, so the next queries of the same knex only compare
// it with the last one.
function isMySqlServerUnknown(knex: KnexLike): boolean {
  if (knex === lastKnown) {
    return false;
  }

  const unknown = checkMySqlServerUnknown(knex);

  if (!unknown) {
    lastKnown = knex;
  }

  return unknown;
}

// The knex of the last query, if its server needed no question. Most queries
// use the same knex as the one before, and the answer for it doesn't change, so
// they skip `knex.client`, a getter. In `bench/count.js`, the property reads of
// `checkMySqlServerUnknown()` cost about 2% of the instructions of a mocked
// `delete().where()`. With this, the check costs 0.3% to 1.2% of the small
// mocked queries.
let lastKnown: KnexLike | null = null;

function checkMySqlServerUnknown(knex: KnexLike): boolean {
  const client = knex.client;

  if (!client || (client.dialect !== 'mysql' && client.dialect !== 'mysql2')) {
    return false;
  }

  const config = client.config;

  if (
    !config ||
    client.driverName === 'mariadb' ||
    servers.has(config) ||
    configVersion(client) !== ''
  ) {
    return false;
  }

  if (typeof client.isMariaDB === 'boolean') {
    // knex has connected. Its transactions read it from here.
    servers.set(config, { mariaDb: client.isMariaDB, version: serverVersion(client) });
    return false;
  }

  // A knex without a `connection` has no pool. It can only build SQL, or
  // its queries are mocked.
  return client.transacting === true || (client.pool !== undefined && client.pool !== null);
}

// Finds out whether the server of `knex` is MariaDB, once for each knex config.
// Called by `execute()` when `isMySqlServerUnknown()` returns true.
//
// - Outside a transaction, a connection is taken from the pool and given back.
//   When the pool has to open it, knex asks the server for its version, which
//   it does for its first connection anyway, and the query then uses the same
//   connection. So this runs no query of its own.
// - In a transaction, whose connection knex opened before objection saw the
//   transaction, and when knex didn't ask the server (a pool of the driver
//   given to knex), this runs `select version()` once, in the transaction.
//
// Errors of the pool reject, like the query would. If `select version()` fails,
// the query is built for MySQL, and the next query asks again.
function learnMySqlServer(knex: unknown): Promise<void> {
  const config = (knex as KnexLike).client!.config!;
  let promise = learning.get(config);

  if (promise === undefined) {
    promise = askMySqlServer(knex as KnexLike).finally(() => learning.delete(config));
    learning.set(config, promise);
  }

  return promise;
}

async function askMySqlServer(knex: KnexLike): Promise<void> {
  const client = knex.client!;
  const config = client.config!;

  if (!client.transacting && client.acquireConnection && client.releaseConnection) {
    const connection = await client.acquireConnection();
    await client.releaseConnection(connection);
  }

  if (typeof client.isMariaDB === 'boolean') {
    servers.set(config, { mariaDb: client.isMariaDB, version: serverVersion(client) });
    return;
  }

  // Only knex's own mysql clients, which ask the server the same way. Clients
  // that mock knex's get no query that they don't expect.
  if (typeof client.checkVersion !== 'function' || typeof knex.raw !== 'function') {
    servers.set(config, { mariaDb: false, version: '' });
    return;
  }

  let version: unknown;

  try {
    // mysql and mysql2 resolve raw queries with [rows, fields].
    const result = (await knex.raw('select version() as version')) as
      | [Array<{ version?: unknown }>]
      | undefined;
    version = result?.[0]?.[0]?.version;
  } catch {
    return;
  }

  const versionString = typeof version === 'string' ? version : '';
  servers.set(config, { mariaDb: /mariadb/i.test(versionString), version: versionString });
}

// Whether the driver returns the values of JSON columns parsed: the Postgres
// drivers for `json` and `jsonb` columns, mysql2 for MySQL's `JSON` columns,
// and the mariadb driver for MariaDB's (its `autoJsonMap`). mysql2 returns
// MariaDB's as text: there, `JSON` is an alias of `LONGTEXT`.
function driverParsesJson(knex: unknown): boolean {
  if (isPostgres(knex)) {
    return true;
  } else if (!isMySql(knex)) {
    return false;
  }

  const client = (knex as KnexLike).client!;
  return client.driverName === 'mariadb' || (client.driverName === 'mysql2' && !isMariaDb(knex));
}

function isSqlite(knex: unknown): boolean {
  return getDialect(knex) === 'sqlite3';
}

function isMsSql(knex: unknown): boolean {
  return getDialect(knex) === 'mssql';
}

// The most values bound in one statement: SQL Server accepts 2100 parameters,
// SQLite 32766 (since 3.32) and Postgres 65535. MySQL and MariaDB have no such
// limit, as knex sends them the values in the SQL.
function maxBoundValues(knex: unknown): number {
  return isMsSql(knex) ? 2000 : 30000;
}

function isKnexQueryBuilder(value: unknown): boolean {
  return (
    hasConstructor(value) &&
    isFunction(value.select) &&
    isFunction(value.column) &&
    value.select === value.column &&
    'client' in value
  );
}

function isKnexJoinBuilder(value: unknown): boolean {
  return hasConstructor(value) && value.grouping === 'join' && 'joinType' in value;
}

function isKnexRaw(value: unknown): boolean | undefined {
  return hasConstructor(value) && value.isRawInstance && 'client' in value;
}

function hasConstructor(value: unknown): value is KnexValueLike & object {
  return isObject(value) && isFunction(value.constructor);
}

export {
  getDialect,
  isPostgres,
  isMySql,
  isMariaDb,
  getMariaDbVersion,
  mariaDbReturnsInsertedRows,
  isMySqlServerUnknown,
  driverParsesJson,
  learnMySqlServer,
  isSqlite,
  isMsSql,
  isOracle,
  maxBoundValues,
  isKnexQueryBuilder,
  isKnexJoinBuilder,
  isKnexRaw,
};
