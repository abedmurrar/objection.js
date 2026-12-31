import { positionalRawArgs } from '../utils/namedBindings';
import { EmptyHavingInOperation, isEmptyList } from './operations/EmptyHavingInOperation';
import { HavingOperation } from './operations/HavingOperation';
import {
  QueryBuilderOperationSupport,
  HavingSelector,
  GroupBySelector,
} from './QueryBuilderOperationSupport';
import { isSqlite, isMsSql } from '../utils/knexUtils';
import { isObject, isPlainObject } from '../utils/objectUtils';
import { checkOptions } from '../utils/checkOptions';

import { KnexOperation } from './operations/KnexOperation';
import { FullOuterJoinOperation } from './operations/FullOuterJoinOperation';
import { WhereLikeOperation } from './operations/WhereLikeOperation';
import { UnionOperation } from './operations/UnionOperation';
import { JoinLateralOperation } from './operations/JoinLateralOperation';
import { JoinOperation } from './operations/JoinOperation';
import { createWhereInOperation } from './operations/WhereInListOperation';
import { OrderByOperation, hasNullsOrder } from './operations/OrderByOperation';
import { HintCommentOperation } from './operations/HintCommentOperation';
import { checkSignal } from './abortSignal';
import { checkSqlTags, mergeSqlTags } from './sqlTags';
import { expression } from './expressions';
import { MergeOperation } from './operations/MergeOperation';
import { OnConflictOperation } from './operations/OnConflictOperation';
import { SelectOperation } from './operations/select/SelectOperation';
import { ReturningOperation } from './operations/ReturningOperation';
import { RowLockOperation } from './operations/RowLockOperation';
import { WhereCompositeOperation } from './operations/WhereCompositeOperation';
import { WhereJsonOperation } from './operations/jsonApi/WhereJsonOperation';
import { WhereJsonOverlapsOperation } from './operations/jsonApi/WhereJsonOverlapsOperation';

import { WhereInCompositeOperation } from './operations/whereInComposite/WhereInCompositeOperation';
import { WhereInCompositeSqliteOperation } from './operations/whereInComposite/WhereInCompositeSqliteOperation';
import { WhereInCompositeMsSqlOperation } from './operations/whereInComposite/WhereInCompositeMsSqlOperation';
import { WhereJsonHasOperation } from './operations/jsonApi/WhereJsonHasOperation';
import { WhereJsonPathExistsOperation } from './operations/jsonApi/WhereJsonPathExistsOperation';
import { whereJsonPathOperation } from './operations/jsonApi/WhereJsonPathNullOperation';
import { WhereJsonNotObjectOperation } from './operations/jsonApi/WhereJsonNotObjectOperation';
import { WhereJsonObjectOperation } from './operations/jsonApi/WhereJsonObjectOperation';
import type { KnexInstance } from './operations/types';
import { builderToJson } from '../utils/jsonText';

// The tables of a lock as separate arguments. knex 3.3 takes an array only in
// `forUpdate()`: the others compiled `forShare(['movies'])` to
// `for share of "movies" as "0"` on PostgreSQL.
function lockTables(args: unknown[]): unknown[] {
  return args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
}

// `ignore()` and `merge()` come once, right after `onConflict()`.
function checkConflictAction(builder: QueryBuilderBase, method: 'ignore' | 'merge'): void {
  if (!builder.has('onConflict')) {
    throw new Error(`${method}() needs onConflict() before it.`);
  }

  if (builder.has(/^(ignore|merge)$/)) {
    throw new Error(
      `onConflict() takes one ignore() or merge(), not ${method}() after another one.`,
    );
  }
}

// knex reads a limit or an offset with `parseInt()`, and leaves one that isn't
// a number out of the query with only a warning: `limit(req.query.limit)` with
// 'abc' read every row of the table. Throw instead. What knex reads stays
// valid: a number, or a string that starts with digits. `null` still means
// none, as in knex, `offset()` still takes a raw or a query, and `undefined`
// is rejected by the operation, as before.
function checkRowCount(method: 'limit' | 'offset', value: unknown): void {
  if (value === undefined || value === null) {
    return;
  }

  if (typeof value === 'object' && method === 'offset' && isRawOrQuery(value)) {
    return;
  }

  const count = typeof value === 'string' ? parseInt(value, 10) : value;

  if (typeof count !== 'number' || !(count >= 0) || count === Infinity) {
    throw new Error(
      `${method}(): the ${method} must be a non-negative integer, got ${String(value)}.`,
    );
  }
}

// By the methods of objection's and knex's raws and queries, which JSON from a
// request can't have. knex left any other object out of the query.
function isRawOrQuery(value: object): boolean {
  const { toKnexRaw, toKnexQuery, toSQL } = value as Record<string, unknown>;
  return [toKnexRaw, toKnexQuery, toSQL].some((method) => typeof method === 'function');
}

// An empty list gets `EmptyHavingInOperation`, which writes its condition in
// `HAVING` instead of knex's `WHERE`. The others stay knex's.
// knex's `having()` takes only `(column, operator, value)` and a callback. The
// other forms are those of `where()`: `(column, value)` and an object of columns
// and values.
function addHaving<T extends QueryBuilderBase>(
  builder: T,
  name: 'having' | 'orHaving' | 'andHaving',
  args: unknown[],
): T {
  const [column, value] = args;

  if (args.length === 2 && value === null) {
    return builder[`${name}Null`](column);
  } else if (args.length === 2 && value !== undefined) {
    args = [column, '=', value];
  } else if (args.length === 1 && isPlainObject(column)) {
    return builder[name]((group: QueryBuilderBase) => {
      for (const key of Object.keys(column)) {
        group.having(key, column[key]);
      }
    });
  }

  return builder.addOperation(new HavingOperation(name), args);
}

function addHavingIn<T extends QueryBuilderBase>(builder: T, name: string, args: unknown[]): T {
  return builder.addOperation(
    isEmptyList(args[1]) ? new EmptyHavingInOperation(name) : new KnexOperation(name),
    args,
  );
}

class QueryBuilderBase extends QueryBuilderOperationSupport {
  // Defined on the prototype below.
  declare readonly isObjectionQueryBuilderBase: true;

  toJSON(): this {
    return builderToJson(this);
  }

  transacting(trx: KnexInstance | null | undefined): this {
    this.$$fields.context.setKnex(this, trx || null);
    return this;
  }

  select(...args: unknown[]): this {
    return this.addOperation(new SelectOperation('select'), args);
  }

  // The locks take the tables to lock, like `forUpdate('movies', 'studios')`,
  // or `forUpdate(['movies', 'studios'])`.
  forUpdate(...args: unknown[]): this {
    return this.addOperation(new RowLockOperation('forUpdate'), lockTables(args));
  }

  forShare(...args: unknown[]): this {
    return this.addOperation(new RowLockOperation('forShare'), lockTables(args));
  }

  forNoKeyUpdate(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('forNoKeyUpdate'), lockTables(args));
  }

  forKeyShare(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('forKeyShare'), lockTables(args));
  }

  skipLocked(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('skipLocked'), args);
  }

  noWait(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('noWait'), args);
  }

  as(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('as'), args);
  }

  columns(...args: unknown[]): this {
    return this.addOperation(new SelectOperation('columns'), args);
  }

  column(...args: unknown[]): this {
    return this.addOperation(new SelectOperation('column'), args);
  }

  fromJS(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('fromJS'), args);
  }

  fromRaw(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('fromRaw'), positionalRawArgs(args));
  }

  into(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('into'), args);
  }

  distinct(...args: unknown[]): this {
    return this.addOperation(new SelectOperation('distinct'), args);
  }

  distinctOn(...args: unknown[]): this {
    return this.addOperation(new SelectOperation('distinctOn'), args);
  }

  join(...args: unknown[]): this {
    return this.addOperation(new JoinOperation('join'), args);
  }

  joinRaw(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('joinRaw'), positionalRawArgs(args));
  }

  innerJoin(...args: unknown[]): this {
    return this.addOperation(new JoinOperation('innerJoin'), args);
  }

  leftJoin(...args: unknown[]): this {
    return this.addOperation(new JoinOperation('leftJoin'), args);
  }

  // MySQL 8.0.14+ and PostgreSQL, see operations/JoinLateralOperation.ts.
  joinLateral(subquery: unknown, on?: unknown): this {
    return this.addOperation(
      new JoinLateralOperation('joinLateral'),
      on === undefined ? [subquery] : [subquery, on],
    );
  }

  leftJoinLateral(subquery: unknown, on?: unknown): this {
    return this.addOperation(
      new JoinLateralOperation('leftJoinLateral'),
      on === undefined ? [subquery] : [subquery, on],
    );
  }

  leftOuterJoin(...args: unknown[]): this {
    return this.addOperation(new JoinOperation('leftOuterJoin'), args);
  }

  rightJoin(...args: unknown[]): this {
    return this.addOperation(new JoinOperation('rightJoin'), args);
  }

  rightOuterJoin(...args: unknown[]): this {
    return this.addOperation(new JoinOperation('rightOuterJoin'), args);
  }

  outerJoin(...args: unknown[]): this {
    return this.addOperation(new JoinOperation('outerJoin'), args);
  }

  fullOuterJoin(...args: unknown[]): this {
    return this.addOperation(new FullOuterJoinOperation('fullOuterJoin'), args);
  }

  crossJoin(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('crossJoin'), args);
  }

  where(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('where'), args);
  }

  andWhere(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('andWhere'), args);
  }

  orWhere(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orWhere'), args);
  }

  whereNot(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('whereNot'), args);
  }

  andWhereNot(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('andWhereNot'), args);
  }

  orWhereNot(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orWhereNot'), args);
  }

  // Makes the query match no rows.
  none(): this {
    return this.where(expression('(1 = 0)', []));
  }

  whereRaw(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('whereRaw'), positionalRawArgs(args));
  }

  andWhereRaw(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('andWhereRaw'), positionalRawArgs(args));
  }

  orWhereRaw(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orWhereRaw'), positionalRawArgs(args));
  }

  whereWrapped(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('whereWrapped'), args);
  }

  havingWrapped(...args: unknown[]): this {
    return this.addOperation(new HavingOperation('havingWrapped'), args);
  }

  whereExists(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('whereExists'), args);
  }

  orWhereExists(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orWhereExists'), args);
  }

  whereNotExists(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('whereNotExists'), args);
  }

  orWhereNotExists(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orWhereNotExists'), args);
  }

  whereIn(...args: unknown[]): this {
    return this.addOperation(createWhereInOperation(this, 'whereIn'), args);
  }

  orWhereIn(...args: unknown[]): this {
    return this.addOperation(createWhereInOperation(this, 'orWhereIn'), args);
  }

  whereNotIn(...args: unknown[]): this {
    return this.addOperation(createWhereInOperation(this, 'whereNotIn'), args);
  }

  orWhereNotIn(...args: unknown[]): this {
    return this.addOperation(createWhereInOperation(this, 'orWhereNotIn'), args);
  }

  whereNull(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('whereNull'), args);
  }

  orWhereNull(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orWhereNull'), args);
  }

  whereNotNull(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('whereNotNull'), args);
  }

  orWhereNotNull(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orWhereNotNull'), args);
  }

  whereBetween(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('whereBetween'), args);
  }

  andWhereBetween(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('andWhereBetween'), args);
  }

  whereNotBetween(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('whereNotBetween'), args);
  }

  andWhereNotBetween(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('andWhereNotBetween'), args);
  }

  orWhereBetween(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orWhereBetween'), args);
  }

  orWhereNotBetween(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orWhereNotBetween'), args);
  }

  whereLike(...args: unknown[]): this {
    return this.addOperation(new WhereLikeOperation('whereLike'), args);
  }

  andWhereLike(...args: unknown[]): this {
    return this.addOperation(new WhereLikeOperation('andWhereLike'), args);
  }

  orWhereLike(...args: unknown[]): this {
    return this.addOperation(new WhereLikeOperation('orWhereLike'), args);
  }

  whereILike(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('whereILike'), args);
  }

  andWhereILike(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('andWhereILike'), args);
  }

  orWhereILike(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orWhereILike'), args);
  }

  groupBy(...args: unknown[]): this {
    // knex takes what comes after a raw for the bindings of the raw, and drops it.
    if (args.length > 1 && isObject(args[0]) && !Array.isArray(args[0])) {
      args = [args];
    }

    return this.addOperation(new KnexOperation('groupBy'), args);
  }

  groupByRaw(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('groupByRaw'), positionalRawArgs(args));
  }

  // Only an order with `nulls` needs `OrderByOperation`. The others stay knex's,
  // which the SQL cache reads.
  orderBy(...args: unknown[]): this {
    return this.addOperation(
      hasNullsOrder(args) ? new OrderByOperation('orderBy') : new KnexOperation('orderBy'),
      args,
    );
  }

  orderByRaw(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orderByRaw'), positionalRawArgs(args));
  }

  union(...args: unknown[]): this {
    return this.addOperation(new UnionOperation('union'), args);
  }

  unionAll(...args: unknown[]): this {
    return this.addOperation(new UnionOperation('unionAll'), args);
  }

  intersect(...args: unknown[]): this {
    return this.addOperation(new UnionOperation('intersect'), args);
  }

  except(...args: unknown[]): this {
    return this.addOperation(new UnionOperation('except'), args);
  }

  having(...args: unknown[]): this {
    return addHaving(this, 'having', args);
  }

  // Like clearSelect() and clearWhere(), these remove the operations, so that
  // has() and copyFrom() see the query as it is.
  clearHaving(): this {
    return this.clear(HavingSelector);
  }

  clearGroup(): this {
    return this.clear(GroupBySelector);
  }

  orHaving(...args: unknown[]): this {
    return addHaving(this, 'orHaving', args);
  }

  havingIn(...args: unknown[]): this {
    return addHavingIn(this, 'havingIn', args);
  }

  orHavingIn(...args: unknown[]): this {
    return addHavingIn(this, 'orHavingIn', args);
  }

  havingNotIn(...args: unknown[]): this {
    return addHavingIn(this, 'havingNotIn', args);
  }

  orHavingNotIn(...args: unknown[]): this {
    return addHavingIn(this, 'orHavingNotIn', args);
  }

  havingNull(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('havingNull'), args);
  }

  orHavingNull(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orHavingNull'), args);
  }

  havingNotNull(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('havingNotNull'), args);
  }

  orHavingNotNull(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orHavingNotNull'), args);
  }

  havingExists(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('havingExists'), args);
  }

  orHavingExists(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orHavingExists'), args);
  }

  havingNotExists(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('havingNotExists'), args);
  }

  orHavingNotExists(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orHavingNotExists'), args);
  }

  havingBetween(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('havingBetween'), args);
  }

  orHavingBetween(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orHavingBetween'), args);
  }

  havingNotBetween(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('havingNotBetween'), args);
  }

  orHavingNotBetween(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orHavingNotBetween'), args);
  }

  andHaving(...args: unknown[]): this {
    return addHaving(this, 'andHaving', args);
  }

  andHavingIn(...args: unknown[]): this {
    return addHavingIn(this, 'andHavingIn', args);
  }

  andHavingNotIn(...args: unknown[]): this {
    return addHavingIn(this, 'andHavingNotIn', args);
  }

  andHavingNull(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('andHavingNull'), args);
  }

  andHavingNotNull(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('andHavingNotNull'), args);
  }

  andHavingExists(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('andHavingExists'), args);
  }

  andHavingNotExists(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('andHavingNotExists'), args);
  }

  andHavingBetween(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('andHavingBetween'), args);
  }

  andHavingNotBetween(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('andHavingNotBetween'), args);
  }

  comment(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('comment'), args);
  }

  hintComment(...args: unknown[]): this {
    return this.addOperation(new HintCommentOperation('hintComment'), args);
  }

  using(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('using'), args);
  }

  havingRaw(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('havingRaw'), positionalRawArgs(args));
  }

  orHavingRaw(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orHavingRaw'), positionalRawArgs(args));
  }

  offset(...args: unknown[]): this {
    checkRowCount('offset', args[0]);
    return this.addOperation(new KnexOperation('offset'), args);
  }

  limit(...args: unknown[]): this {
    checkRowCount('limit', args[0]);
    return this.addOperation(new KnexOperation('limit'), args);
  }

  count(...args: unknown[]): this {
    return this.addOperation(new SelectOperation('count'), args);
  }

  countDistinct(...args: unknown[]): this {
    return this.addOperation(new SelectOperation('countDistinct'), args);
  }

  min(...args: unknown[]): this {
    return this.addOperation(new SelectOperation('min'), args);
  }

  max(...args: unknown[]): this {
    return this.addOperation(new SelectOperation('max'), args);
  }

  sum(...args: unknown[]): this {
    return this.addOperation(new SelectOperation('sum'), args);
  }

  sumDistinct(...args: unknown[]): this {
    return this.addOperation(new SelectOperation('sumDistinct'), args);
  }

  avg(...args: unknown[]): this {
    return this.addOperation(new SelectOperation('avg'), args);
  }

  avgDistinct(...args: unknown[]): this {
    return this.addOperation(new SelectOperation('avgDistinct'), args);
  }

  debug(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('debug'), args);
  }

  returning(...args: unknown[]): this {
    return this.addOperation(new ReturningOperation('returning'), args);
  }

  truncate(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('truncate'), args);
  }

  connection(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('connection'), args);
  }

  options(...args: unknown[]): this {
    this.internalContext().knexSettings = true;
    return this.addOperation(new KnexOperation('options'), args);
  }

  off(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('off'), args);
  }

  // Stops the query, and the queries it starts, when the signal is aborted:
  // see `runWithSignal()`.
  signal(signal: AbortSignal): this {
    this.internalContext().signal = checkSignal(signal);
    return this;
  }

  // Adds the tags to the SQL of the query and of the queries it starts: see
  // `tagKnexQuery()`.
  sqlTags(tags: Record<string, unknown>): this {
    const ctx = this.internalContext();
    ctx.sqlTags = mergeSqlTags(ctx.sqlTags, checkSqlTags(tags, 'sqlTags()'));
    return this;
  }

  // Runs the query, and the queries it starts, on the primary instead of a read
  // replica: see `replicas.ts`.
  usePrimary(): this {
    this.internalContext().primary = true;
    return this;
  }

  timeout(...args: unknown[]): this {
    checkOptions('timeout()', args[1], ['cancel']);
    this.internalContext().knexSettings = true;
    return this.addOperation(new KnexOperation('timeout'), args);
  }

  with(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('with'), args);
  }

  withWrapped(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('withWrapped'), args);
  }

  withRecursive(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('withRecursive'), args);
  }

  withMaterialized(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('withMaterialized'), args);
  }

  withNotMaterialized(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('withNotMaterialized'), args);
  }

  whereComposite(...args: unknown[]): this {
    return this.addOperation(new WhereCompositeOperation('whereComposite'), args);
  }

  whereInComposite(...args: unknown[]): this {
    let operation = null;

    if (isSqlite(this.knex())) {
      operation = new WhereInCompositeSqliteOperation('whereInComposite');
    } else if (isMsSql(this.knex())) {
      operation = new WhereInCompositeMsSqlOperation('whereInComposite');
    } else {
      operation = new WhereInCompositeOperation('whereInComposite');
    }

    return this.addOperation(operation, args);
  }

  whereNotInComposite(...args: unknown[]): this {
    let operation = null;

    if (isSqlite(this.knex())) {
      operation = new WhereInCompositeSqliteOperation('whereNotInComposite', { prefix: 'not' });
    } else if (isMsSql(this.knex())) {
      operation = new WhereInCompositeMsSqlOperation('whereNotInComposite', { prefix: 'not' });
    } else {
      operation = new WhereInCompositeOperation('whereNotInComposite', { prefix: 'not' });
    }

    return this.addOperation(operation, args);
  }

  jsonExtract(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('jsonExtract'), args);
  }

  jsonSet(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('jsonSet'), args);
  }

  jsonInsert(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('jsonInsert'), args);
  }

  jsonRemove(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('jsonRemove'), args);
  }

  whereJsonObject(...args: unknown[]): this {
    return this.addOperation(new WhereJsonObjectOperation('whereJsonObject'), args);
  }

  orWhereJsonObject(...args: unknown[]): this {
    return this.addOperation(new WhereJsonObjectOperation('orWhereJsonObject'), args);
  }

  andWhereJsonObject(...args: unknown[]): this {
    return this.addOperation(new WhereJsonObjectOperation('andWhereJsonObject'), args);
  }

  whereNotJsonObject(...args: unknown[]): this {
    return this.addOperation(new WhereJsonObjectOperation('whereNotJsonObject'), args);
  }

  orWhereNotJsonObject(...args: unknown[]): this {
    return this.addOperation(new WhereJsonObjectOperation('orWhereNotJsonObject'), args);
  }

  andWhereNotJsonObject(...args: unknown[]): this {
    return this.addOperation(new WhereJsonObjectOperation('andWhereNotJsonObject'), args);
  }

  whereJsonPath(...args: unknown[]): this {
    return this.addOperation(whereJsonPathOperation('whereJsonPath', args), args);
  }

  orWhereJsonPath(...args: unknown[]): this {
    return this.addOperation(whereJsonPathOperation('orWhereJsonPath', args), args);
  }

  andWhereJsonPath(...args: unknown[]): this {
    return this.addOperation(whereJsonPathOperation('andWhereJsonPath', args), args);
  }

  // whereJson(Not)SupersetOf / whereJson(Not)SubsetOf are now supported by knex >= 1.0, but for now
  // objection handles them differently and only for postgres.
  // Changing them to utilize knex methods directly may require a major version bump and upgrade guide.
  whereJsonSupersetOf(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonOperation('whereJsonSupersetOf', { operator: '@>', bool: 'and' }),
      args,
    );
  }

  andWhereJsonSupersetOf(...args: unknown[]): this {
    return this.whereJsonSupersetOf(...args);
  }

  orWhereJsonSupersetOf(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonOperation('orWhereJsonSupersetOf', { operator: '@>', bool: 'or' }),
      args,
    );
  }

  whereJsonNotSupersetOf(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonOperation('whereJsonNotSupersetOf', {
        operator: '@>',
        bool: 'and',
        prefix: 'not',
      }),
      args,
    );
  }

  andWhereJsonNotSupersetOf(...args: unknown[]): this {
    return this.whereJsonNotSupersetOf(...args);
  }

  orWhereJsonNotSupersetOf(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonOperation('orWhereJsonNotSupersetOf', {
        operator: '@>',
        bool: 'or',
        prefix: 'not',
      }),
      args,
    );
  }

  whereJsonSubsetOf(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonOperation('whereJsonSubsetOf', { operator: '<@', bool: 'and' }),
      args,
    );
  }

  andWhereJsonSubsetOf(...args: unknown[]): this {
    return this.whereJsonSubsetOf(...args);
  }

  orWhereJsonSubsetOf(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonOperation('orWhereJsonSubsetOf', { operator: '<@', bool: 'or' }),
      args,
    );
  }

  whereJsonNotSubsetOf(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonOperation('whereJsonNotSubsetOf', {
        operator: '<@',
        bool: 'and',
        prefix: 'not',
      }),
      args,
    );
  }

  andWhereJsonNotSubsetOf(...args: unknown[]): this {
    return this.whereJsonNotSubsetOf(...args);
  }

  orWhereJsonNotSubsetOf(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonOperation('orWhereJsonNotSubsetOf', {
        operator: '<@',
        bool: 'or',
        prefix: 'not',
      }),
      args,
    );
  }

  whereJsonNotArray(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonNotObjectOperation('whereJsonNotArray', {
        bool: 'and',
        compareValue: [],
      }),
      args,
    );
  }

  orWhereJsonNotArray(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonNotObjectOperation('orWhereJsonNotArray', {
        bool: 'or',
        compareValue: [],
      }),
      args,
    );
  }

  whereJsonNotObject(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonNotObjectOperation('whereJsonNotObject', {
        bool: 'and',
        compareValue: {},
      }),
      args,
    );
  }

  orWhereJsonNotObject(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonNotObjectOperation('orWhereJsonNotObject', {
        bool: 'or',
        compareValue: {},
      }),
      args,
    );
  }

  // See operations/jsonApi/WhereJsonPathExistsOperation.ts.
  whereJsonPathExists(column: unknown, path: unknown): this {
    return this.addOperation(
      new WhereJsonPathExistsOperation('whereJsonPathExists', { bool: 'and' }),
      [column, path],
    );
  }

  orWhereJsonPathExists(column: unknown, path: unknown): this {
    return this.addOperation(
      new WhereJsonPathExistsOperation('orWhereJsonPathExists', { bool: 'or' }),
      [column, path],
    );
  }

  whereJsonHasAny(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonHasOperation('whereJsonHasAny', { bool: 'and', operator: '?|' }),
      args,
    );
  }

  orWhereJsonHasAny(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonHasOperation('orWhereJsonHasAny', { bool: 'or', operator: '?|' }),
      args,
    );
  }

  whereJsonHasAll(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonHasOperation('whereJsonHasAll', { bool: 'and', operator: '?&' }),
      args,
    );
  }

  orWhereJsonHasAll(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonHasOperation('orWhereJsonHasAll', { bool: 'or', operator: '?&' }),
      args,
    );
  }

  whereJsonOverlaps(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonOverlapsOperation('whereJsonOverlaps', { bool: 'and' }),
      args,
    );
  }

  andWhereJsonOverlaps(...args: unknown[]): this {
    return this.whereJsonOverlaps(...args);
  }

  orWhereJsonOverlaps(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonOverlapsOperation('orWhereJsonOverlaps', { bool: 'or' }),
      args,
    );
  }

  whereJsonNotOverlaps(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonOverlapsOperation('whereJsonNotOverlaps', { bool: 'and', prefix: 'not' }),
      args,
    );
  }

  andWhereJsonNotOverlaps(...args: unknown[]): this {
    return this.whereJsonNotOverlaps(...args);
  }

  orWhereJsonNotOverlaps(...args: unknown[]): this {
    return this.addOperation(
      new WhereJsonOverlapsOperation('orWhereJsonNotOverlaps', { bool: 'or', prefix: 'not' }),
      args,
    );
  }

  whereJsonIsArray(fieldExpression: unknown): this {
    return this.whereJsonSupersetOf(fieldExpression, []);
  }

  orWhereJsonIsArray(fieldExpression: unknown): this {
    return this.orWhereJsonSupersetOf(fieldExpression, []);
  }

  whereJsonIsObject(fieldExpression: unknown): this {
    return this.whereJsonSupersetOf(fieldExpression, {});
  }

  orWhereJsonIsObject(fieldExpression: unknown): this {
    return this.orWhereJsonSupersetOf(fieldExpression, {});
  }

  whereColumn(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('whereColumn'), args);
  }

  andWhereColumn(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('andWhereColumn'), args);
  }

  orWhereColumn(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orWhereColumn'), args);
  }

  whereNotColumn(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('whereNotColumn'), args);
  }

  andWhereNotColumn(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('andWhereNotColumn'), args);
  }

  orWhereNotColumn(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('orWhereNotColumn'), args);
  }

  // An insert has one conflict clause. knex 3.3 compiled a second
  // `onConflict()` into invalid SQL on postgres, kept only its columns on
  // SQLite, and wrote `insert ignore ... on duplicate key update` on MySQL, and
  // crashed on a second `ignore()` or an `ignore()` without `onConflict()`.
  onConflict(...args: unknown[]): this {
    if (this.has('onConflict')) {
      throw new Error(
        'onConflict() can only be used once in a query. List all the conflict columns in one onConflict().',
      );
    }

    return this.addOperation(new OnConflictOperation('onConflict'), args);
  }

  ignore(...args: unknown[]): this {
    checkConflictAction(this, 'ignore');
    return this.addOperation(new KnexOperation('ignore'), args);
  }

  merge(...args: unknown[]): this {
    checkConflictAction(this, 'merge');
    return this.addOperation(new MergeOperation('merge'), args);
  }
}

Object.defineProperties(QueryBuilderBase.prototype, {
  isObjectionQueryBuilderBase: {
    enumerable: false,
    writable: false,
    value: true,
  },
});

export { QueryBuilderBase };
