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
  // The connection settings of the knex config. mysql2's `jsonStrings` turns
  // off its parsing of JSON columns.
  connectionSettings?: { jsonStrings?: unknown };
  acquireConnection?: () => Promise<unknown>;
  releaseConnection?: (connection: unknown) => unknown;
  // The `wrapIdentifier` of the knex config, applied to a name.
  customWrapIdentifier?: (value: string, origImpl: (value: string) => string) => string;
  // The database of the connection settings, which knex's mysql clients read
  // the columns of a table from.
  database?: () => unknown;
}

// The parts of a knex instance that are read here. Anything can be passed in,
// and the functions check what they read.
interface KnexLike {
  client?: KnexClientLike;
  raw?: (sql: string, bindings?: unknown[]) => PromiseLike<unknown>;
}

// The parts of knex builders and raws that are read here.
interface KnexValueLike {
  select?: unknown;
  column?: unknown;
  grouping?: unknown;
  isRawInstance?: boolean;
  toSQL?: unknown;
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

// Whether the database puts the nulls of an ascending order last, and those of a
// descending one first. The others do it the other way around, CockroachDB
// among them, whose knex client has the dialect of PostgreSQL.
function sortsNullsLast(knex: unknown): boolean {
  switch (getDialect(knex)) {
    case 'postgresql':
      return (knex as KnexLike).client!.driverName !== 'cockroachdb';
    case 'redshift':
    case 'oracle':
    case 'oracledb':
      return true;
    default:
      return false;
  }
}

function isOracle(knex: unknown): boolean {
  const dialect = getDialect(knex);
  return dialect === 'oracledb';
}

function isMySql(knex: unknown): boolean {
  if (knex === lastKnown) {
    return lastKnownIsMySql;
  }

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

// Whether an upsert on the mysql dialect can name the row it tried to insert
// with a row alias, `insert ... values (...) as excluded on duplicate key
// update c = excluded.c`, instead of `values(c)`, which MySQL deprecated in
// 8.0.20. MySQL 8.0.19 and newer have it, MariaDB doesn't. The version must be
// known, from the knex config or from the server: `values(c)` works on every
// version, with a deprecation warning on the new ones.
function mySqlHasRowAlias(knex: unknown): boolean {
  if (!isMySql(knex) || isMariaDb(knex)) {
    return false;
  }

  const client = (knex as KnexLike).client!;
  let version = configVersion(client);

  if (version === '') {
    version = serverVersion(client);
  }

  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);

  if (match === null) {
    // A version without a patch, like '8.0', only counts from 8.1.
    const short = /^(\d+)\.(\d+)$/.exec(version);
    return short !== null && (Number(short[1]) > 8 || (short[1] === '8' && Number(short[2]) >= 1));
  }

  const [major, minor, patch] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return major > 8 || (major === 8 && (minor > 0 || patch >= 19));
}

function configVersion(client: KnexClientLike): string {
  const version = client.config && client.config.version;
  return typeof version === 'string' ? version : '';
}

interface MySqlServer {
  mariaDb: boolean;
  version: string;
  // mysql2 on MariaDB: whether the driver returns JSON columns parsed, see
  // `mysql2ParsesJson()`.
  jsonParsed?: boolean;
}

// The servers of the mysql and mysql2 clients, for each knex configuration.
// knex copies the configuration to the clients of its transactions, but not
// what it learned from the server.
const servers = new WeakMap<object, MySqlServer>();

// The error of MySQL and MariaDB for a function that they don't have.
const ER_SP_DOES_NOT_EXIST = 1305;

// The pending `learnMySqlServer()` calls, so that the queries that start before
// the first one finishes wait for it.
const learning = new WeakMap<object, Promise<void>>();

function serverVersion(client: KnexClientLike): string {
  const server = servers.get(client.config!);

  if (server !== undefined) {
    return server.version;
  }

  // knex sets both once it has asked the server, for MySQL too.
  return typeof client.isMariaDB === 'boolean' && typeof client.version === 'string'
    ? client.version
    : '';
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
    lastKnownIsMySql = isMySql(knex);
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
// The answer of `isMySql()` for it, which an insert asks twice.
let lastKnownIsMySql = false;

function checkMySqlServerUnknown(knex: KnexLike): boolean {
  const client = knex.client;

  if (!client || (client.dialect !== 'mysql' && client.dialect !== 'mysql2')) {
    return false;
  }

  const config = client.config;

  if (!config || client.driverName === 'mariadb') {
    return false;
  }

  let server = servers.get(config);

  if (server === undefined) {
    const version = configVersion(client);

    if (version !== '') {
      server = { mariaDb: /mariadb/i.test(version), version };
    } else if (typeof client.isMariaDB === 'boolean') {
      // knex has connected. Its transactions read it from here.
      server = { mariaDb: client.isMariaDB, version: serverVersion(client) };
      servers.set(config, server);
    }
  }

  // Once the server is known, only mysql2 on MariaDB still asks how its driver
  // returns JSON columns, see `mysql2ParsesJson()`.
  if (
    server !== undefined &&
    !(server.mariaDb && server.jsonParsed === undefined && client.driverName === 'mysql2')
  ) {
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
  const pending = learning.get(config);

  if (pending !== undefined) {
    // The question of another query can fail for a reason of its own, like a
    // transaction that has ended. Then this query asks itself.
    return pending.then(() =>
      isMySqlServerUnknown(knex as KnexLike) ? askMySqlServer(knex as KnexLike) : undefined,
    );
  }

  const promise = askMySqlServer(knex as KnexLike).finally(() => learning.delete(config));
  learning.set(config, promise);
  return promise;
}

async function askMySqlServer(knex: KnexLike): Promise<void> {
  const config = knex.client!.config!;
  const server = servers.get(config) ?? (await findMySqlServer(knex));

  if (server === null) {
    return;
  }

  if (server.mariaDb && server.jsonParsed === undefined && knex.client!.driverName === 'mysql2') {
    server.jsonParsed = await mysql2ParsesJson(knex);
  }

  servers.set(config, server);
}

// The server of `knex`, or `null` if asking it failed.
async function findMySqlServer(knex: KnexLike): Promise<MySqlServer | null> {
  const client = knex.client!;
  const configured = configVersion(client);

  if (configured !== '') {
    return { mariaDb: /mariadb/i.test(configured), version: configured };
  }

  if (!client.transacting && client.acquireConnection && client.releaseConnection) {
    const connection = await client.acquireConnection();
    await client.releaseConnection(connection);
  }

  if (typeof client.isMariaDB === 'boolean') {
    return { mariaDb: client.isMariaDB, version: serverVersion(client) };
  }

  // Only knex's own mysql clients, which ask the server the same way. Clients
  // that mock knex's get no query that they don't expect.
  if (!isKnexMySqlClient(knex)) {
    return { mariaDb: false, version: '' };
  }

  let version: unknown;

  try {
    // mysql and mysql2 resolve raw queries with [rows, fields].
    const result = (await knex.raw!('select version() as version')) as
      | [Array<{ version?: unknown }>]
      | undefined;
    version = result?.[0]?.[0]?.version;
  } catch {
    return null;
  }

  const versionString = typeof version === 'string' ? version : '';
  return { mariaDb: /mariadb/i.test(versionString), version: versionString };
}

// The names of the INVISIBLE columns of a table on MySQL 8.0.23+ and MariaDB
// 10.3+, as the database names them. `select *` leaves them out, and so must a
// query that lists the columns of the table, like the one of
// `withGraphJoined()`: a column is made invisible to keep it out of the rows,
// like a password hash. knex's `columnInfo()` lists them with the others. Read
// from `information_schema` with the table and the database that
// `columnInfo()` uses.
async function invisibleMySqlColumns(knex: KnexLike, table: string): Promise<Set<string>> {
  if (!isMySql(knex) || !isKnexMySqlClient(knex)) {
    return new Set();
  }

  const client = knex.client!;
  const tableName = client.customWrapIdentifier
    ? client.customWrapIdentifier(table, (value) => value)
    : table;
  const database = client.database ? client.database() : undefined;

  const result = await knex.raw!(
    'select column_name as name from information_schema.columns ' +
      "where table_name = ? and table_schema = coalesce(?, database()) and extra like '%INVISIBLE%'",
    [tableName, database ?? null],
  );

  // mysql and mysql2 resolve raw queries with [rows, fields].
  const rows = Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result;
  const names = new Set<string>();

  if (Array.isArray(rows)) {
    for (const row of rows as Array<{ name?: unknown; NAME?: unknown }>) {
      const name = row?.name ?? row?.NAME;

      if (typeof name === 'string') {
        names.add(name);
      }
    }
  }

  return names;
}

function isKnexMySqlClient(knex: KnexLike): boolean {
  return typeof knex.client!.checkVersion === 'function' && typeof knex.raw === 'function';
}

// Whether mysql2 returns the JSON columns of MariaDB parsed. MariaDB's `JSON` is
// `LONGTEXT`, and only the extended metadata of MariaDB 10.5 and newer says
// it's JSON. mysql2 3.23 and newer reads it and parses the values, unless its
// `jsonStrings` option is set. Older versions return the text. A JSON string
// tells the two apart: `json_extract('["x"]', '$[0]')` is `"x"`, which the
// driver parses to `x`. Asked once for each knex config, by one query.
async function mysql2ParsesJson(knex: KnexLike): Promise<boolean | undefined> {
  if (!isKnexMySqlClient(knex)) {
    return false;
  }

  try {
    const result = (await knex.raw!(`select json_extract('["x"]', '$[0]') as j`)) as
      | [Array<{ j?: unknown }>]
      | undefined;
    return result?.[0]?.[0]?.j === 'x';
  } catch (error) {
    // A server without the function has no JSON columns to parse. After any
    // other error, like a pool without a free connection, it's still unknown,
    // and the next query asks again.
    return (error as { errno?: unknown } | null)?.errno === ER_SP_DOES_NOT_EXIST
      ? false
      : undefined;
  }
}

// Whether the driver returns the values of JSON columns parsed: the Postgres
// drivers for `json` and `jsonb` columns, mysql2 for MySQL's `JSON` columns,
// and the mariadb driver for MariaDB's (its `autoJsonMap`). Not mysql2 with its
// `jsonStrings` option. mysql2 on MariaDB depends on its version and options,
// which the server question finds out, see `mysql2ParsesJson()`: until then,
// the values are taken as text.
function driverParsesJson(knex: unknown): boolean {
  if (isPostgres(knex)) {
    return true;
  } else if (!isMySql(knex)) {
    return false;
  }

  const client = (knex as KnexLike).client!;

  if (client.driverName === 'mariadb') {
    return true;
  } else if (client.driverName !== 'mysql2' || client.connectionSettings?.jsonStrings) {
    return false;
  }

  return !isMariaDb(knex) || servers.get(client.config!)?.jsonParsed === true;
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

// JSON from a request can have the marker of a knex raw too, but not its
// methods, see `markers.ts`.
function isKnexRaw(value: unknown): boolean | undefined {
  return (
    hasConstructor(value) && value.isRawInstance && 'client' in value && isFunction(value.toSQL)
  );
}

function hasConstructor(value: unknown): value is KnexValueLike & object {
  return isObject(value) && isFunction(value.constructor);
}

// Whether the knex config turns on pg's pipeline mode: `connection: { ...,
// pipeline: true }`. A connection string or function can't be read, and counts
// as no.
function usesPipelineMode(knex: { client: unknown }): boolean {
  const connection = (knex.client as { config?: { connection?: unknown } }).config?.connection;
  return isObject(connection) && (connection as { pipeline?: unknown }).pipeline === true;
}

export {
  usesPipelineMode,
  getDialect,
  isPostgres,
  isMySql,
  isMariaDb,
  getMariaDbVersion,
  mariaDbReturnsInsertedRows,
  mySqlHasRowAlias,
  isMySqlServerUnknown,
  driverParsesJson,
  learnMySqlServer,
  invisibleMySqlColumns,
  isSqlite,
  isMsSql,
  isOracle,
  sortsNullsLast,
  maxBoundValues,
  isKnexQueryBuilder,
  isKnexJoinBuilder,
  isKnexRaw,
};
