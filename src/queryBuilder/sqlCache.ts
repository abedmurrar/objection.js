// The SQL cache of `Model.useSqlCache`. Most of the time of a small query
// like `findById()` goes into building the knex query and compiling it to SQL.
// For the same shape of query, that SQL is the same every time and only the
// values differ, so the compiled SQL is cached by the shape and run with the new
// values.
//
// The shape is read from the operations after the `onBuild()` hooks have run,
// so it's what knex is given. Only operations whose SQL is known not to depend
// on their values are cached: `where()`, `whereNot()`, `whereNull()`,
// `whereBetween()`, `whereIn()` and their variants of columns with plain values
// or `null`, `whereComposite()` (`findById()`), `select()`, `orderBy()` and
// `groupBy()` of columns, `limit()`, `offset()`, `first()`, `delete()`,
// `patch()`, `update()` and the `insert()` of one row with plain values or
// `null`, also through `$query()`, and `whereInComposite()` of one column with a
// list of plain values, which eager loading builds: the list is padded to one of
// a few lengths (see `inListPadding.ts`), each a shape of its own. The join of
// a many-to-many relation with its join table is cached too. A column is a name
// or a `ref()` of one. A query with any other operation that builds SQL, or with
// a value that changes the SQL (`raw()`, a subquery, an object, a callback), is
// built as usual.
//
// The count of `resultSize()`, which `page()` runs too, is cached when the query
// it counts would be.
//
// An `orWhere()` can make objection put where clauses in parentheses, by the
// scope they are in (see `whereScopes.ts`), so the key of a query with one says
// which of its clauses are in the same scope.
//
// Values never go into the key. The key is the operations' names and their
// non-value arguments, the table and its alias, the model class and the knex
// config. On the first run of a shape, the bindings that knex compiled must be
// the values the cache read, in the same order, or the shape isn't cached.
//
// A cache hit gives knex a query builder whose `toSQL()` returns the cached SQL
// with the new values, so knex's runner does everything else as usual: the
// connection or transaction, the `query` events, timeouts and the response.

import { getQueryProps } from '../model/modelQueryProps';
import { BoundedCache } from '../utils/boundedCache';
import { isPostgres } from '../utils/knexUtils';
import { HookBits } from './operations/QueryBuilderOperation';
import { KnexOperation } from './operations/KnexOperation';
import { JoinOperation } from './operations/JoinOperation';
import { WhereInListOperation, isPlainValue, plainInList } from './operations/WhereInListOperation';
import { isAndOnlyName, whereScopeKey } from './whereScopes';
import { WhereCompositeOperation } from './operations/WhereCompositeOperation';
import {
  WhereInCompositeOperation,
  isAnyArray,
} from './operations/whereInComposite/WhereInCompositeOperation';
import { WhereInCompositeSqliteOperation } from './operations/whereInComposite/WhereInCompositeSqliteOperation';
import { nonNullInValues, padInList, paddedLength } from '../utils/inListPadding';
import { SelectOperation } from './operations/select/SelectOperation';
import { FirstOperation } from './operations/FirstOperation';
import { DeleteOperation } from './operations/DeleteOperation';
import { UpdateOperation } from './operations/UpdateOperation';
import { InstanceUpdateOperation } from './operations/InstanceUpdateOperation';
import { InsertOperation } from './operations/InsertOperation';
import { InstanceInsertOperation } from './operations/InstanceInsertOperation';
import { getJoinedColumns } from './joinedColumns';
import { flatten, isPlainObject } from '../utils/objectUtils';
import type { QueryBuilderOperation } from './operations/QueryBuilderOperation';
import type { ReferenceBuilder } from './ReferenceBuilder';
import type { QueryBuilder } from './operations/types';
import type { KnexLike, ModelClass } from './QueryBuilderOperationSupport';

// What knex's `toSQL()` returned for a shape, without its bindings and uid.
type CompiledSql = Record<string, unknown> & { sql: string };

// The compiled SQL of each shape, or `null` for a shape that can't be cached,
// by model class and by knex config (transactions share the config of their
// knex).
const caches = new WeakMap<object, WeakMap<ModelClass, BoundedCache<CompiledSql | null>>>();

// The operators of `where()` whose SQL doesn't depend on the value.
const WHERE_OPERATORS = new Set(['=', '<', '>', '<=', '>=', '<>', '!=', 'like', 'not like']);

const SEPARATOR = '\u0001';

// The start of the `__knexQueryUid` of the queries whose SQL comes from the cache.
const CACHED_UID = 'objection-sql-cache-';

let uid = 0;

// The shape of a query and the values in the order knex binds them.
class Shape {
  parts: string[] = [];
  rowValues: unknown[] = [];
  whereValues: unknown[] = [];
  limitValues: unknown[] = [];
  offsetValues: unknown[] = [];
  hasWrite = false;
  hasOrderOrRange = false;
  hasOr = false;

  values(): unknown[] {
    return this.rowValues.concat(this.whereValues, this.limitValues, this.offsetValues);
  }
}

// The knex query of `builder`, from the cache when its shape is cached. `build`
// builds it as usual. `kind` tells queries apart that `build` makes of the same
// builder, like the count of `resultSize()`.
function buildCachedKnexQuery(
  builder: QueryBuilder,
  build: (b: QueryBuilder) => KnexLike,
  knex: KnexLike = builder.knex(),
  kind: string | null = null,
): KnexLike {
  const config = (knex as { client?: { config?: object } }).client?.config;
  const shape = config && !inheritsKnexSettings(builder) ? readShape(builder) : null;

  if (shape === null) {
    return build(builder);
  }

  const cache = cacheOf(config!, builder.modelClass());

  if (kind !== null) {
    shape.parts.push(kind);
  }

  const key = shapeKey(builder, shape);
  const compiled = cache.get(key);

  if (compiled === null) {
    return build(builder);
  }

  const values = shape.values();

  if (compiled === undefined) {
    const knexQuery = build(builder);
    const compiled = compile(knexQuery, values);
    // The SQL counts toward the cache's bound along with the key: a short key
    // can stand for long SQL.
    cache.set(key, compiled, compiled === null ? 0 : compiled.sql.length);
    return knexQuery;
  }

  const prepared = builder.modelClass().usePreparedStatements === true && preparesStatements(knex);
  return cachedKnexQuery(knex, compiled, values, prepared);
}

// Whether the query gets the `timeout()` or `options()` of a query it was
// started from. They are in what knex's `toSQL()` returns, so the cached SQL of
// the shape would have them, or not, for every query of the shape. Its own
// `timeout()` and `options()` make a shape that isn't cached.
function inheritsKnexSettings(builder: QueryBuilder): boolean {
  if (!builder.$$fields.context.knexSettings) {
    return false;
  }

  for (
    let query = builder.$$fields.parentQuery;
    query !== null;
    query = query.$$fields.parentQuery
  ) {
    if (query.has('timeout') || query.has('options')) {
      return true;
    }
  }

  return false;
}

function cacheOf(config: object, modelClass: ModelClass): BoundedCache<CompiledSql | null> {
  let byModel = caches.get(config);

  if (byModel === undefined) {
    byModel = new WeakMap();
    caches.set(config, byModel);
  }

  let cache = byModel.get(modelClass);

  if (cache === undefined) {
    cache = new BoundedCache();
    byModel.set(modelClass, cache);
  }

  return cache;
}

function shapeKey(builder: QueryBuilder, shape: Shape): string {
  return (
    builder.tableName() +
    SEPARATOR +
    builder.tableRef() +
    SEPARATOR +
    (builder.isPartial() ? 'partial' : '') +
    SEPARATOR +
    shape.parts.join(SEPARATOR)
  );
}

// The compiled SQL of `knexQuery`, or `null` when it can't be cached: knex
// compiled several statements, or bindings other than `values`.
function compile(knexQuery: KnexLike, values: unknown[]): CompiledSql | null {
  const compiled = (knexQuery as { toSQL(): unknown }).toSQL() as Record<string, unknown>;

  if (Array.isArray(compiled) || typeof compiled.sql !== 'string') {
    return null;
  }

  const bindings = compiled.bindings as unknown[] | undefined;

  if (!Array.isArray(bindings) || bindings.length !== values.length) {
    return null;
  }

  for (let i = 0; i < values.length; ++i) {
    if (!isSameBinding(bindings[i], values[i])) {
      return null;
    }
  }

  const { bindings: _, __knexQueryUid: __, toNative: ___, ...rest } = compiled;
  return rest as CompiledSql;
}

// Whether knex bound `value`: the same value, or for the array of
// `column = any(?)`, the same values.
function isSameBinding(binding: unknown, value: unknown): boolean {
  if (binding === value) {
    return true;
  }

  // The row of a write is converted for the shape and again for knex, and each time
  // its dates are copied.
  if (binding instanceof Date && value instanceof Date) {
    return Object.is(binding.getTime(), value.getTime());
  }

  if (!Array.isArray(binding) || !Array.isArray(value) || binding.length !== value.length) {
    return false;
  }

  for (let i = 0; i < value.length; ++i) {
    if (binding[i] !== value[i]) {
      return false;
    }
  }

  return true;
}

// A knex query builder whose `toSQL()` returns the compiled SQL with `values`.
// With `prepared`, the client runs it as a prepared statement.
function cachedKnexQuery(
  knex: KnexLike,
  compiled: CompiledSql,
  values: unknown[],
  prepared: boolean,
): KnexLike {
  const knexQuery = (knex as { queryBuilder(): KnexLike }).queryBuilder();
  const client = (knexQuery as { client: KnexClient }).client;
  const types =
    prepared && !textOnly.has(compiled) ? typesComment(client.driverName, values) : null;

  (knexQuery as { toSQL(): unknown }).toSQL = () => {
    // knex's runner changes the object it's given, like the SQL into `$1`
    // placeholders on postgres, so each call gets a new one.
    const query: Record<string, unknown> = {
      ...compiled,
      options: { ...(compiled.options as object) },
      bindings: values.slice(),
      __knexQueryUid: `${CACHED_UID}${++uid}`,
    };

    if (types !== null) {
      query.objectionPrepared = { types, compiled };
    }

    // Reads the query's SQL when called, as knex's does, so that it has what
    // was added to it, like the comment of `sqlTags()`.
    query.toNative = () => ({
      sql: client.positionBindings(query.sql as string),
      bindings: client.prepBindings(values.slice()),
    });

    return query;
  };

  return knexQuery;
}

interface KnexClient {
  driverName?: string;
  positionBindings(sql: string): string;
  prepBindings(bindings: unknown[]): unknown[];
}

// Prepared statements, `usePreparedStatements`. knex's mysql2 and mariadb
// clients send every query with the driver's `connection.query()`, the text
// protocol. Both drivers also have `connection.execute()`, which prepares the
// statement on the connection the first time and then only sends the values,
// so the server doesn't parse and plan it again. The driver keeps the
// statements of each connection, up to its own bound.
//
// The client of the knex, or of the transaction, gets its own `_query()`,
// which runs the queries that the SQL cache marks with `execute()` and every
// other query with knex's `_query()`. Only clients of models with
// `usePreparedStatements` get it.

interface MySqlClient {
  driverName?: string;
  connectionSettings?: { typeCast?: unknown };
  _query(connection: unknown, obj: unknown): Promise<unknown>;
  constructor: { prototype: { _query(connection: unknown, obj: unknown): Promise<unknown> } };
}

interface PreparedQuery {
  sql: string;
  bindings: unknown[];
  options?: object;
  // The comment of `typesComment()`, and the cached SQL of the shape.
  objectionPrepared?: { types: string; compiled: CompiledSql };
  response?: unknown;
}

type ExecuteCallback = (err: unknown, rows?: unknown, fields?: unknown) => void;

interface ExecutingConnection {
  // The settings of a mysql2 connection, also of one from a pool of its own.
  config?: { typeCast?: unknown };
  execute(options: object, values: unknown[], callback: ExecuteCallback): void;
}

// The callback API of mariadb, which knex uses.
interface MariaDbConnection {
  prepare(options: object, callback: (err: unknown, statement: MariaDbStatement) => void): void;
}

interface MariaDbStatement {
  execute(
    values: unknown[],
    options: object,
    callback: (err: unknown, result?: [rows: unknown, fields: unknown]) => void,
  ): void;
  // Gives the statement back to the driver's cache, which keeps it prepared.
  close(): void;
}

// A column of a result. Only mariadb has a `scale`.
interface ResultColumn {
  columnType?: number;
  scale?: number;
}

// The types of the MySQL protocol that `readsOtherValue()` checks.
const FLOAT_TYPE = 4;
const TIME_TYPE = 11;

// ER_MAX_PREPARED_STMT_COUNT_REACHED: the server has as many statements as its
// `max_prepared_stmt_count` allows. The query didn't run.
const MAX_STATEMENTS_ERROR = 1461;

// The shapes that select a column of `readsOtherValue()`. They always run with
// the text protocol, like the first run of every shape.
const textOnly = new WeakSet<CompiledSql>();

// Whether the driver reads another value from the column of a prepared
// statement than from that of the text protocol. The server writes a `FLOAT`
// with 6 digits as text, so `0.1` is `0.10000000149011612` in the other one,
// and mariadb gives a `TIME(3)` 6 digits after the seconds, or none for zero.
function readsOtherValue(driverName: string | undefined, column: ResultColumn): boolean {
  return (
    column.columnType === FLOAT_TYPE ||
    (column.columnType === TIME_TYPE && driverName === 'mariadb' && column.scale !== 0)
  );
}

// Whether the queries of `knex` can run as prepared statements. Gives its
// client the `_query()` that runs them.
function preparesStatements(knex: KnexLike): boolean {
  const client = (knex as { client?: MySqlClient }).client;

  if (client === undefined || (client.driverName !== 'mysql2' && client.driverName !== 'mariadb')) {
    return false;
  }

  if (client._query !== preparedQuery) {
    client._query = preparedQuery;
  }

  return true;
}

// The types of `values`, as the comment that the SQL of their prepared statement
// ends with, or `null` for values that need the text protocol.
//
// MySQL keeps the type of a parameter from one run of a statement to the next.
// After a number, it turned a string into a number too, so `name = 'x'` matched
// every name that isn't a number, and `ENUM` and `JSON` columns stored another
// value or none. With the comment, each list of types is a statement of its own.
//
// The drivers send a number as a double, and MySQL writes a double from 1e15 on
// with an exponent: a text column got `1e15`, not `1000000000000000`. mysql2
// sends a bigint as a string when the server doesn't ask for an integer, and a
// `BIT` column stores the bytes of a string. They send a `Date` as a date and
// not as text, and a text column is compared with it as a date then.
function typesComment(driverName: string | undefined, values: unknown[]): string | null {
  let types = '';

  for (const value of values) {
    if (typeof value === 'number' && Math.abs(value) >= 1e15) {
      return null;
    }

    if (
      (typeof value === 'bigint' && driverName !== 'mariadb') ||
      (typeof value === 'object' && value !== null)
    ) {
      return null;
    }

    types += value === null ? ' null' : ` ${typeof value}`;
  }

  return ` /*${types} */`;
}

// Whether the connection has a `typeCast` function, or `typeCast: false`. Both
// are given the bytes of each value, which for a number or a date are text in
// the text protocol only: `field.string()` of a `BIGINT` read other bytes in the
// rows of a prepared statement, and moved the columns after it.
function hasTypeCast(client: MySqlClient, connection: ExecutingConnection): boolean {
  const typeCast = connection.config?.typeCast ?? client.connectionSettings?.typeCast;
  return typeCast === false || typeof typeCast === 'function';
}

// knex's own `_query()`. A transaction's client is created from the prototype,
// not from the knex's client, so this never finds `preparedQuery()`.
function textQuery(client: MySqlClient, connection: unknown, obj: unknown): Promise<unknown> {
  return client.constructor.prototype._query.call(client, connection, obj);
}

// Runs a prepared statement with the driver.
//
// mariadb's own `execute()` sends the prepare and the execute together to a
// MariaDB server, before it knows the id of the statement, so the execute asks
// for the last one of the connection. When the server had no room for another
// statement, that was the one before: a find by id ran an earlier delete with
// its id. So here the execute waits until the statement exists.
function executeStatement(
  driverName: string | undefined,
  connection: unknown,
  options: object,
  values: unknown[],
  callback: ExecuteCallback,
): void {
  if (driverName !== 'mariadb') {
    (connection as ExecutingConnection).execute(options, values, callback);
    return;
  }

  (connection as MariaDbConnection).prepare(options, (prepareError, statement) => {
    if (prepareError) {
      callback(prepareError);
      return;
    }

    statement.execute(values, { ...options, metaAsArray: true }, (err, result) => {
      statement.close();
      callback(err, result?.[0], result?.[1]);
    });
  });
}

function preparedQuery(this: MySqlClient, connection: unknown, obj: unknown): Promise<unknown> {
  const query = obj as PreparedQuery | null;
  const prepared =
    query !== null && typeof query === 'object' ? query.objectionPrepared : undefined;

  if (prepared === undefined || hasTypeCast(this, connection as ExecutingConnection)) {
    return textQuery(this, connection, obj);
  }

  const { types, compiled } = prepared;

  return new Promise((resolve, reject) => {
    executeStatement(
      this.driverName,
      connection,
      { ...query!.options, sql: query!.sql + types },
      query!.bindings,
      (err, rows, fields) => {
        if (err) {
          if ((err as { errno?: number }).errno === MAX_STATEMENTS_ERROR) {
            resolve(textQuery(this, connection, obj));
          } else {
            reject(err);
          }

          return;
        }

        // Only a select runs again. A write that returns rows, like an insert
        // on MariaDB, returns its ids.
        if (
          compiled.method === 'select' &&
          Array.isArray(fields) &&
          fields.some((column: ResultColumn) => readsOtherValue(this.driverName, column))
        ) {
          textOnly.add(compiled);
          resolve(textQuery(this, connection, obj));
          return;
        }

        // The response that knex's mysql clients read, as their `_query()`
        // sets it.
        query!.response = [rows, fields];
        resolve(query);
      },
    );
  });
}

// The shape of the query, or `null` if an operation that builds SQL can't be
// cached.
function readShape(builder: QueryBuilder): Shape | null {
  const shape = new Shape();
  let cacheable = true;

  builder.forEachOperation(true, (op: QueryBuilderOperation) => {
    if ((op.hookMask() & HookBits.onBuildKnex) === 0) {
      // It doesn't build SQL. Operations that add others in `onBuild()`, like
      // `findById()`, have already added them.
      return true;
    }

    // The child operations are visited after it. Only the `findById()` that
    // `$query().patch()` adds is known to build the same SQL every time.
    if (
      (op.childOperations.length !== 0 && op.constructor !== InstanceUpdateOperation) ||
      !readOperation(builder, op, shape)
    ) {
      cacheable = false;
      return false;
    }

    return true;
  });

  if (!cacheable) {
    return null;
  }

  // `delete()` warns about, or rejects, an order, a limit and an offset when it
  // builds, which a cached query wouldn't do. Updates with them aren't cached
  // either.
  if (shape.hasWrite && shape.hasOrderOrRange) {
    return null;
  }

  if (shape.hasOr) {
    const scopes = whereScopeKey(builder);

    // The first run would only notice values in another order when they differ.
    if (scopes === null) {
      return null;
    }

    shape.parts.push(`scopes:${scopes}`);
  }

  return shape;
}

// Adds the operation to the shape. Returns false if it can't be cached.
function readOperation(builder: QueryBuilder, op: QueryBuilderOperation, shape: Shape): boolean {
  const ctor = op.constructor;

  if (ctor === KnexOperation) {
    return readKnexOperation(builder, op as KnexOperation, shape);
  } else if (ctor === JoinOperation) {
    return readJoin(op as JoinOperation, shape);
  } else if (ctor === WhereInListOperation) {
    return readWhereIn(builder, op as WhereInListOperation, shape);
  } else if (ctor === WhereCompositeOperation) {
    return readWhereComposite(op as WhereCompositeOperation, shape);
  } else if (ctor === WhereInCompositeOperation || ctor === WhereInCompositeSqliteOperation) {
    return readWhereInComposite(builder, op as WhereInCompositeOperation, shape);
  } else if (ctor === SelectOperation) {
    return readSelect(builder, op as SelectOperation, shape);
  } else if (ctor === FirstOperation) {
    // `first()` adds `limit(1)` only with `useLimitInFirst`, and only to finds.
    if (builder.modelClass().useLimitInFirst && builder.isFind()) {
      shape.parts.push('first:1');
      shape.limitValues.push(1);
      shape.hasOrderOrRange = true;
    } else {
      shape.parts.push('first');
    }

    return true;
  } else if (ctor === DeleteOperation) {
    shape.parts.push('delete');
    shape.hasWrite = true;
    return true;
  } else if (ctor === UpdateOperation || ctor === InstanceUpdateOperation) {
    return readUpdate(builder, op as UpdateOperation, shape);
  } else if (
    ctor === InsertOperation ||
    ctor === InstanceInsertOperation ||
    // The inserts of the relations, which can't be imported here. Their own
    // property, so a class that extends one of them isn't cached.
    Object.hasOwn(ctor, 'insertsRowsOnly')
  ) {
    return readInsert(builder, op as InsertOperation, shape);
  }

  return false;
}

// Only the join of a many-to-many relation with its join table: the columns that
// the callback of another join compares aren't known.
function readJoin(op: JoinOperation, shape: Shape): boolean {
  const args = op.args;

  if (args === null || args.length !== 2 || !isSource(args[0])) {
    return false;
  }

  const columns = getJoinedColumns(args[1]);

  if (columns === null || !columns.every(isColumn)) {
    return false;
  }

  shape.parts.push(`${op.name}:${args[0] as string} on ${columns.join(',')}`);
  return true;
}

function readKnexOperation(builder: QueryBuilder, op: KnexOperation, shape: Shape): boolean {
  const args = op.args;

  if (args === null) {
    return false;
  }

  switch (op.name) {
    case 'where':
    case 'andWhere':
    case 'orWhere':
    case 'whereNot':
    case 'andWhereNot':
    case 'orWhereNot':
      return readWhere(builder, op.name, args, shape);

    case 'whereNull':
    case 'whereNotNull':
    case 'orWhereNull':
    case 'orWhereNotNull': {
      const column = args.length === 1 ? columnKey(builder, args[0]) : null;

      if (column === null) {
        return false;
      }

      pushWhere(shape, op.name, column);
      return true;
    }

    case 'whereBetween':
    case 'andWhereBetween':
    case 'orWhereBetween':
    case 'whereNotBetween':
    case 'andWhereNotBetween':
    case 'orWhereNotBetween': {
      const range = args[1];
      const column = columnKey(builder, args[0]);

      if (
        args.length === 2 &&
        column !== null &&
        Array.isArray(range) &&
        range.length === 2 &&
        range.every(isPlainValue)
      ) {
        pushWhere(shape, op.name, `${column}:${typeof range[0]}:${typeof range[1]}`);
        shape.whereValues.push(range[0], range[1]);
        return true;
      }

      return false;
    }

    case 'orderBy': {
      const column = columnKey(builder, args[0]);

      if (
        column !== null &&
        (args.length === 1 ||
          (args.length === 2 && typeof args[1] === 'string' && /^(asc|desc)$/i.test(args[1])))
      ) {
        shape.parts.push(`orderBy:${column}:${(args[1] as string) || ''}`);
        shape.hasOrderOrRange = true;
        return true;
      }

      return false;
    }

    case 'groupBy': {
      // knex reads only the array of `groupBy(['a'], 'b')`.
      const columns = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;

      const keys = columns.map((column) => columnKey(builder, column));

      if (keys.length === 0 || keys.includes(null)) {
        return false;
      }

      shape.parts.push(`groupBy:${keys.join(',')}`);
      return true;
    }

    case 'limit':
    case 'offset': {
      if (args.length === 1 && Number.isSafeInteger(args[0]) && (args[0] as number) >= 0) {
        shape.hasOrderOrRange = true;

        // knex leaves `offset(0)` out of the SQL on some databases, so it's a
        // shape of its own that binds nothing. Where knex binds it, the check
        // of the first run doesn't cache the shape.
        if (op.name === 'offset' && args[0] === 0) {
          shape.parts.push('offset:0');
          return true;
        }

        shape.parts.push(op.name);
        (op.name === 'limit' ? shape.limitValues : shape.offsetValues).push(args[0]);
        return true;
      }

      return false;
    }

    default:
      return false;
  }
}

// `where(column, value)`, `where(column, operator, value)` and `where({ column:
// value })`, and their variants. A `null` is a part of the shape: knex writes
// `is null` for it, without a binding.
function readWhere(builder: QueryBuilder, name: string, args: unknown[], shape: Shape): boolean {
  const operator = args[1];

  if (args.length === 1 && isPlainObject(args[0])) {
    const columns = Object.keys(args[0] as object);
    const values: unknown[] = Object.values(args[0] as object);

    if (columns.length === 0 || !columns.every(isColumn) || !values.every(isValueOrNull)) {
      return false;
    }

    const parts = columns.map((it, i) => `${it}:${whereType(values[i])}`);
    pushWhere(shape, name, `{${parts.join(',')}}`);
    shape.whereValues.push(...values.filter((value) => value !== null));
    return true;
  }

  const column = columnKey(builder, args[0]);

  if (column === null) {
    return false;
  }

  if (args.length === 2 && isValueOrNull(operator)) {
    pushWhere(shape, name, `${column}:=:${whereType(operator)}`);

    if (operator !== null) {
      shape.whereValues.push(operator);
    }

    return true;
  }

  if (
    args.length === 3 &&
    typeof operator === 'string' &&
    WHERE_OPERATORS.has(operator.toLowerCase()) &&
    isPlainValue(args[2])
  ) {
    pushWhere(shape, name, `${column}:${operator}:${typeof args[2]}`);
    shape.whereValues.push(args[2]);
    return true;
  }

  return false;
}

// `whereIn(column, values)` and its variants, whose list the query pads to the
// same length.
function readWhereIn(builder: QueryBuilder, op: WhereInListOperation, shape: Shape): boolean {
  const list = plainInList(op.args);
  const column = columnKey(builder, op.args?.[0]);

  if (list === null || column === null) {
    return false;
  }

  const values = padInList(list);
  const clause = `${column}:${typeof values[0]}:${values.length}`;
  pushWhere(shape, op.name as string, clause);

  for (const value of values) {
    shape.whereValues.push(value);
  }

  return true;
}

function pushWhere(shape: Shape, name: string, clause: string): void {
  shape.parts.push(`${name}:${clause}`);

  // An `or` can make objection put the clauses of a scope in parentheses.
  if (!isAndOnlyName(name)) {
    shape.hasOr = true;
  }
}

function isValueOrNull(value: unknown): boolean {
  return value === null || isPlainValue(value);
}

function whereType(value: unknown): string {
  return value === null ? 'null' : typeof value;
}

function readWhereComposite(op: WhereCompositeOperation, shape: Shape): boolean {
  const args = op.args;

  if (args === null || (args.length !== 2 && args.length !== 3)) {
    return false;
  }

  const cols = args[0];
  const operator = args.length === 3 ? args[1] : '=';
  const value = args[args.length - 1];

  if (typeof operator !== 'string' || !WHERE_OPERATORS.has(operator.toLowerCase())) {
    return false;
  }

  const colList = Array.isArray(cols) ? cols : [cols];
  const valueList = Array.isArray(value) ? value : [value];

  if (
    colList.length === 0 ||
    colList.length !== valueList.length ||
    !colList.every(isColumn) ||
    !valueList.every(isPlainValue)
  ) {
    return false;
  }

  shape.parts.push(
    `whereComposite:${colList.join(',')}:${operator}:${valueList.map((it) => typeof it).join(',')}`,
  );

  for (const it of valueList) {
    shape.whereValues.push(it);
  }

  return true;
}

// `whereInComposite()` of one column, a name or a plain reference, with a list
// of values of one type. The operation pads the list the same way when it
// builds, so the first run of the shape binds the values read here.
function readWhereInComposite(
  builder: QueryBuilder,
  op: WhereInCompositeOperation,
  shape: Shape,
): boolean {
  const args = op.args;

  if (args === null || args.length !== 2 || !Array.isArray(args[1])) {
    return false;
  }

  const column = inColumn(builder, args[0]);

  if (column === null) {
    return false;
  }

  const values = nonNullInValues(args[1]);

  // On postgres, the values are one array, `column = any(?)`, of any length,
  // see `postgresAnyValues()`. SQLite's operation always writes `in`.
  if (
    op.constructor === WhereInCompositeOperation &&
    isAnyArray(values) &&
    isPostgres(builder.knex())
  ) {
    pushWhere(shape, op.name as string, `${column}:any:${typeof values[0]}`);
    shape.whereValues.push(values);
    return true;
  }

  // An empty list is `1 = 0` and binds nothing, and a long one isn't padded.
  if (paddedLength(values.length) === -1) {
    return false;
  }

  const type = typeof values[0];

  for (const value of values) {
    if (typeof value !== type || !isPlainValue(value)) {
      return false;
    }
  }

  padInList(values);
  pushWhere(shape, op.name as string, `${column}:${type}:${values.length}`);

  for (const value of values) {
    shape.whereValues.push(value);
  }

  return true;
}

// The column of `whereInComposite()`, or `null` if it isn't one plain column.
function inColumn(builder: QueryBuilder, columns: unknown): string | null {
  let column = columns;

  if (Array.isArray(column)) {
    if (column.length !== 1) {
      return null;
    }

    column = column[0];
  }

  return columnKey(builder, column);
}

// A column in the key: a name, or a `ref()` of a column, like `Person.ref('id')`.
// `null` for anything else, like a `ref()` of a JSON field, with a cast or with
// an alias.
function columnKey(builder: QueryBuilder, column: unknown): string | null {
  if ((column as ReferenceBuilder | null)?.isObjectionReferenceBuilder === true) {
    const ref = column as ReferenceBuilder;

    if (!ref.isPlainColumnRef || ref.alias !== null) {
      return null;
    }

    const fullColumn = ref.fullColumn(builder);
    return isColumn(fullColumn) ? `ref(${fullColumn})` : null;
  }

  return isColumn(column) ? (column as string) : null;
}

// The row of a `patch()` or `update()`, after its hooks: its columns are the
// shape, and their values are bound before the where values.
function readUpdate(builder: QueryBuilder, op: UpdateOperation, shape: Shape): boolean {
  // Known without the row, which is converted again when the query is built.
  if (getQueryProps(op.model) !== undefined) {
    return false;
  }

  const row = op.model.$toDatabaseJson(builder);
  // The where clause of `$query()` is in a scope of its own, so its SQL
  // isn't shared with the same where clause of `query()`.
  const name = `${op.constructor === InstanceUpdateOperation ? 'instance-' : ''}${op.name}`;

  return readRow(name, row, Object.keys(row), shape);
}

// The row of an `insert()` of one model, after its hooks. knex sorts the columns
// of an insert, so rows with the same columns in another order share a shape.
// Inserts of more rows aren't cached: each number of rows is SQL of its own.
function readInsert(builder: QueryBuilder, op: InsertOperation, shape: Shape): boolean {
  if (op.models.length !== 1 || getQueryProps(op.models[0]) !== undefined) {
    return false;
  }

  const row = op.models[0].$toDatabaseJson(builder);
  // The `returning` clause for the id, which depends on the model on SQLite, and
  // on the table on MariaDB. One of the user is an operation that isn't cached.
  const name = op.returnsIds(builder.knex()) ? 'insert-returning' : 'insert';

  return readRow(name, row, Object.keys(row).sort(), shape);
}

// Adds the `columns` of a written row to the shape, and its values, which knex
// binds in their order.
function readRow(
  name: string,
  row: Record<string, unknown>,
  columns: string[],
  shape: Shape,
): boolean {
  if (columns.length === 0) {
    return false;
  }

  let part = `${name}:`;

  for (const column of columns) {
    const value = row[column];

    // A field expression like `json:attr`, `raw()` or an object changes the SQL,
    // so a column has no `:` here. knex binds a `null` like the other values,
    // unlike in a where clause.
    if (!/^[\w$.*]+$/.test(column) || (value !== null && !isPlainValue(value))) {
      return false;
    }

    part += `${column}:${value === null ? 'null' : typeof value},`;
    shape.rowValues.push(value);
  }

  shape.parts.push(part);
  shape.hasWrite = true;
  return true;
}

function readSelect(builder: QueryBuilder, op: SelectOperation, shape: Shape): boolean {
  const isAggregate = op.aggregateSelections !== null;

  if ((op.name !== 'select' && !isAggregate) || op.args === null) {
    return false;
  }

  const columns: unknown[] = flatten(op.args);

  // The second argument of an aggregate is its options, like `{ as: 'total' }`.
  if (columns.length === 0 || (isAggregate && columns.length > 1)) {
    return false;
  }

  const selections = columns.map((column) => selectedColumn(builder, column));

  if (selections.includes(null)) {
    return false;
  }

  shape.parts.push(`${op.name}:${selections.join(',')}`);
  return true;
}

// A selected column with its alias, or `null` if it isn't a plain column.
function selectedColumn(builder: QueryBuilder, column: unknown): string | null {
  if ((column as ReferenceBuilder | null)?.isObjectionReferenceBuilder === true) {
    const ref = column as ReferenceBuilder;
    const fullColumn = ref.isPlainColumnRef ? ref.fullColumn(builder) : null;

    return isColumn(fullColumn) && (ref.alias === null || isColumn(ref.alias))
      ? `ref(${fullColumn as string}) as ${ref.alias ?? ''}`
      : null;
  }

  return isSource(column) ? (column as string) : null;
}

// A column or a table, with or without an alias.
function isSource(value: unknown): boolean {
  return typeof value === 'string' && /^[\w$.*:]+( as [\w$:]+)?$/.test(value);
}

// A column name, like `id`, `persons.id`, `persons.*` or `pets:owner.id`, the
// column of a relation that `withGraphJoined()` joins. Not an alias or raw SQL.
//
// Names are in the key as they are, so what follows one there must not look like
// a part of it: `ref('x')` is `ref(x)` in the key, as `ref:x` is also the key of
// a column with that name.
function isColumn(value: unknown): boolean {
  return typeof value === 'string' && /^[\w$.*:]+$/.test(value);
}

// Whether `compiled`, what knex's `toSQL()` returned, comes from the cache.
function isFromSqlCache(compiled: { __knexQueryUid?: unknown }): boolean {
  return String(compiled.__knexQueryUid).startsWith(CACHED_UID);
}

export { buildCachedKnexQuery, isFromSqlCache };
