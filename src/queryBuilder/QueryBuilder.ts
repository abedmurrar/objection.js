import { guardPlaceholders } from './placeholderGuard';
import { escapeQuestionMarksOfNames } from './questionMarkNames';
import type { Readable } from 'node:stream';
import { effectiveWhereScope, hasWhereAncestor, withWhereScope } from './whereScopes';
import { wrapDbError } from '../utils/wrapDbError';
import { toFieldError } from '../model/constraintFields';

import { raw } from './RawBuilder';
import { ReferenceBuilder } from './ReferenceBuilder';
import { createModifier } from '../utils/createModifier';
import { GRAPH_OPTIONS, checkOptions } from '../utils/checkOptions';
import { addFilters, getFilters, inheritFilters } from './filters';
import { ValidationErrorType } from '../model/ValidationError';
import { isObject, isFunction, isPlainObject, asArray } from '../utils/objectUtils';
import { isPromise } from '../utils/promiseUtils/isPromise';
import { isMySqlServerUnknown, learnMySqlServer } from '../utils/knexUtils';
import { explainPrefix, type ExplainOptions } from './explain';
import { readsOnly, replicaFor, sendStartedQueriesToPrimary } from './replicas';
import { RelationExpression, DuplicateRelationError, loadsNothing } from './RelationExpression';
import { missingIdValue } from '../utils/assert';

import { Selection } from './operations/select/Selection';

import { QueryBuilderContext } from './QueryBuilderContext';
import { QueryBuilderBase } from './QueryBuilderBase';

import { FindOperation, callInstanceAfterFind } from './operations/FindOperation';
import { RelationFindOperation } from '../relations/RelationFindOperation';
import { hasStaticHook } from './StaticHookArguments';
import { isTracing, traceQuery, startStreamTrace, finishStreamTrace } from './tracing';
import {
  runOnConnection,
  runWithSignal,
  signalOf,
  turnInTransaction,
  waitBeforeQuery,
} from './abortSignal';
import type { OnConnection } from './abortSignal';
import { RowStream } from './rowStream';
import { tagKnexQuery } from './sqlTags';
import { queueInTransaction } from '../transactionQueue';
import { buildCachedKnexQuery } from './sqlCache';
import type { StreamTrace, QueryTraceOperation } from './tracing';
import { DeleteOperation } from './operations/DeleteOperation';
import { UpdateOperation } from './operations/UpdateOperation';
import { UpdateManyOperation } from './operations/UpdateManyOperation';
import { InsertOperation } from './operations/InsertOperation';
import { InsertSelectOperation } from './operations/InsertSelectOperation';
import { IndexHintOperation } from './operations/IndexHintOperation';
import { RelateOperation } from './operations/RelateOperation';
import { UnrelateOperation } from './operations/UnrelateOperation';

import { JoinEagerOperation } from './operations/eager/JoinEagerOperation';
import { NaiveEagerOperation } from './operations/eager/NaiveEagerOperation';
import { WhereInEagerOperation } from './operations/eager/WhereInEagerOperation';

import { InsertGraphAndFetchOperation } from './operations/InsertGraphAndFetchOperation';
import { UpsertGraphAndFetchOperation } from './operations/UpsertGraphAndFetchOperation';
import { InsertAndFetchOperation } from './operations/InsertAndFetchOperation';
import { UpdateAndFetchOperation } from './operations/UpdateAndFetchOperation';
import { JoinRelatedOperation } from './operations/JoinRelatedOperation';
import { OnBuildKnexOperation } from './operations/OnBuildKnexOperation';
import { InsertGraphOperation } from './operations/InsertGraphOperation';
import { UpsertGraphOperation } from './operations/UpsertGraphOperation';
import { RunBeforeOperation } from './operations/RunBeforeOperation';
import { RunAfterOperation } from './operations/RunAfterOperation';
import { FindByIdOperation } from './operations/FindByIdOperation';
import { FindByIdsOperation } from './operations/FindByIdsOperation';
import { OnBuildOperation } from './operations/OnBuildOperation';
import { OnErrorOperation } from './operations/OnErrorOperation';
import { SelectOperation } from './operations/select/SelectOperation';
import { countedGraph } from './transformations/countedGraph';
import { countedQuery } from './transformations/countedQuery';
import { EagerOperation } from './operations/eager/EagerOperation';
import { RangeOperation } from './operations/RangeOperation';
import { CursorPageOperation } from './operations/CursorPageOperation';
import { FirstOperation } from './operations/FirstOperation';
import { FromOperation } from './operations/FromOperation';
import { KnexOperation } from './operations/KnexOperation';

import { createModelsFromDatabaseRows } from '../model/modelDatabaseRows';
import { readDatabaseRows, readsJsonStrings } from '../model/modelJsonAttributes';
import type { KnexLike, ModelClass, Operation } from './QueryBuilderOperationSupport';
import type { FindOptions } from './operations/types';
import { HookBits, QueryBuilderOperation } from './operations/QueryBuilderOperation';
import type { HookName, PhaseHookName } from './operations/QueryBuilderOperation';
import type {
  OperationsSummary,
  QueryBuilderOperationSupport,
} from './QueryBuilderOperationSupport';
import type { InstanceUpdateOperation } from './operations/InstanceUpdateOperation';
import type { RelationOperationOptions } from '../relations/Relation';
import { filterJoinedWrite } from './operations/filterJoinedWriteByIds';
import { writeAsJoin } from './operations/writesWithSubqueries';
import type * as LimitPerParentModule from './operations/LimitPerParentOperation';

// A modifier: a function, the name of a modifier, an object of `where`
// conditions or an array of those. `any[]`: the modifier gets the arguments
// of `modify()` as they are.
type Modifier<B> = ((builder: B, ...args: any[]) => unknown) | string | object | null | undefined;

// Creates the operation that a write method (or a find query) adds.
type OperationFactory = (builder: QueryBuilder) => Operation;

// The summary of a query's operations, see `summarizeOperations()`.
interface QueryOperationsSummary extends OperationsSummary {
  hasWriteOperation: boolean;
  hasInsertOperation: boolean;
  hasFindOperation: boolean;
  eagerOperation: EagerOperation | null;
  // The last operation that sets the table, see `buildKnexQuery()`.
  lastFromOperation: Operation | null;
  hasSelectOperation: boolean;
  // Whether a join operation, like `join()` or `joinRelated()`, is there.
  hasJoinOperation: boolean;
  // Whether `limit()` or `offset()` is there.
  hasRangeOperation: boolean;
  // Whether a where operation has a where scope, see `whereScopes.ts`.
  hasScopedWhereOperation: boolean;
  // Whether a where operation could have a subquery, see `mayBeSubquery()`.
  mayHaveSubquery: boolean;
  updateOperation: Operation | null;
  // The number of where operations that aren't inside another where
  // operation. The where scopes are those of these operations.
  whereOperationCount: number;
}

// The fields that a `QueryBuilder` itself has, found from the first builder.
let baseFields: Set<string> | null = null;

// Copies the fields that a subclass of `QueryBuilder` sets, like a flag of a
// custom method, to a clone: a query runs as a clone, which the subclass's
// constructor has given the initial values. The values are copied, so a clone
// shares the objects and arrays of the original.
function copySubclassFields(from: QueryBuilder, to: QueryBuilder): void {
  if (baseFields === null) {
    baseFields = new Set(Object.keys(new QueryBuilder(from.modelClass())));
  }

  for (const key of Object.keys(from)) {
    if (!baseFields.has(key)) {
      (to as unknown as Record<string, unknown>)[key] = (
        from as unknown as Record<string, unknown>
      )[key];
    }
  }
}

// Whether the next builder created is a clone, see `clone()`.
let skipNextContext = false;

function takeSkipNextContext(): boolean {
  const skip = skipNextContext;
  skipNextContext = false;
  return skip;
}

// Set by the first `limitPerParent()`.
let limitPerParentModule: typeof LimitPerParentModule | undefined;

// A number that can be a row index or a count: finite and not negative.
function isRowNumber(value: number): boolean {
  return value >= 0 && value !== Infinity;
}

class QueryBuilder extends QueryBuilderBase {
  // Types `this.constructor` (and `builder.constructor.forClass()` in the operations).
  // biome-ignore lint/complexity/useLiteralKeys: a field can't be named `constructor` without the brackets.
  declare ['constructor']: typeof QueryBuilder;
  declare _context: QueryBuilderContext;

  declare _resultModelClass: ModelClass | null;
  declare _explicitRejectValue: unknown;
  declare _explicitResolveValue: unknown;
  // What an operation does on the connection of the query just before it runs.
  // Set while the query executes, so clones don't get it.
  declare _onConnection: OnConnection | null;
  declare _modifiers: Record<string, unknown>;

  declare _allowedGraphExpression: RelationExpression | null;
  declare _findOperationOptions: FindOptions;
  declare _relatedQueryFor: unknown;
  declare _isRelatedQuery: boolean;
  // An error in how the query was made, like `for()` on a query that isn't a
  // static `relatedQuery()`, or `deleteById(undefined)`. Thrown when the query
  // is executed or built, before any hook runs.
  declare _forError: Error | null;

  declare _findOperationFactory: OperationFactory;
  declare _insertOperationFactory: OperationFactory;
  declare _updateOperationFactory: OperationFactory;
  declare _patchOperationFactory: OperationFactory;
  declare _relateOperationFactory: OperationFactory;
  declare _unrelateOperationFactory: OperationFactory;
  declare _deleteOperationFactory: OperationFactory;
  // Whether a factory was set with the public `*OperationFactory()` methods,
  // see `markCustomFactoryOperation()`.
  declare _customOperationFactories: boolean;

  static init(self: QueryBuilder, modelClass: ModelClass): void {
    super.init(self, modelClass, takeSkipNextContext());

    self._resultModelClass = null;
    self._explicitRejectValue = null;
    self._explicitResolveValue = null;
    self._onConnection = null;
    self._modifiers = {};

    self._allowedGraphExpression = null;
    self._findOperationOptions = modelClass.defaultFindOptions;
    self._relatedQueryFor = null;
    self._isRelatedQuery = false;
    self._forError = null;

    self._findOperationFactory = findOperationFactory;
    self._customOperationFactories = false;
    self._insertOperationFactory = insertOperationFactory;
    self._updateOperationFactory = updateOperationFactory;
    self._patchOperationFactory = patchOperationFactory;
    self._relateOperationFactory = relateOperationFactory;
    self._unrelateOperationFactory = unrelateOperationFactory;
    self._deleteOperationFactory = deleteOperationFactory;
  }

  static get QueryBuilderContext(): typeof QueryBuilderContext {
    return QueryBuilderContext;
  }

  static parseRelationExpression(expr: unknown): unknown {
    return RelationExpression.create(expr).toPojo();
  }

  tableName(): string;
  tableName(newTableName: string): this;
  tableName(newTableName?: string): string | this {
    return this.tableNameFor(this.modelClass().getTableName(), newTableName);
  }

  tableRef(): string {
    return this.tableRefFor(this.modelClass().getTableName());
  }

  alias(): string | null;
  alias(alias: string): this;
  alias(alias?: string): string | null | this {
    return this.aliasFor(this.modelClass().getTableName(), alias);
  }

  fullIdColumnFor(modelClass: ModelClass): string | string[] {
    const tableName = this.tableRefFor(modelClass);
    const idColumn = modelClass.getIdColumn();

    if (Array.isArray(idColumn)) {
      return idColumn.map((col: string) => `${tableName}.${col}`);
    } else {
      return `${tableName}.${idColumn}`;
    }
  }

  fullIdColumn(): string | string[] {
    return this.fullIdColumnFor(this.modelClass());
  }

  modifiers(): Record<string, unknown>;
  modifiers(modifiers: Record<string, unknown>): this;
  modifiers(modifiers?: Record<string, unknown>): Record<string, unknown> | this {
    if (arguments.length === 0) {
      return { ...this._modifiers };
    } else {
      this._modifiers = { ...this._modifiers, ...modifiers };
      return this;
    }
  }

  filters(): Record<string, unknown>;
  filters(filterArgs: Record<string, unknown>): this;
  filters(filterArgs?: Record<string, unknown>): Record<string, unknown> | this {
    if (arguments.length === 0) {
      return getFilters(this);
    } else {
      addFilters(this, filterArgs);
      return this;
    }
  }

  modify(modifier: Modifier<this>, ...args: unknown[]): this {
    if (!modifier) {
      return this;
    }

    modifier = createModifier({
      modifier,
      modelClass: this.modelClass(),
      modifiers: this._modifiers,
    });

    (modifier as (builder: this, ...args: unknown[]) => void)(this, ...args);
    return this;
  }

  reject(error: unknown): this {
    this._explicitRejectValue = error;
    return this;
  }

  resolve(value: unknown): this {
    this._explicitResolveValue = value;
    return this;
  }

  isExplicitlyResolvedOrRejected(): boolean {
    // `resolve(0)` and `resolve(false)` resolve the query too.
    return this._explicitRejectValue !== null || this._explicitResolveValue !== null;
  }

  isExecutable(): boolean {
    return !this.isExplicitlyResolvedOrRejected() && !findQueryExecutorOperation(this);
  }

  findOperationFactory(factory: OperationFactory): this {
    this._customOperationFactories = true;
    this._findOperationFactory = factory;
    return this;
  }

  insertOperationFactory(factory: OperationFactory): this {
    this._customOperationFactories = true;
    this._insertOperationFactory = factory;
    return this;
  }

  updateOperationFactory(factory: OperationFactory): this {
    this._customOperationFactories = true;
    this._updateOperationFactory = factory;
    return this;
  }

  patchOperationFactory(factory: OperationFactory): this {
    this._customOperationFactories = true;
    this._patchOperationFactory = factory;
    return this;
  }

  deleteOperationFactory(factory: OperationFactory): this {
    this._customOperationFactories = true;
    this._deleteOperationFactory = factory;
    return this;
  }

  relateOperationFactory(factory: OperationFactory): this {
    this._customOperationFactories = true;
    this._relateOperationFactory = factory;
    return this;
  }

  unrelateOperationFactory(factory: OperationFactory): this {
    this._customOperationFactories = true;
    this._unrelateOperationFactory = factory;
    return this;
  }

  withGraphFetched(exp: unknown, options: object = {}): this {
    checkOptions('withGraphFetched()', options, GRAPH_OPTIONS);
    return this._withGraph(exp, options, getWhereInEagerAlgorithm(this));
  }

  withGraphJoined(exp: unknown, options: object = {}): this {
    checkOptions('withGraphJoined()', options, GRAPH_OPTIONS);
    return this._withGraph(exp, options, getJoinEagerAlgorithm(this));
  }

  _withGraph(exp: unknown, options: object, algorithm: unknown): this {
    const eagerOp = ensureEagerOperation(this, algorithm);
    const parsedExp = parseRelationExpression(this.modelClass(), exp);

    // The `joinOperation` option only applies to the relations of this call,
    // see `RelationJoiner`. The other options are shared by all the calls.
    const { joinOperation, ...graphOptions } = options as { joinOperation?: string };

    eagerOp.expression = eagerOp.expression.merge(parsedExp);
    eagerOp.graphOptions = { ...eagerOp.graphOptions, ...graphOptions };

    if (joinOperation) {
      eagerOp.joinOperations.push({ expression: parsedExp, joinOperation });
    }

    checkEager(this);
    return this;
  }

  allowGraph(exp: unknown): this {
    const currentExpr = this._allowedGraphExpression || RelationExpression.create();

    this._allowedGraphExpression = currentExpr.merge(
      parseRelationExpression(this.modelClass(), exp),
    );

    checkEager(this);
    return this;
  }

  allowedGraphExpression(): RelationExpression | null {
    return this._allowedGraphExpression;
  }

  graphExpressionObject(): unknown {
    const eagerOp = this.findOperation(EagerOperation);

    if (eagerOp && !loadsNothing(eagerOp.expression)) {
      return eagerOp.expression.toPojo();
    } else {
      return null;
    }
  }

  modifyGraph(path: unknown, modifier: unknown): this {
    const eagerOp = ensureEagerOperation(this);
    eagerOp.modifiersAtPath.push({ path, modifier });
    return this;
  }

  findOptions(): FindOptions;
  findOptions(opt: FindOptions): this;
  findOptions(opt?: FindOptions): FindOptions | this {
    if (arguments.length !== 0) {
      this._findOperationOptions = Object.assign({}, this._findOperationOptions, opt);
      return this;
    } else {
      return this._findOperationOptions;
    }
  }

  resultModelClass(): ModelClass {
    return this._resultModelClass || this.modelClass();
  }

  isFind(): boolean {
    if (
      this.isInsert === QueryBuilder.prototype.isInsert &&
      this.isUpdate === QueryBuilder.prototype.isUpdate &&
      this.isDelete === QueryBuilder.prototype.isDelete &&
      this.isRelate === QueryBuilder.prototype.isRelate &&
      this.isUnrelate === QueryBuilder.prototype.isUnrelate
    ) {
      // The same as below without a walk of the operations.
      return !this.operationsSummary().hasWriteOperation;
    }

    return !(
      this.isInsert() ||
      this.isUpdate() ||
      this.isDelete() ||
      this.isRelate() ||
      this.isUnrelate()
    );
  }

  isInsert(): boolean {
    return this.operationsSummary().hasInsertOperation;
  }

  isUpdate(): boolean {
    return this.has(UpdateOperation);
  }

  isDelete(): boolean {
    return this.has(DeleteOperation);
  }

  isRelate(): boolean {
    return this.has(RelateOperation);
  }

  isUnrelate(): boolean {
    return this.has(UnrelateOperation);
  }

  hasWheres(): boolean {
    const queryWithoutGraph = this.clone().clearWithGraph();
    return prebuildQuery(queryWithoutGraph).has(QueryBuilderBase.WhereSelector);
  }

  hasSelects(): boolean {
    return this.operationsSummary().hasSelectOperation;
  }

  // Where clauses are only grouped when some have a where scope, and it takes
  // two where operations to have two scopes.
  needsWhereGrouping(): boolean {
    const summary = this.operationsSummary();
    return summary.hasScopedWhereOperation && summary.whereOperationCount > 1;
  }

  hasWithGraph(): boolean {
    const eagerOp = this.operationsSummary().eagerOperation;
    return eagerOp !== null && !loadsNothing(eagerOp.expression);
  }

  operationsSummary(): QueryOperationsSummary {
    return super.operationsSummary() as QueryOperationsSummary;
  }

  createOperationsSummary(): QueryOperationsSummary {
    return {
      version: this._operationsVersion,
      hooks: 0,
      hasWriteOperation: false,
      hasInsertOperation: false,
      hasFindOperation: false,
      eagerOperation: null,
      lastFromOperation: null,
      hasSelectOperation: false,
      hasJoinOperation: false,
      hasRangeOperation: false,
      hasScopedWhereOperation: false,
      mayHaveSubquery: false,
      updateOperation: null,
      whereOperationCount: 0,
    };
  }

  // One walk answers what a query asks about its operations while it is
  // built and executed.
  summarizeOperation(summary: QueryOperationsSummary, op: Operation, isAdded: boolean): boolean {
    const kind = operationKind(op);
    summary.hooks |= op.hookMask();

    if ((kind & KIND_WRITE) !== 0) {
      summary.hasWriteOperation = true;
    }

    if ((kind & KIND_INSERT) !== 0) {
      summary.hasInsertOperation = true;
    }

    if ((kind & KIND_FIND) !== 0) {
      summary.hasFindOperation = true;
    }

    // The first eager operation and the last from operation count, so with
    // more than one, it matters where an added one is.
    if ((kind & KIND_EAGER) !== 0) {
      if (summary.eagerOperation === null) {
        summary.eagerOperation = op as EagerOperation;
      } else if (isAdded) {
        return false;
      }
    }

    if ((kind & KIND_FROM) !== 0) {
      if (isAdded && summary.lastFromOperation !== null) {
        return false;
      }

      summary.lastFromOperation = op;
    }

    // `distinct()` without columns selects no columns.
    if ((kind & KIND_SELECT) !== 0 && !(op as SelectOperation).isDistinctRows) {
      summary.hasSelectOperation = true;
    }

    if ((kind & KIND_JOIN) !== 0) {
      summary.hasJoinOperation = true;
    }

    if ((kind & KIND_RANGE) !== 0) {
      summary.hasRangeOperation = true;
    }

    if ((kind & KIND_WHERE) !== 0) {
      if (!hasWhereAncestor(op)) {
        summary.whereOperationCount += 1;
      }

      if (effectiveWhereScope(op) !== null) {
        summary.hasScopedWhereOperation = true;
      }

      if (!summary.mayHaveSubquery && mayBeSubquery(argsOf(op), MAX_LIST_LENGTH)) {
        summary.mayHaveSubquery = true;
      }
    }

    if ((kind & KIND_UPDATE) !== 0) {
      summary.updateOperation = op;
    }

    return true;
  }

  isSelectAll(): boolean {
    if (this._operations.length === 0) {
      return true;
    }

    const tableRef = this.tableRef();
    const tableName = this.tableName();

    return this.everyOperation((op) => {
      // TypeScript narrows `op` to `never` when its constructor is compared with
      // a subclass, hence `as unknown` and the casts in the branches.
      if ((op.constructor as unknown) === SelectOperation) {
        if ((op as SelectOperation).isDistinctRows) {
          // `distinct()` without columns selects no columns.
          return true;
        }

        // SelectOperations with zero selections are the ones that only have
        // raw items or other non-trivial selections.
        return (
          (op as SelectOperation).selections.length > 0 &&
          (op as SelectOperation).selections.every((select) => {
            return (!select.table || select.table === tableRef) && select.column === '*';
          })
        );
      } else if ((op.constructor as unknown) === FromOperation) {
        return (op as FromOperation).table === tableName;
      } else if (op.name === 'as' || op.is(FindOperation) || op.is(OnErrorOperation)) {
        return true;
      } else {
        return false;
      }
    });
  }

  toString(): string {
    return '[object QueryBuilder]';
  }

  clone(): this {
    // `baseCloneInto()` replaces the context that a new builder would get.
    // Only for this class: a subclass's constructor may use its context.
    skipNextContext = this.constructor === QueryBuilder;
    const builder = this.emptyInstance();

    // Call the super class's clone implementation.
    this.baseCloneInto(builder);

    builder._resultModelClass = this._resultModelClass;

    builder._explicitRejectValue = this._explicitRejectValue;
    builder._explicitResolveValue = this._explicitResolveValue;
    // Shared: `modifiers()` replaces the object instead of changing it.
    builder._modifiers = this._modifiers;

    builder._allowedGraphExpression = this._allowedGraphExpression;
    builder._findOperationOptions = this._findOperationOptions;

    if (this.constructor !== QueryBuilder) {
      copySubclassFields(this, builder);
    }

    return builder;
  }

  // For a subquery that finds the rows of the write `query`: gives it the fields of
  // a custom query builder. Without them, the subquery of a soft delete plugin's
  // `restore()` left out the deleted rows, as every find does, and restored none.
  copySettingsOf(query: QueryBuilder): this {
    if (this.constructor !== QueryBuilder && this.constructor === query.constructor) {
      copySubclassFields(query, this);
    }

    return this;
  }

  emptyInstance(): this {
    const builder = new this.constructor(this.modelClass()) as this;

    builder._findOperationFactory = this._findOperationFactory;
    builder._insertOperationFactory = this._insertOperationFactory;
    builder._updateOperationFactory = this._updateOperationFactory;
    builder._patchOperationFactory = this._patchOperationFactory;
    builder._relateOperationFactory = this._relateOperationFactory;
    builder._unrelateOperationFactory = this._unrelateOperationFactory;
    builder._deleteOperationFactory = this._deleteOperationFactory;
    builder._customOperationFactories = this._customOperationFactories;
    builder._relatedQueryFor = this._relatedQueryFor;
    builder._isRelatedQuery = this._isRelatedQuery;
    builder._forError = this._forError;

    return builder;
  }

  clearWithGraph(): this {
    this.clear(EagerOperation);
    return this;
  }

  clearWithGraphFetched(): this {
    this.clear(WhereInEagerOperation);
    return this;
  }

  clearAllowGraph(): this {
    this._allowedGraphExpression = null;
    return this;
  }

  clearModifiers(): this {
    this._modifiers = {};
    return this;
  }

  clearReject(): this {
    this._explicitRejectValue = null;
    return this;
  }

  clearResolve(): this {
    this._explicitResolveValue = null;
    return this;
  }

  castTo(modelClass: ModelClass | null | undefined): this {
    this._resultModelClass = modelClass || null;
    return this;
  }

  then(...args: Parameters<Promise<any>['then']>): Promise<unknown> {
    const promise = this.execute();
    return promise.then(...args);
  }

  catch(...args: Parameters<Promise<any>['catch']>): Promise<unknown> {
    const promise = this.execute();
    return promise.catch(...args);
  }

  finally(...args: Parameters<Promise<any>['finally']>): Promise<unknown> {
    const promise = this.execute();
    return promise.finally(...args);
  }

  async resultSize(): Promise<number> {
    const builder = this.clone().clear(/orderBy|offset|limit/);
    const knex = replicaFor(builder) || this.knex();
    const joinEagerOp = builder.findOperation(JoinEagerOperation) as JoinEagerOperation | null;

    if (joinEagerOp !== null) {
      // The count joins the relations too, so it needs `allowGraph()` as well.
      if (builder._explicitRejectValue !== null) {
        throw builder._explicitRejectValue;
      }

      // `withGraphJoined()` needs the columns of the tables for its selects.
      await joinEagerOp.onBefore3(builder);
    }

    // knex's types don't accept this `from()` callback or `debug()` without an argument.
    const buildCount = (build: (knexBuilder: KnexLike) => KnexLike): KnexLike =>
      (knex as KnexLike).count('* as count').from((knexBuilder: KnexLike) => {
        // The orders that the query adds when it's built, like those of a
        // relation's `modify`, are removed too.
        knexBuilder = build(knexBuilder).clearOrder();

        if (joinEagerOp !== null) {
          // The joins of `withGraphJoined()` give a row per joined child.
          // Count the distinct root models instead (#2329).
          const tableRef = builder.tableRef();
          const idColumns = builder.modelClass().getIdColumnArray();
          knexBuilder.clearSelect().distinct(idColumns.map((col) => `${tableRef}.${col}`));
        }

        knexBuilder.as('temp');
      });

    const toSql = (it: QueryBuilder): string => (buildKnexQuery(it) as any).toSQL().sql;
    const counted = (it: QueryBuilder): QueryBuilder =>
      joinEagerOp === null ? countedQuery(it) : countedGraph(it, toSql);

    const debug = this.internalOptions().debug;
    const countQuery =
      builder.modelClass().useSqlCache && !debug
        ? buildCachedKnexQuery(
            prebuiltCopy(builder),
            (it) => buildCount((knexBuilder) => buildKnexQuery(counted(it), knexBuilder)),
            knex as KnexLike,
            'resultSize()',
          )
        : buildCount((knexBuilder) => buildKnexQuery(counted(prebuiltCopy(builder)), knexBuilder));

    if (debug) {
      countQuery.debug();
    }

    // The count is a query of its own, so it needs the settings of this query.
    if (builder.internalContext().knexSettings) {
      applyKnexSettings(builder, countQuery, true, true);
    }

    const result = (await executeBuiltKnexQuery(builder, 'count', countQuery)) as any;
    return result[0] && result[0].count ? parseInt(result[0].count, 10) : 0;
  }

  // What `resultSize()` would count, when the `rowCount` rows that the query
  // found tell it: with fewer rows than the limit, there are none after them.
  // Otherwise null, also when the limit isn't a plain `limit()`.
  _totalOfRows(rowCount: number): number | null {
    if (
      this.resultSize !== QueryBuilder.prototype.resultSize ||
      this.isExplicitlyResolvedOrRejected() ||
      this.has(FirstOperation) ||
      // Its rows aren't one per model.
      this.has(JoinEagerOperation)
    ) {
      return null;
    }

    const counts: { limit?: number; offset?: number } = {};
    let isPlain = true;

    // The operations that `resultSize()` leaves out, `limitPerParent()` too.
    this.forEachOperation(/offset|limit/, (op) => {
      const name = op.name as 'limit' | 'offset';
      const count = Number((op as KnexOperation).args?.[0]);

      if (
        op.constructor !== KnexOperation ||
        counts[name] !== undefined ||
        !Number.isSafeInteger(count)
      ) {
        isPlain = false;
      }

      counts[name] = count;
    });

    const { limit = 0, offset = 0 } = counts;

    // An empty page after the first one can be after the last row.
    return isPlain && rowCount < limit && (rowCount > 0 || offset === 0) ? offset + rowCount : null;
  }

  toKnexQuery(knexBuilder: KnexLike = this.knex().queryBuilder()): KnexLike {
    return buildKnexQuery(prebuiltCopy(this), knexBuilder);
  }

  // The knex query of this query as a subquery of `parent`. Only the copy that gets
  // built is the parent's: the app can run this query too, or use it in another one.
  toKnexSubqueryOf(parent: QueryBuilder): KnexLike {
    const subquery = this.clone().subqueryOf(parent);
    const { schema } = parent.internalOptions();

    // The query of the owners with the ids of `for(ids)`: the app can't call
    // `withSchema()` on it.
    if (schema && this.internalOptions().takesSchema) {
      subquery.withSchema(schema);
    }

    return buildKnexQuery(prebuildCopy(subquery));
  }

  // The plan of the query, as the rows of the database's `EXPLAIN`. See
  // explain.ts.
  async explain(options: ExplainOptions = {}): Promise<Record<string, unknown>[]> {
    const knexQuery = this.toKnexQuery() as KnexLike & { toSQL(): unknown };
    const compiled = knexQuery.toSQL() as Record<string, unknown> & { sql: string };

    if (Array.isArray(compiled)) {
      throw new Error("explain() can't explain a query that knex runs as several statements.");
    }

    const prefix = explainPrefix(this.knex(), options, this.isFind());

    // knex runs it as a select, which resolves to the rows on MySQL and
    // SQLite. On postgres, knex resolves a command that isn't `SELECT` to the
    // driver's result, which has the rows.
    knexQuery.toSQL = () => ({
      ...compiled,
      sql: prefix + compiled.sql,
      method: 'select',
      returning: undefined,
    });

    guardPlaceholders(knexQuery);

    const result = (await knexQuery) as
      | Record<string, unknown>[]
      | { rows: Record<string, unknown>[] };
    return Array.isArray(result) ? result : result.rows;
  }

  // Resolves to whatever the operations produce: models, rows, counts...
  async execute(): Promise<any> {
    // Take a clone so that we don't modify this instance during execution.
    const builder = this.clone();

    try {
      // The phases run one after another in this function, and a phase only
      // waits when a hook returns a promise. Most queries have no async hook,
      // so this saves a promise and a microtask per hook and phase, and the
      // functions that would chain the phases.

      // This needs to be checked before any hooks are called.
      checkForUsage(builder);

      const signal = signalOf(builder);
      if (signal !== null) signal.throwIfAborted();
      addImplicitOperations(builder);
      sendStartedQueriesToPrimary(builder);

      // The `runBefore` hooks are read before the hooks run.
      const userRunBefore = builder.context().runBefore;
      const internalRunBefore = builder.internalContext().runBefore;

      // As before, no hook runs inside the caller's call to `execute()`.
      await undefined;

      let result: unknown = runOperationHooks(builder, 'onBefore1', undefined);
      if (isPromise(result)) result = await result;
      result = runOperationHooks(builder, 'onBefore2', result);
      if (isPromise(result)) result = await result;
      result = runHooks(builder, userRunBefore, result);
      if (isPromise(result)) result = await result;
      result = runHooks(builder, internalRunBefore, result);
      if (isPromise(result)) result = await result;
      result = runOperationHooks(builder, 'onBefore3', result);
      if (isPromise(result)) result = await result;

      result = doExecute(builder);
      if (isPromise(result)) result = await result;

      result = runOperationHooks(builder, 'onAfter1', result);
      if (isPromise(result)) result = await result;
      result = runOperationHooks(builder, 'onAfter2', result);
      if (isPromise(result)) result = await result;

      // The `runAfter` hooks are read after `onAfter2`.
      const userRunAfter = builder.context().runAfter;
      const internalRunAfter = builder.internalContext().runAfter;

      result = runHooks(builder, userRunAfter, result);
      if (isPromise(result)) result = await result;
      result = runHooks(builder, internalRunAfter, result);
      if (isPromise(result)) result = await result;
      result = runOperationHooks(builder, 'onAfter3', result);
      if (isPromise(result)) result = await result;

      return result;
    } catch (error) {
      return await handleExecuteError(builder, error);
    }
  }

  // Yields the found models one at a time, as the database sends the rows.
  // The options go to the stream of the driver, like `{ highWaterMark: 100 }`.
  stream(options?: object): AsyncIterableIterator<any> {
    if (options !== undefined && !isPlainObject(options)) {
      throw streamError('the options must be an object, like { highWaterMark: 100 }');
    }

    return new ModelStream(this.clone(), options);
  }

  throwIfNotFound(data: object = {}): this {
    return this.runAfter((result: unknown) => {
      if (
        (Array.isArray(result) && result.length === 0) ||
        result === null ||
        result === undefined ||
        result === 0
      ) {
        throw this.modelClass().createNotFoundError(this.context(), data);
      } else {
        return result;
      }
    });
  }

  findSelection(selection: unknown, explicit = false): Selection | null {
    let noSelectStatements = true;
    let selectionInstance: Selection | null = null;

    this.forEachOperation(true, (op): boolean | void => {
      // See `isSelectAll()` for the casts.
      if (
        (op.constructor as unknown) === SelectOperation &&
        !(op as SelectOperation).selectsNoColumns
      ) {
        selectionInstance = (op as SelectOperation).findSelection(this, selection);
        noSelectStatements = false;

        if (selectionInstance) {
          return false;
        }
      }
    });

    if (selectionInstance) {
      return selectionInstance;
    }

    if (noSelectStatements && !explicit) {
      const selectAll = new Selection(this.tableRef(), '*');

      if (Selection.doesSelect(this, selectAll, selection)) {
        return selectAll;
      } else {
        return null;
      }
    } else {
      return null;
    }
  }

  findAllSelections(): Selection[] {
    let allSelections: Selection[] = [];

    this.forEachOperation(true, (op) => {
      // See `isSelectAll()` for the casts.
      if ((op.constructor as unknown) === SelectOperation) {
        allSelections = allSelections.concat((op as SelectOperation).selections);
      }
    });

    return allSelections;
  }

  hasSelection(selection: unknown, explicit?: boolean): boolean {
    return this.findSelection(selection, explicit) !== null;
  }

  hasSelectionAs(selection: unknown, alias: string, explicit?: boolean): boolean {
    selection = Selection.create(selection);
    const foundSelection = this.findSelection(selection, explicit);

    if (foundSelection === null) {
      return false;
    } else {
      if (foundSelection.column === '*') {
        // * selects the columns with their column names as aliases.
        return (selection as Selection).column === alias;
      } else {
        return foundSelection.name === alias;
      }
    }
  }

  traverse(modelClass: unknown, traverser?: unknown): this {
    if (typeof traverser === 'undefined') {
      traverser = modelClass;
      modelClass = null;
    }

    return this.runAfter((result: unknown) => {
      this.resultModelClass().traverse(modelClass, result, traverser);
      return result;
    });
  }

  page(page: number, pageSize: number): this {
    // Not a number, like `page('abc', 20)` from a request, left the limit and
    // the offset out, and the query read every row.
    if (!isRowNumber(+page) || !isRowNumber(+pageSize)) {
      throw new Error(
        `page(): the page and the page size must be non-negative integers, got ${String(page)} and ${String(pageSize)}.`,
      );
    }

    return this.range(+page * +pageSize, (+page + 1) * +pageSize - 1);
  }

  limitPerParent(limit: number): this {
    // Loaded when it's first used, like `windowOrder`: importing a module with
    // the query builder adds instructions to the small queries of the
    // benchmarks, which never call it.
    limitPerParentModule ??=
      require('./operations/LimitPerParentOperation') as typeof LimitPerParentModule;
    return this.addOperation(new limitPerParentModule.LimitPerParentOperation('limitPerParent'), [
      limit,
    ]);
  }

  cursorPage(limit: number, after?: string | null): this {
    return this.clear(CursorPageOperation).addOperation(new CursorPageOperation('cursorPage'), [
      limit,
      after,
    ]);
  }

  // `columnInfo()` gives the info of every column of the model's table, and
  // `columnInfo('email')` of that column, as in knex. `{ table }` reads another
  // table, which objection uses itself, like `fetchTableMetadata()`. The
  // argument was always read as `{ table }`, so `columnInfo('email')` gave
  // every column.
  columnInfo(arg: string | { table?: string | null } = {}): KnexLike {
    let column: string | undefined;
    let table: string | null = null;

    if (typeof arg === 'string') {
      column = arg;
    } else if (arg !== null && typeof arg === 'object') {
      table = arg.table ?? null;
    } else {
      throw new Error(
        `columnInfo() takes a column name or nothing, like columnInfo('email'), not ${typeof arg}.`,
      );
    }

    table = table || this.tableName();

    const knex = this.knex();
    const tableParts = table.split('.');
    // knex's types make `columnInfo()` a promise, but it's the query builder.
    const columnInfoQuery: KnexLike =
      column === undefined
        ? knex(tableParts.at(-1)!).columnInfo()
        : knex(tableParts.at(-1)!).columnInfo(column);
    const schema = this.internalOptions().schema;

    if (schema) {
      columnInfoQuery.withSchema(schema);
    } else if (tableParts.length > 1) {
      columnInfoQuery.withSchema(tableParts[0]);
    }

    if (this.internalOptions().debug) {
      columnInfoQuery.debug();
    }

    return columnInfoQuery;
  }

  withSchema(schema: string): this {
    this.internalOptions().schema = schema;
    this.internalContext().onBuild.push((builder) => {
      if (!builder.has(/withSchema/)) {
        // Need to push this operation to the front because knex doesn't use the
        // schema for operations called before `withSchema`. Only the first hook
        // gets here, so it takes the last schema.
        const { schema } = builder.internalOptions();
        builder.addOperationToFront(new KnexOperation('withSchema'), [schema]);
      }
    });

    return this;
  }

  // Like knex's `debug(enabled)`: `debug(false)` turns it off again. It reaches
  // the queries that the query starts, which share its internal options.
  debug /* istanbul ignore next */(enabled: unknown = true): this {
    const options = this.internalOptions();
    const wasEnabled = options.debug;
    options.debug = !!enabled;

    if (options.debug && !wasEnabled) {
      this.internalContext().onBuild.push((builder) => {
        if (builder.internalOptions().debug) {
          builder.addOperation(new KnexOperation('debug'), []);
        }
      });
    }

    return this;
  }

  // The columns to return can come second, as in knex: `insert(data, 'id')`.
  insert(modelsOrObjects: unknown, returning?: unknown, returningOptions?: object): this {
    return writeOperation(this, () => {
      const insertOperation = this._insertOperationFactory(this);
      markCustomFactoryOperation(
        this,
        insertOperation,
        this._insertOperationFactory,
        insertOperationFactory,
      );

      this.addOperation(insertOperation, [modelsOrObjects]);
      addReturning(this, returning, returningOptions);
    });
  }

  insertAndFetch(modelsOrObjects: unknown): this {
    return writeOperation(this, () => {
      const insertOperation = this._insertOperationFactory(this);
      markCustomFactoryOperation(
        this,
        insertOperation,
        this._insertOperationFactory,
        insertOperationFactory,
      );

      const insertAndFetchOperation = new InsertAndFetchOperation('insertAndFetch', {
        delegate: insertOperation,
      });

      this.addOperation(insertAndFetchOperation, [modelsOrObjects]);
    });
  }

  insertGraph(modelsOrObjects: unknown, opt?: Record<string, unknown>): this {
    return writeOperation(this, () => {
      const insertOperation = this._insertOperationFactory(this);
      markCustomFactoryOperation(
        this,
        insertOperation,
        this._insertOperationFactory,
        insertOperationFactory,
      );

      const insertGraphOperation = new InsertGraphOperation('insertGraph', {
        delegate: insertOperation,
        opt,
      });

      this.addOperation(insertGraphOperation, [modelsOrObjects]);
    });
  }

  insertGraphAndFetch(modelsOrObjects: unknown, opt?: Record<string, unknown>): this {
    return writeOperation(this, () => {
      const insertOperation = this._insertOperationFactory(this);
      markCustomFactoryOperation(
        this,
        insertOperation,
        this._insertOperationFactory,
        insertOperationFactory,
      );

      const insertGraphOperation = new InsertGraphOperation('insertGraph', {
        delegate: insertOperation,
        opt,
      });

      const insertGraphAndFetchOperation = new InsertGraphAndFetchOperation('insertGraphAndFetch', {
        delegate: insertGraphOperation,
      });

      return this.addOperation(insertGraphAndFetchOperation, [modelsOrObjects]);
    });
  }

  // The columns to return can come second, as in knex: `update(data, 'id')`.
  update(modelOrObject: unknown, returning?: unknown, returningOptions?: object): this {
    return writeOperation(this, () => {
      const updateOperation = this._updateOperationFactory(this);
      markCustomFactoryOperation(
        this,
        updateOperation,
        this._updateOperationFactory,
        updateOperationFactory,
      );

      this.addOperation(updateOperation, [modelOrObject]);
      addReturning(this, returning, returningOptions);
    });
  }

  updateAndFetch(modelOrObject: unknown): this {
    return writeOperation(this, () => {
      const updateOperation = this._updateOperationFactory(this);
      markCustomFactoryOperation(
        this,
        updateOperation,
        this._updateOperationFactory,
        updateOperationFactory,
      );

      // Only instance operations have `instance`, and this throws for the others.
      if (!((updateOperation as InstanceUpdateOperation).instance instanceof this.modelClass())) {
        throw new Error('updateAndFetch can only be called for instance operations');
      }

      const updateAndFetch = new UpdateAndFetchOperation('updateAndFetch', {
        delegate: updateOperation,
      });

      // patchOperation is an instance update operation that already adds the
      // required "where id = $" clause.
      updateAndFetch.skipIdWhere = true;

      this.addOperation(updateAndFetch, [
        (updateOperation as InstanceUpdateOperation).instance.$id(),
        modelOrObject,
      ]);
    });
  }

  updateAndFetchById(id: unknown, modelOrObject: unknown): this {
    return writeOperation(this, () => {
      const updateOperation = this._updateOperationFactory(this);
      markCustomFactoryOperation(
        this,
        updateOperation,
        this._updateOperationFactory,
        updateOperationFactory,
      );

      const updateAndFetch = new UpdateAndFetchOperation('updateAndFetch', {
        delegate: updateOperation,
      });

      this.addOperation(updateAndFetch, [id, modelOrObject]);
    });
  }

  upsertGraph(modelsOrObjects: unknown, upsertOptions?: Record<string, unknown>): this {
    return writeOperation(this, () => {
      const upsertGraphOperation = new UpsertGraphOperation('upsertGraph', {
        upsertOptions,
      });

      this.addOperation(upsertGraphOperation, [modelsOrObjects]);
    });
  }

  upsertGraphAndFetch(modelsOrObjects: unknown, upsertOptions?: Record<string, unknown>): this {
    return writeOperation(this, () => {
      const upsertGraphOperation = new UpsertGraphOperation('upsertGraph', {
        upsertOptions,
      });

      const upsertGraphAndFetchOperation = new UpsertGraphAndFetchOperation('upsertGraphAndFetch', {
        delegate: upsertGraphOperation,
      });

      return this.addOperation(upsertGraphAndFetchOperation, [modelsOrObjects]);
    });
  }

  // The columns to return can come second, as in knex: `patch(data, 'id')`.
  patch(modelOrObject: unknown, returning?: unknown, returningOptions?: object): this {
    return writeOperation(this, () => {
      const patchOperation = this._patchOperationFactory(this);
      markCustomFactoryOperation(
        this,
        patchOperation,
        this._patchOperationFactory,
        patchOperationFactory,
      );

      this.addOperation(patchOperation, [modelOrObject]);
      addReturning(this, returning, returningOptions);
    });
  }

  patchAndFetch(modelOrObject: unknown): this {
    return writeOperation(this, () => {
      const patchOperation = this._patchOperationFactory(this);
      markCustomFactoryOperation(
        this,
        patchOperation,
        this._patchOperationFactory,
        patchOperationFactory,
      );

      // Only instance operations have `instance`, and this throws for the others.
      if (!((patchOperation as InstanceUpdateOperation).instance instanceof this.modelClass())) {
        throw new Error('patchAndFetch can only be called for instance operations');
      }

      const patchAndFetch = new UpdateAndFetchOperation('patchAndFetch', {
        delegate: patchOperation,
      });

      // patchOperation is an instance update operation that already adds the
      // required "where id = $" clause.
      patchAndFetch.skipIdWhere = true;

      this.addOperation(patchAndFetch, [
        (patchOperation as InstanceUpdateOperation).instance.$id(),
        modelOrObject,
      ]);
    });
  }

  patchAndFetchById(id: unknown, modelOrObject: unknown): this {
    return writeOperation(this, () => {
      const patchOperation = this._patchOperationFactory(this);
      markCustomFactoryOperation(
        this,
        patchOperation,
        this._patchOperationFactory,
        patchOperationFactory,
      );

      const patchAndFetch = new UpdateAndFetchOperation('patchAndFetch', {
        delegate: patchOperation,
      });

      this.addOperation(patchAndFetch, [id, modelOrObject]);
    });
  }

  // MySQL and MariaDB index hints, see operations/IndexHintOperation.ts.
  forceIndex(...indexes: unknown[]): this {
    return this.addOperation(new IndexHintOperation('forceIndex'), indexes);
  }

  useIndex(...indexes: unknown[]): this {
    return this.addOperation(new IndexHintOperation('useIndex'), indexes);
  }

  ignoreIndex(...indexes: unknown[]): this {
    return this.addOperation(new IndexHintOperation('ignoreIndex'), indexes);
  }

  // `insert into table (columns) select ...`: inserts the rows of `query` in
  // one statement, and resolves to their number.
  insertSelect(columns: unknown, query: unknown): this {
    return writeOperation(this, () => {
      if (this._insertOperationFactory !== insertOperationFactory) {
        throw new Error(
          `insertSelect() only works on a query of the table, like ${this.modelClass().name}.query(), not on $query() or relation queries, whose inserts set the keys of the relation.`,
        );
      }

      this.addOperation(new InsertSelectOperation('insertSelect'), [columns, query]);
    });
  }

  updateMany(rows: unknown, options?: Record<string, unknown>): this {
    return writeOperation(this, () => {
      this.addOperation(updateManyOperation(this, 'updateMany', {}, options), [rows]);
    });
  }

  patchMany(rows: unknown, options?: Record<string, unknown>): this {
    return writeOperation(this, () => {
      this.addOperation(updateManyOperation(this, 'patchMany', { patch: true }, options), [rows]);
    });
  }

  delete(...args: unknown[]): this {
    return writeOperation(this, () => {
      if (args.length) {
        throw new Error(
          `Don't pass arguments to delete(). You should use it like this: delete().where('foo', 'bar').andWhere(...)`,
        );
      }

      const deleteOperation = this._deleteOperationFactory(this);
      markCustomFactoryOperation(
        this,
        deleteOperation,
        this._deleteOperationFactory,
        deleteOperationFactory,
      );
      this.addOperation(deleteOperation, args);
    });
  }

  del(...args: unknown[]): this {
    return this.delete(...args);
  }

  relate(...args: unknown[]): this {
    return writeOperation(this, () => {
      const relateOperation = this._relateOperationFactory(this);
      markCustomFactoryOperation(
        this,
        relateOperation,
        this._relateOperationFactory,
        relateOperationFactory,
      );

      this.addOperation(relateOperation, args);
    });
  }

  unrelate(...args: unknown[]): this {
    return writeOperation(this, () => {
      if (args.length) {
        throw new Error(
          `Don't pass arguments to unrelate(). You should use it like this: unrelate().where('foo', 'bar').andWhere(...)`,
        );
      }

      const unrelateOperation = this._unrelateOperationFactory(this);
      markCustomFactoryOperation(
        this,
        unrelateOperation,
        this._unrelateOperationFactory,
        unrelateOperationFactory,
      );
      this.addOperation(unrelateOperation, args);
    });
  }

  // Like knex's: the amount defaults to 1, and an object gives each property
  // its own amount, in one patch. See `patchCounters()`.
  increment(properties: string | Record<string, unknown>, amount?: unknown): this {
    return patchCounters(this, 'increment', '+', properties, amount);
  }

  decrement(properties: string | Record<string, unknown>, amount?: unknown): this {
    return patchCounters(this, 'decrement', '-', properties, amount);
  }

  findOne(...args: unknown[]): this {
    return this.where.apply(this, args).first();
  }

  range(...args: unknown[]): this {
    return this.clear(RangeOperation).addOperation(new RangeOperation('range'), args);
  }

  // Selects the columns it is given, as in knex: `first('id', 'name')`.
  first(...columns: unknown[]): this {
    if (columns.length !== 0) {
      this.select(...columns);
    }

    return this.addOperation(new FirstOperation('first'), []);
  }

  joinRelated(expression: unknown, options?: object): this {
    return addJoinRelated(this, 'innerJoin', expression, options);
  }

  innerJoinRelated(expression: unknown, options?: object): this {
    return addJoinRelated(this, 'innerJoin', expression, options);
  }

  outerJoinRelated(expression: unknown, options?: object): this {
    return addJoinRelated(this, 'outerJoin', expression, options);
  }

  fullOuterJoinRelated(expression: unknown, options?: object): this {
    return addJoinRelated(this, 'fullOuterJoin', expression, options);
  }

  leftJoinRelated(expression: unknown, options?: object): this {
    return addJoinRelated(this, 'leftJoin', expression, options);
  }

  leftOuterJoinRelated(expression: unknown, options?: object): this {
    return addJoinRelated(this, 'leftOuterJoin', expression, options);
  }

  rightJoinRelated(expression: unknown, options?: object): this {
    return addJoinRelated(this, 'rightJoin', expression, options);
  }

  rightOuterJoinRelated(expression: unknown, options?: object): this {
    return addJoinRelated(this, 'rightOuterJoin', expression, options);
  }

  deleteById(id: unknown): this {
    // `findById()`, so that a custom query builder's `findById()` applies.
    // The id is checked before any hook, like a static `beforeDelete`, runs.
    // The id is the only condition, so leaving it out would delete every row.
    // The error is kept and thrown when the query is executed or built, before
    // any hook, like the errors of `for()`. A `runBefore()` that checked it was
    // a fifth operation class in the query, which made it twice as slow.
    if (this._forError === null) {
      const missing = missingIdValue(id);

      if (missing !== null) {
        this._forError = new Error(`${missing} was passed to deleteById`);
      }
    }

    return this.findById(id).delete();
  }

  findById(...args: unknown[]): this {
    return this.addOperation(new FindByIdOperation('findById'), args).first();
  }

  findByIds(...args: unknown[]): this {
    return this.addOperation(new FindByIdsOperation('findByIds'), args);
  }

  runBefore(...args: unknown[]): this {
    return this.addOperation(new RunBeforeOperation('runBefore'), args);
  }

  onBuild(...args: unknown[]): this {
    const hook = new OnBuildOperation('onBuild');
    this.addOperation(hook, args);
    moveHookBeforeWrite(this, hook);
    return this;
  }

  onBuildKnex(...args: unknown[]): this {
    return this.addOperation(new OnBuildKnexOperation('onBuildKnex'), args);
  }

  runAfter(...args: unknown[]): this {
    return this.addOperation(new RunAfterOperation('runAfter'), args);
  }

  onError(...args: unknown[]): this {
    return this.addOperation(new OnErrorOperation('onError'), args);
  }

  from(...args: unknown[]): this {
    return this.addOperation(new FromOperation('from'), args);
  }

  updateFrom(...args: unknown[]): this {
    return this.addOperation(new KnexOperation('updateFrom'), args);
  }

  table(...args: unknown[]): this {
    return this.addOperation(new FromOperation('table'), args);
  }

  for(): unknown;
  for(relatedQueryFor: unknown): this;
  for(relatedQueryFor?: unknown): unknown {
    if (arguments.length === 0) {
      return this._relatedQueryFor;
    }

    if (this._forError !== null) {
      // Keep the first error.
    } else if (!this._isRelatedQuery) {
      // Without this check `Model.query().for(1).delete()` would delete all rows.
      this._forError = new Error(
        'for() can only be used with queries created using the static relatedQuery() method',
      );
    } else if (!this.isFind()) {
      // The owner has already been passed to the write operation.
      this._forError = new Error(
        'for() must be called before the write methods ' +
          '(insert, update, patch, delete, relate, unrelate, increment, decrement)',
      );
    }

    this._relatedQueryFor = relatedQueryFor;
    return this;
  }
}

Object.defineProperties(QueryBuilder.prototype, {
  isObjectionQueryBuilder: {
    enumerable: false,
    writable: false,
    value: true,
  },
});

const KIND_WRITE = 1;
const KIND_INSERT = 2;
const KIND_FIND = 4;
const KIND_EAGER = 8;
const KIND_FROM = 16;
const KIND_SELECT = 32;
const KIND_WHERE = 64;
const KIND_JOIN = 128;
const KIND_RANGE = 256;
const KIND_UPDATE = 512;
const RangeSelector = /^(limit|offset)$/;
const baseIs = QueryBuilderOperation.prototype.is;

// The kinds of an operation that the summary of a query needs, worked out
// once for an operation and its clones.
function operationKind(op: Operation): number {
  let kind = op._kindMask;

  if (kind === -1) {
    // Each class is only asked for once, which is most of the cost.
    if (op.is === baseIs) {
      kind =
        (op instanceof InsertOperation ? KIND_WRITE | KIND_INSERT : 0) |
        // `insertSelect()` sets the table of the query itself.
        (op instanceof InsertSelectOperation ? KIND_WRITE | KIND_INSERT | KIND_FROM : 0) |
        (op instanceof UpdateOperation ? KIND_WRITE | KIND_UPDATE : 0) |
        (op instanceof DeleteOperation ||
        op instanceof RelateOperation ||
        op instanceof UnrelateOperation
          ? KIND_WRITE
          : 0) |
        (op instanceof FindOperation ? KIND_FIND : 0) |
        (op instanceof EagerOperation ? KIND_EAGER : 0) |
        nameKind(op);
    } else {
      // A class like `DelegateOperation` answers `is()` itself.
      kind =
        (op.is(InsertOperation) ? KIND_WRITE | KIND_INSERT : 0) |
        (op.is(InsertSelectOperation) ? KIND_WRITE | KIND_INSERT | KIND_FROM : 0) |
        (op.is(UpdateOperation) ? KIND_WRITE | KIND_UPDATE : 0) |
        (op.is(DeleteOperation) || op.is(RelateOperation) || op.is(UnrelateOperation)
          ? KIND_WRITE
          : 0) |
        (op.is(FindOperation) ? KIND_FIND : 0) |
        (op.is(EagerOperation) ? KIND_EAGER : 0) |
        nameKind(op);
    }

    op._kindMask = kind;
  }

  return kind;
}

// The kinds that the selectors of `buildKnexQuery()`, `hasSelects()` and the
// where grouping find by the name of an operation.
// The names are those of the query builder methods, so they are few.
function nameKind(op: Operation): number {
  let kind = nameKinds.get(op.name);

  if (kind === undefined) {
    // A null name is tested as 'null', as `test()` converts it to a string.
    const name = op.name as string;

    kind =
      (QueryBuilderBase.FromSelector.test(name) ? KIND_FROM : 0) |
      (QueryBuilderBase.SelectSelector.test(name) ? KIND_SELECT : 0) |
      (QueryBuilderBase.WhereSelector.test(name) ? KIND_WHERE : 0) |
      (QueryBuilderBase.JoinSelector.test(name) ? KIND_JOIN : 0) |
      (RangeSelector.test(name) ? KIND_RANGE : 0);

    nameKinds.set(op.name, kind);
  }

  return kind;
}

const nameKinds = new Map<string | null, number>();

// Whether `filterJoinedWrite()` could have something to do. Every write asks
// this, so it doesn't ask knex for its database, which is slow.
function mayFilterWrite(builder: QueryBuilder, summary: QueryOperationsSummary): boolean {
  return (
    summary.hasWriteOperation &&
    !summary.hasInsertOperation &&
    (summary.hasJoinOperation ||
      summary.hasRangeOperation ||
      (summary.mayHaveSubquery && hasPossibleSubquery(builder._operations as Operation[])) ||
      summary.updateOperation?.hasSqlValues() === true)
  );
}

// Like `mayHaveSubquery` of the summary, which takes a long list for one that
// could have a subquery, but looks into those too.
function hasPossibleSubquery(operations: Operation[]): boolean {
  for (let i = 0; i < operations.length; ++i) {
    const op = operations[i];

    if (
      ((operationKind(op) & KIND_WHERE) !== 0 && mayBeSubquery(argsOf(op), Infinity)) ||
      (op.childOperations.length !== 0 && hasPossibleSubquery(op.childOperations as Operation[]))
    ) {
      return true;
    }
  }

  return false;
}

// The summary of every query looks into the lists of its where operations up to
// this length. Only writes need to know more.
const MAX_LIST_LENGTH = 5;

function argsOf(op: Operation): unknown {
  return (op as { args?: unknown }).args;
}

// Whether an argument of a where operation could be a subquery or have one. The
// condition of a relation has none: its arguments are a list of references and
// one of ids.
function mayBeSubquery(value: unknown, maxLength: number): boolean {
  if (typeof value !== 'object' || value === null) {
    return typeof value === 'function';
  }

  if (!Array.isArray(value)) {
    return !(value instanceof ReferenceBuilder);
  }

  if (value.length > maxLength) {
    return true;
  }

  for (let i = 0; i < value.length; ++i) {
    if (mayBeSubquery(value[i], maxLength)) {
      return true;
    }
  }

  return false;
}

// Returns the eager operation, whose class depends on the algorithm.
function ensureEagerOperation(builder: QueryBuilder, algorithm: unknown = null): EagerOperation {
  const modelClass = builder.modelClass();
  const defaultGraphOptions = modelClass.defaultGraphOptions;
  const eagerOp = builder.findOperation(EagerOperation);

  if (algorithm) {
    const EagerOperationClass = getOperationClassForEagerAlgorithm(builder, algorithm);

    if (eagerOp instanceof EagerOperationClass) {
      return eagerOp;
    } else if (eagerOp instanceof JoinEagerOperation) {
      // A query with `withGraphJoined()` joins all its relations, also those
      // of a later `withGraphFetched()`: its where clauses and orders can
      // refer to the joined tables, which a fetch would leave out (#2269).
      // A `withGraphJoined()` after `withGraphFetched()` already joins them.
      return eagerOp;
    } else {
      const newEagerOp = new EagerOperationClass('eager', {
        defaultGraphOptions,
      });

      if (eagerOp) {
        newEagerOp.cloneFrom(eagerOp);
      }

      builder.clear(EagerOperation);
      builder.addOperation(newEagerOp);

      return newEagerOp;
    }
  } else {
    if (eagerOp) {
      return eagerOp;
    } else {
      const EagerOperationClass = getOperationClassForEagerAlgorithm(
        builder,
        getWhereInEagerAlgorithm(builder),
      );

      const newEagerOp = new EagerOperationClass('eager', {
        defaultGraphOptions,
      });

      builder.addOperation(newEagerOp);

      return newEagerOp;
    }
  }
}

function getWhereInEagerAlgorithm(builder: QueryBuilder): unknown {
  return builder.modelClass().WhereInEagerAlgorithm;
}

function getJoinEagerAlgorithm(builder: QueryBuilder): unknown {
  return builder.modelClass().JoinEagerAlgorithm;
}

function getNaiveEagerAlgorithm(builder: QueryBuilder): unknown {
  return builder.modelClass().NaiveEagerAlgorithm;
}

function getOperationClassForEagerAlgorithm(
  builder: QueryBuilder,
  algorithm: unknown,
): typeof JoinEagerOperation | typeof NaiveEagerOperation | typeof WhereInEagerOperation {
  if (algorithm === getJoinEagerAlgorithm(builder)) {
    return JoinEagerOperation;
  } else if (algorithm === getNaiveEagerAlgorithm(builder)) {
    return NaiveEagerOperation;
  } else {
    return WhereInEagerOperation;
  }
}

function parseRelationExpression(modelClass: ModelClass, exp: unknown): RelationExpression {
  try {
    return RelationExpression.create(exp);
  } catch (err) {
    if (err instanceof DuplicateRelationError) {
      throw modelClass.createValidationError({
        type: ValidationErrorType.RelationExpression,
        message: `Duplicate relation name "${err.relationName}" in relation expression "${exp}". For example, use "${err.relationName}.[foo, bar]" instead of "[${err.relationName}.foo, ${err.relationName}.bar]".`,
      });
    } else {
      // The checks of object notation say what is wrong; a string is shown as is.
      throw modelClass.createValidationError({
        type: ValidationErrorType.RelationExpression,
        message:
          typeof exp === 'string'
            ? `Invalid relation expression "${exp}"`
            : `Invalid relation expression: ${(err as Error).message}`,
      });
    }
  }
}

function checkEager(builder: QueryBuilder): void {
  const eagerOp = builder.findOperation(EagerOperation);

  if (!eagerOp) {
    return;
  }

  const expr = eagerOp.expression;
  const allowedExpr = builder.allowedGraphExpression();

  if (allowedExpr && !loadsNothing(expr) && !allowedExpr.isSubExpression(expr)) {
    const modelClass = builder.modelClass();

    builder.reject(
      modelClass.createValidationError({
        type: ValidationErrorType.UnallowedRelation,
        message: 'eager expression not allowed',
      }),
    );
  }
}

function findQueryExecutorOperation(builder: QueryBuilder): Operation | null {
  if ((builder.operationsSummary().hooks & HookBits.queryExecutor) === 0) {
    return null;
  }

  return builder.findOperation((op: Operation) => (op.hookMask() & HookBits.queryExecutor) !== 0);
}

// The hooks that need the whole result, or that run another query. Only the
// find operations below have them and still work on one model at a time.
const WHOLE_RESULT_HOOKS =
  HookBits.onRawResult |
  HookBits.queryExecutor |
  HookBits.onAfter1 |
  HookBits.onAfter2 |
  HookBits.onAfter3;

// Added by `stream()` to its copy of the query. It runs the query through
// `execute()` with the same hooks, but opens the stream of the rows in place of
// the query, the way `relate()` runs a query of its own.
class StreamRowsOperation extends QueryBuilderOperation {
  // Whether the query calls the `afterFind()` hooks. The stream calls the
  // `$afterFind()` hooks of the models itself, so the query doesn't.
  declare callAfterFind: boolean;

  // The options of `stream()`, for the stream of the driver.
  declare options: object | undefined;

  constructor(callAfterFind: boolean, options: object | undefined) {
    super('stream');
    this.callAfterFind = callAfterFind;
    this.options = options;
  }

  // Fails before the other hooks run.
  onBefore1(builder: QueryBuilder, result: unknown): unknown {
    assertStreamable(builder, this);
    return result;
  }

  // Checks the operations that `onBuild()` added, too.
  queryExecutor(builder: QueryBuilder): StreamedRows {
    assertStreamable(builder, this);

    const knexQuery = buildKnexQuery(builder);
    tagKnexQuery(builder, knexQuery);
    guardPlaceholders(knexQuery);
    queueInTransaction(builder.unsafeKnex());
    const trace = isTracing() ? startStreamTrace(builder, knexQuery) : null;
    const rowStream = new RowStream(
      knexQuery,
      // A copy: the mysql drivers add `objectMode` to the options.
      this.options === undefined ? undefined : { ...this.options },
      signalOf(builder),
    );
    return new StreamedRows(builder, rowStream, trace);
  }

  // A `beforeFind()` hook that calls `cancelQuery(value)` resolves the query
  // with `value` instead of running it. The stream yields its models then, like
  // awaiting the query gives them.
  onAfter3(builder: QueryBuilder, result: unknown): unknown {
    return result instanceof StreamedRows ? result : new ResolvedRows(builder, result);
  }

  clone(): this {
    const clone = super.clone();
    clone.callAfterFind = this.callAfterFind;
    clone.options = this.options;
    return clone;
  }
}

// What the query of `stream()` resolves to: the stream of the rows, and the
// copy of the query that `execute()` ran, for the hooks of the models and for
// the errors.
class StreamedRows {
  declare builder: QueryBuilder;
  declare rowStream: RowStream;
  declare trace: StreamTrace | null;

  constructor(builder: QueryBuilder, rowStream: RowStream, trace: StreamTrace | null) {
    this.builder = builder;
    this.rowStream = rowStream;
    this.trace = trace;
  }
}

// What the query of `stream()` resolves to when it was resolved without
// running, see `StreamRowsOperation.onAfter3()`.
class ResolvedRows {
  declare builder: QueryBuilder;
  declare result: unknown;

  constructor(builder: QueryBuilder, result: unknown) {
    this.builder = builder;
    this.result = result;
  }
}

function assertStreamable(builder: QueryBuilder, streamOp: StreamRowsOperation): void {
  if (!builder.isFind()) {
    throw streamError('only queries that find rows can be streamed');
  }

  if (builder._explicitResolveValue !== null) {
    throw streamError("it can't be used with resolve()");
  }

  if (hasHooks(builder.context().runAfter) || hasHooks(builder.internalContext().runAfter)) {
    throw streamError("it can't be used with runAfter(), which gets the whole result");
  }

  if (streamOp.callAfterFind && hasStaticHook(builder.modelClass(), 'afterFind')) {
    throw streamError(
      `${builder.modelClass().name} has a static afterFind() hook, which gets the whole result`,
    );
  }

  if ((builder.operationsSummary().hooks & WHOLE_RESULT_HOOKS) === 0) {
    return;
  }

  builder.forEachOperation(true, (op) => {
    if (op === streamOp || (op.hookMask() & WHOLE_RESULT_HOOKS) === 0) {
      return;
    }

    if (op instanceof RelationFindOperation) {
      // `$relatedQuery()` of a model class with `relatedFindQueryMutates`
      // assigns the found models to the owners.
      if (op.assignResultToOwner && op.owner.isModels) {
        throw streamError(
          '$relatedQuery() with relatedFindQueryMutates assigns the whole result to the owner. Use the static relatedQuery() with for() instead',
        );
      }
    } else if (op instanceof EagerOperation) {
      // An empty `withGraphFetched()` fetches nothing.
      if (builder.hasWithGraph() || !(op instanceof WhereInEagerOperation)) {
        throw streamError("it can't load relations with withGraphFetched() or withGraphJoined()");
      }
    } else if (!(op instanceof FindOperation)) {
      const method = op.name === 'range' ? 'page() or range()' : `${op.name}()`;
      throw streamError(`it can't be used with ${method}, which needs the whole result`);
    }
  });
}

function hasHooks(func: unknown): boolean {
  return isFunction(func) || (Array.isArray(func) && func.length > 0);
}

function streamError(reason: string): Error {
  return new Error(`stream(): ${reason}.`);
}

// The iterator of `stream()`. It runs the query on the first `next()`, and
// turns the rows that have arrived into models together, which is as fast as
// `execute()`. A `for await` loop over the knex stream itself would cost a
// promise per row more, and a model per row is slower than a batch of them.
class ModelStream implements AsyncIterableIterator<unknown> {
  declare builder: QueryBuilder;
  declare rowStream: RowStream | null;
  declare rows: Readable | null;
  declare started: Promise<void> | null;
  declare models: unknown[];
  declare index: number;
  declare ended: boolean;
  declare error: unknown;
  declare waiting: (() => void)[];
  declare callAfterFind: boolean;
  declare callAfterFindDeeply: boolean | undefined;
  declare options: object | undefined;
  declare stopAbortListener: (() => void) | null;

  constructor(builder: QueryBuilder, options: object | undefined) {
    this.builder = builder;
    this.options = options;
    this.stopAbortListener = null;
    this.rowStream = null;
    this.rows = null;
    this.started = null;
    this.models = [];
    this.index = 0;
    this.ended = false;
    this.error = null;
    this.waiting = [];
    this.callAfterFind = true;
    this.callAfterFindDeeply = undefined;
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  get modelName(): string {
    return this.builder.modelClass().name;
  }

  next(): Promise<IteratorResult<unknown>> {
    // Most calls return a model of the batch that has been turned into models.
    if (this.index < this.models.length) {
      return Promise.resolve({ value: this.models[this.index++], done: false });
    }

    return this.nextBatch();
  }

  async nextBatch(): Promise<IteratorResult<unknown>> {
    if (this.started === null) {
      this.started = this.start();
    }

    try {
      await this.started;
    } catch (error) {
      // Rejects once, and then ends, like an error of the query.
      this.started = Promise.resolve();
      this.ended = true;
      throw error;
    }

    while (true) {
      if (this.index < this.models.length) {
        return { value: this.models[this.index++], done: false };
      }

      if (this.error !== null) {
        const error = this.error;
        this.error = null;
        this.ended = true;
        await this.close();
        // Rejects, unless an `onError()` hook handles the error.
        await handleExecuteError(this.builder, error);
      }

      if (this.ended || this.rowStream === null) {
        await this.close();
        return { value: undefined, done: true };
      }

      let rows: unknown[];

      try {
        rows = this.rowStream.read();
      } catch (error) {
        // The `postProcessResponse` of the knex config threw.
        this.error = error;
        continue;
      }

      if (rows.length > 0) {
        await this.toModels(rows);
      } else {
        await new Promise<void>((resolve) => this.waiting.push(resolve));
      }
    }
  }

  // Ends the query and releases the connection, also when the loop stops early.
  async return(): Promise<IteratorResult<unknown>> {
    if (this.started === null) {
      // Never runs the query.
      this.started = Promise.resolve();
    }

    this.ended = true;
    this.models = [];
    await this.close();
    return { value: undefined, done: true };
  }

  // The end of the block of `await using people = Person.query().stream()`.
  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }

  async start(): Promise<void> {
    const query = this.builder;
    const { dontCallFindHooks, callAfterFindDeeply } = query.findOptions();

    this.callAfterFind = !dontCallFindHooks;
    this.callAfterFindDeeply = callAfterFindDeeply;
    query.findOptions({ dontCallFindHooks: true });
    query.addOperation(new StreamRowsOperation(this.callAfterFind, this.options), []);

    const result: unknown = await query.execute();

    if (result instanceof ResolvedRows) {
      // A `beforeFind()` hook cancelled the query. Its models get their
      // `$afterFind()` hooks, as when the query is awaited.
      this.builder = result.builder;
      this.ended = true;
      await this.useModels(
        result.result === null || result.result === undefined ? [] : asArray(result.result),
        this.callAfterFind,
      );
      return;
    }

    if (!(result instanceof StreamedRows)) {
      // An `onError()` hook handled an error of the hooks before the query,
      // and its result is the result of the query, as when it's awaited.
      this.ended = true;
      await this.useModels(result === null || result === undefined ? [] : asArray(result), false);
      return;
    }

    // The copy of the query that ran, with its context and hooks.
    this.builder = result.builder;
    const rowStream = result.rowStream;
    const rows = rowStream.rows;
    const trace = result.trace;

    if (trace !== null) {
      // `error` comes before `close`.
      rows.on('error', (error) => finishStreamTrace(trace, error));
      rows.on('close', () => finishStreamTrace(trace, null));
    }

    if (this.ended) {
      // `return()` was called while the query started. knex emits an error when
      // it gets no connection for it.
      rows.on('error', () => {});
      rows.destroy();
      return;
    }

    const wake = () => {
      const waiting = this.waiting;
      this.waiting = [];
      waiting.forEach((resolve) => resolve());
    };

    this.rowStream = rowStream;
    this.rows = rows;
    rowStream.loop = this;
    rowStream.onRows = wake;
    rows.on('end', () => {
      this.ended = true;
      wake();
    });
    rows.on('close', () => {
      this.ended = true;
      wake();
    });
    rows.on('error', (error) => {
      this.error = error;
      wake();
    });

    // An abort ends the query like `return()`, and the next model rejects with
    // the reason, also when the rows have all been read.
    const signal = signalOf(this.builder);

    if (signal !== null) {
      const abort = () => {
        this.error = signal.reason;
        this.models = [];
        this.index = 0;
        this.close();
        wake();
      };

      if (signal.aborted) {
        abort();
      } else {
        signal.addEventListener('abort', abort, { once: true });
        this.stopAbortListener = () => signal.removeEventListener('abort', abort);
      }
    }
  }

  async toModels(rows: unknown[]): Promise<void> {
    let models: unknown[];

    try {
      models = createModels(rows, this.builder) as unknown[];
    } catch (error) {
      this.error = error;
      return;
    }

    await this.useModels(models, this.callAfterFind);
  }

  // Makes `models` the next ones to yield, after their `$afterFind()` hooks if
  // `callAfterFind` is set.
  async useModels(models: unknown[], callAfterFind: boolean): Promise<void> {
    try {
      if (callAfterFind) {
        const maybePromise = callInstanceAfterFind(
          this.builder.context(),
          models,
          this.callAfterFindDeeply,
        );
        if (isPromise(maybePromise)) await maybePromise;
      }

      // The signal can be aborted while the hooks run.
      if (this.error === null) {
        this.models = models;
        this.index = 0;
      }
    } catch (error) {
      this.error = error;
    }
  }

  // Resolves when the connection of the query can take the next one. Also stops
  // listening to the signal of `signal()`, when the loop ends.
  async close(): Promise<void> {
    if (this.stopAbortListener !== null) {
      this.stopAbortListener();
      this.stopAbortListener = null;
    }

    if (this.rows !== null && !this.rows.destroyed) {
      this.rows.destroy();
    }

    await this.rowStream?.end();
  }
}

function checkForUsage(builder: QueryBuilder): void {
  if (builder._forError !== null) {
    throw builder._forError;
  }
}

function doExecute(builder: QueryBuilder): unknown {
  // The relations of a rejected query aren't looked up. Those that
  // `allowGraph()` rejects can be ones that fail to build, whose error would
  // hide the reason.
  if (builder._explicitRejectValue !== null && builder.hasWithGraph()) {
    return Promise.reject(builder._explicitRejectValue);
  }

  builder._replicaKnex = replicaFor(builder);

  // The SQL is built before knex connects. A mysql or mysql2 client finds out
  // here, before its first query, whether the server is MariaDB.
  const knex = builder.unsafeKnex();

  if (knex !== null && isMySqlServerUnknown(knex)) {
    return waitBeforeQuery(builder, learnMySqlServer(knex)).then(() => buildAndExecute(builder));
  }

  return buildAndExecute(builder);
}

function buildAndExecute(builder: QueryBuilder): unknown {
  builder = callOnBuildHooks(builder);

  // An `onBuild()` hook, like the `modify` of a relation, can make a read lock
  // rows, which runs on the primary.
  if (builder._replicaKnex !== null && !readsOnly(builder)) {
    builder._replicaKnex = null;
    const knex = builder.unsafeKnex();

    if (knex !== null && isMySqlServerUnknown(knex)) {
      return waitBeforeQuery(builder, learnMySqlServer(knex)).then(() => executeBuilt(builder));
    }
  }

  return executeBuilt(builder);
}

function executeBuilt(builder: QueryBuilder): unknown {
  const hooks = builder.operationsSummary().hooks;
  const queryExecutorOperation =
    (hooks & HookBits.queryExecutor) === 0 ? null : findQueryExecutorOperation(builder);

  const explicitRejectValue = builder._explicitRejectValue;
  const explicitResolveValue = builder._explicitResolveValue;

  if (explicitRejectValue !== null) {
    return Promise.reject(explicitRejectValue);
  } else if (explicitResolveValue !== null) {
    return explicitResolveValue;
  } else if (queryExecutorOperation !== null) {
    return queryExecutorOperation.queryExecutor(builder);
  } else if ((hooks & HookBits.onAfterBuild) !== 0) {
    // Only many-to-many patches with join table extras, `updateMany()`,
    // `patchMany()`, inserts of rows on SQLite and the pages of `cursorPage()`
    // after the first have these hooks.
    return runKnexQueryAfterBuildHooks(builder);
  } else {
    return runKnexQuery(builder);
  }
}

async function runKnexQuery(builder: QueryBuilder): Promise<unknown> {
  const knexQuery = builder.modelClass().useSqlCache
    ? buildCachedKnexQuery(builder, buildKnexQuery)
    : buildKnexQuery(builder);

  // The knex query builder is a thenable: awaiting it runs the query.
  let result: unknown = await executeBuiltKnexQuery(builder, null, knexQuery);

  result = runOperationHooks(builder, 'onRawResult', result);
  if (isPromise(result)) result = await result;

  return createModels(result, builder);
}

// `runKnexQuery()` for queries with `onAfterBuild` hooks, which run first, and
// which can split the query into batches, see `QueryBuilderOperation`.
async function runKnexQueryAfterBuildHooks(builder: QueryBuilder): Promise<unknown> {
  let result: unknown = await runAfterBuildHooksAndKnexQuery(builder);

  result = runOperationHooks(builder, 'onRawResult', result);
  if (isPromise(result)) result = await result;

  return createModels(result, builder);
}

function executeKnexQuery(builder: QueryBuilder): unknown {
  return executeBuiltKnexQuery(builder, null, buildKnexQuery(builder));
}

// Runs a knex query of `builder`, with the tags of `sqlTags()` and
// `withSqlTags()`, traced if anyone listens, under the AbortSignal of
// `signal()` or of its transaction, if it has one, and after the
// `_onConnection` of the builder.
function executeBuiltKnexQuery(
  builder: QueryBuilder,
  operation: QueryTraceOperation | null,
  knexQuery: KnexLike,
): unknown {
  tagKnexQuery(builder, knexQuery);
  guardPlaceholders(knexQuery);
  queueInTransaction(builder.unsafeKnex());

  const signal = signalOf(builder);
  const onConnection = builder._onConnection;
  let run = () => (knexQuery as { then(): Promise<unknown> }).then();

  if (signal !== null) {
    run = () => runWithSignal(knexQuery, signal, onConnection, turnInTransaction(builder));
  } else if (onConnection !== null) {
    run = () => runOnConnection(knexQuery, onConnection);
  }

  if (isTracing()) {
    return traceQuery(builder, operation, knexQuery, run);
  }

  return signal === null && onConnection === null ? knexQuery : run();
}

// Runs the `onAfterBuild` hooks, then builds and executes the knex query, once
// per batch of the operation that splits it, if any, and merges the results:
// counts are added up and rows concatenated.
async function runAfterBuildHooksAndKnexQuery(builder: QueryBuilder): Promise<unknown> {
  await runOperationHooks(builder, 'onAfterBuild', undefined);

  const operation = builder.findOperation((op: Operation) => op.hasQueryBatches());
  const batches = operation ? operation.queryBatches(builder) : null;

  if (batches === null) {
    return executeKnexQuery(builder);
  }

  let merged: unknown;
  let executed = false;

  // A `for...of` that gives the generator of the batches the result so far.
  const iterator = batches[Symbol.iterator]();
  let batch = iterator.next();

  try {
    while (!batch.done) {
      const result = await executeKnexQuery(builder);
      merged = executed ? mergeBatchResults(merged, result) : result;
      executed = true;
      batch = iterator.next(merged);
    }
  } finally {
    if (!batch.done) {
      iterator.return?.();
    }
  }

  return executed ? merged : executeKnexQuery(builder);
}

function mergeBatchResults(merged: unknown, result: unknown): unknown {
  if (Array.isArray(merged) && Array.isArray(result)) {
    return merged.concat(result);
  } else if (typeof merged === 'number' && typeof result === 'number') {
    return merged + result;
  } else {
    return result;
  }
}

class ReturnImmediatelyException {
  declare value: unknown;

  constructor(value: unknown) {
    this.value = value;
  }
}

function handleReturnImmediatelyValue(builder: QueryBuilder): void {
  const { returnImmediatelyValue } = builder.internalOptions();
  if (returnImmediatelyValue !== undefined) {
    throw new ReturnImmediatelyException(returnImmediatelyValue);
  }
}

function handleExecuteError(builder: QueryBuilder, err: unknown): Promise<unknown> {
  if (err instanceof ReturnImmediatelyException) {
    return Promise.resolve(err.value);
  }

  // A violation of one of the model's `constraintFields` is a ValidationError.
  let promise: Promise<unknown> = Promise.reject(
    toFieldError(builder.modelClass(), wrapDbError(err)),
  );

  builder.forEachOperation(true, (op) => {
    if (op.hasOnError()) {
      promise = promise.catch((err) =>
        builder.callAsyncOperationMethod(op, 'onError', [builder, err]),
      );
    }
  });

  return promise;
}

// Calls the `hookName` hook of every operation that has one, in order, each
// with the result of the previous one. The operations are collected when the
// phase starts, so ones that hooks add only take part in later phases.
function runOperationHooks(
  builder: QueryBuilder,
  hookName: PhaseHookName,
  result: unknown,
): unknown {
  const bit = HookBits[hookName];

  if ((builder.operationsSummary().hooks & bit) === 0) {
    return result;
  }

  let operations: Operation[] | null = null;

  builder.forEachOperation(true, (op) => {
    if ((op.hookMask() & bit) !== 0) {
      if (operations === null) {
        operations = [op];
      } else {
        operations.push(op);
      }
    }
  });

  if (operations === null) {
    return result;
  }

  return runOperationHooksFrom(builder, operations, 0, hookName, result);
}

function runOperationHooksFrom(
  builder: QueryBuilder,
  operations: Operation[],
  start: number,
  hookName: HookName,
  result: unknown,
): unknown {
  for (let i = start; i < operations.length; ++i) {
    const res = builder.callMaybeAsyncOperationMethod(operations[i], hookName, [builder, result]);
    handleReturnImmediatelyValue(builder);

    if (isPromise(res)) {
      return Promise.resolve(res).then((res) =>
        runOperationHooksFrom(builder, operations, i + 1, hookName, res),
      );
    }

    result = res;
  }

  return result;
}

function addJoinRelated<T extends QueryBuilder>(
  builder: T,
  joinOperation: string,
  expression: unknown,
  options: object | undefined,
): T {
  checkOptions('joinRelated()', options, ['alias', 'aliases', 'on']);
  ensureJoinRelatedOperation(builder, joinOperation).addCall({ expression, options });
  return builder;
}

function ensureJoinRelatedOperation(
  builder: QueryBuilder,
  joinOperation: string,
): JoinRelatedOperation {
  const opName = joinOperation + 'Relation';
  // The operation named `opName` is the join related operation added below.
  let op = builder.findOperation(opName) as JoinRelatedOperation | null;

  if (!op) {
    op = new JoinRelatedOperation(opName, { joinOperation });
    builder.addOperation(op);
  }

  return op;
}

// A copy of the query with everything that its `onBuild()` hooks add.
function prebuiltCopy(query: QueryBuilder): QueryBuilder {
  return prebuildCopy(query.clone());
}

function prebuildCopy(builder: QueryBuilder): QueryBuilder {
  if (builder._parentQuery !== null && !builder._isPartialQuery) {
    // A subquery gets the filters of the query it's in.
    inheritFilters(builder, builder._parentQuery);
  }

  return prebuildQuery(builder);
}

function prebuildQuery(builder: QueryBuilder): QueryBuilder {
  checkForUsage(builder);

  builder = addImplicitOperations(builder);
  builder = callOnBuildHooks(builder);

  const queryExecutorOperation = findQueryExecutorOperation(builder);

  if (queryExecutorOperation) {
    // The base hook returns nothing, but a query executor returns the query to run.
    return prebuildQuery(queryExecutorOperation.queryExecutor(builder) as unknown as QueryBuilder);
  } else {
    return builder;
  }
}

function addImplicitOperations(builder: QueryBuilder): QueryBuilder {
  if (builder.isFind()) {
    // If no write operations have been called at this point this query is a
    // find query and we need to call the custom find implementation.
    addFindOperation(builder);
  }

  if (builder.hasWithGraph()) {
    moveEagerOperationToEnd(builder);
  }

  return builder;
}

// The operations of factories set with the public `*OperationFactory()`
// methods can have hooks assigned to their instances, see
// `QueryBuilderOperation.hookMask()`. objection's own factories, the defaults
// and the ones of relations and instance queries, clear the flag after setting
// them, so their operations keep the hooks of their class, which clones copy.
// A flag of the builder, not a set of the factories: looking up the fresh
// closures of each relation query in a WeakSet cost about 1% of a relation
// query, and assigning the factories from Model.ts instead of calling the
// methods cost about 1.5%.
function markCustomFactoryOperation(
  builder: QueryBuilder,
  operation: Operation,
  factory: OperationFactory,
  defaultFactory: OperationFactory,
): void {
  if (builder._customOperationFactories && factory !== defaultFactory) {
    operation.hooksPerInstance();
  }
}

function addFindOperation(builder: QueryBuilder): void {
  if (!builder.operationsSummary().hasFindOperation) {
    const operation = builder._findOperationFactory(builder);
    markCustomFactoryOperation(
      builder,
      operation,
      builder._findOperationFactory,
      findOperationFactory,
    );
    builder.addOperationToFront(operation, []);
  }
}

function moveEagerOperationToEnd(builder: QueryBuilder): void {
  const eagerOp = builder.operationsSummary().eagerOperation;

  builder.clear(EagerOperation);
  builder.addOperation(eagerOp!);
}

function callOnBuildHooks(builder: QueryBuilder): QueryBuilder {
  // The hook of the context runs for the query, not again for its callbacks.
  const isOfQuery =
    builder._isPartialQuery &&
    builder._parentQuery?.context().onBuild === builder.context().onBuild;
  const onBuild = isOfQuery ? undefined : builder.context().onBuild;
  const internalOnBuild = builder.internalContext().onBuild;

  if (hasOnBuildFuncs(onBuild) || hasOnBuildFuncs(internalOnBuild)) {
    // Remembers the operations that the hooks add, for `toFindQuery()`.
    const operations = new Set(builder._operations);
    callOnBuildFuncs(builder, onBuild);
    callOnBuildFuncs(builder, internalOnBuild);
    builder._contextOperations = new Set(builder._operations.filter((op) => !operations.has(op)));
  }

  builder.executeOnBuild();

  const summary = builder.operationsSummary();

  if (mayFilterWrite(builder, summary)) {
    filterJoinedWrite(builder);
  }

  return builder;
}

// Whether the query has conditions or joins, of its own or added by its hooks and filters.
function hasConditions(query: QueryBuilder): boolean {
  const { JoinSelector, WhereSelector } = QueryBuilderBase;
  const built = prebuiltCopy(query);

  return built.has(WhereSelector) || built.has(JoinSelector);
}

// Copies the conditions that the `onBuild` hooks add to `write`, which isn't
// built yet, to `findQuery`, which finds the rows that it changes. The hooks run
// for the find query too, but one that only adds its conditions to writes, like
// a filter that lets everyone read a row, doesn't add them there.
function copyHookConditions(write: QueryBuilder, findQuery: QueryBuilder): void {
  const { JoinSelector, WhereSelector } = QueryBuilderBase;
  const query = write.clone();
  const ownOperations = new Set(query._operations);
  callOnBuildFuncs(query, query.context().onBuild);
  callOnBuildFuncs(query, query.internalContext().onBuild);
  const hooked = new Set(query._operations.filter((op) => !ownOperations.has(op)));

  for (const op of [...query._operations]) {
    if (op.is(OnBuildOperation)) {
      query.callOperationMethod(op, 'onBuild', [query]);
      hooked.add(op);
    }
  }

  const addedByHook = (selector: RegExp) => (op: Operation) =>
    selector.test(op.name as string) && (hooked.has(op) || op.isAncestorInSet(hooked));

  if (!query.has(addedByHook(JoinSelector))) {
    findQuery.copyFrom(query, addedByHook(WhereSelector));
    return;
  }

  // The conditions can be on the tables that a hook joins. Those joins stay in a
  // subquery, as the caller's `select('id')` would be ambiguous with them.
  const idProp = findQuery.modelClass().getIdRelationProperty();
  const subquery = findQuery
    .modelClass()
    .query()
    .childQueryOf(findQuery)
    .copySettingsOf(findQuery)
    .copyFrom(query, addedByHook(WhereSelector))
    .onBuild((subquery: QueryBuilder) => {
      // A hook that joins in finds too has joined the table already.
      if (!subquery.has(JoinSelector)) {
        subquery.copyFrom(query, addedByHook(JoinSelector));
      }
    });

  subquery.select(idProp.refs(subquery));
  withWhereScope(findQuery, () => findQuery.whereInComposite(idProp.refs(findQuery), subquery));
}

// A many-to-many write filters the join rows by a copy of its conditions. The
// hook of an `onBuild()` after it, like that of `unrelate().onBuild(addFilter)`,
// added its own when the copy was made already, and the join rows were written
// without them.
function moveHookBeforeWrite(builder: QueryBuilder, hook: Operation): void {
  const operations = builder._operations;
  const index = operations.findIndex((op) => op.buildsAfterHooks);

  // Inside another hook, the new one is a child operation of that.
  if (index !== -1 && operations[operations.length - 1] === hook) {
    operations.pop();
    operations.splice(index, 0, hook);
    builder._operationsVersion++;
  }
}

function hasOnBuildFuncs(func: unknown): boolean {
  return isFunction(func) || (Array.isArray(func) && func.length !== 0);
}

// `func` is a function or an array of functions and arrays. The where clauses
// of each function are in their own scope, see `OnBuildOperation`.
function callOnBuildFuncs(builder: QueryBuilder, func: unknown): void {
  if (isFunction(func)) {
    withWhereScope(builder, () =>
      (func as (this: QueryBuilder, builder: QueryBuilder) => void).call(builder, builder),
    );
  } else if (Array.isArray(func)) {
    func.forEach((func) => callOnBuildFuncs(builder, func));
  }
}

function buildKnexQuery(
  builder: QueryBuilder,
  knexBuilder: KnexLike = builder.knex().queryBuilder(),
): KnexLike {
  escapeQuestionMarksOfNames((knexBuilder as { client?: object }).client);
  knexBuilder = builder.executeOnBuildKnex(knexBuilder);

  if (builder._parentQuery !== null && builder.internalContext().knexSettings) {
    knexBuilder = inheritKnexSettings(builder, knexBuilder);
  }

  const summary = builder.operationsSummary();
  const fromOperation = summary.lastFromOperation;

  if (!builder.isPartial()) {
    if (summary.mayHaveSubquery && summary.hasWriteOperation && !summary.hasInsertOperation) {
      writeAsJoin(knexBuilder, builder.tableName());
    }

    // Set the table only if it hasn't been explicitly set yet.
    if (!fromOperation) {
      knexBuilder = setDefaultTable(builder, knexBuilder);
    }

    // Only add `table.*` select if there are no explicit selects
    // and `from` is a table name and not a subquery.
    // `fromRaw()` and `into()` aren't `FromOperation`s and have no `table`.
    if (
      !isKnexWrite(knexBuilder) &&
      !builder.hasSelects() &&
      (!fromOperation || (fromOperation as Partial<FromOperation>).table)
    ) {
      knexBuilder = setDefaultSelect(builder, knexBuilder);
    }
  }

  return knexBuilder;
}

// `timeout()` and `options()` reach the queries that a query starts, like those
// of `insertGraph()`, the relations of `withGraphFetched()` or the fetch of
// `insertAndFetch()`: a query without its own takes those of the nearest query
// it was started from.
function inheritKnexSettings(builder: QueryBuilder, knexBuilder: KnexLike): KnexLike {
  return applyKnexSettings(
    builder._parentQuery,
    knexBuilder,
    !builder.has('timeout'),
    !builder.has('options'),
  );
}

// Calls knex's `timeout()` and `options()` with the arguments of the nearest of
// `query` and the queries it was started from that has them.
function applyKnexSettings(
  query: QueryBuilderOperationSupport | null,
  knexBuilder: KnexLike,
  timeout: boolean,
  options: boolean,
): KnexLike {
  while (query !== null && (timeout || options)) {
    if (timeout) {
      const op = query.findOperation('timeout') as KnexOperation | null;

      if (op !== null) {
        knexBuilder = knexBuilder.timeout(...(op.args as unknown[]));
        timeout = false;
      }
    }

    if (options) {
      query.forEachOperation('options', (op) => {
        knexBuilder = knexBuilder.options(...((op as KnexOperation).args as unknown[]));
        options = false;
      });
    }

    query = query._parentQuery;
  }

  return knexBuilder;
}

function setDefaultTable(builder: QueryBuilder, knexBuilder: KnexLike): KnexLike {
  const table = builder.tableName();
  const tableRef = builder.tableRef();

  if (table === tableRef) {
    return knexBuilder.table(table);
  } else {
    return knexBuilder.table(`${table} as ${tableRef}`);
  }
}

// Whether knex compiles the query to an insert, an update or a delete, which
// have no selected columns: knex reads those for selects only.
function isKnexWrite(knexBuilder: KnexLike): boolean {
  const method = (knexBuilder as { _method?: string })._method;
  return method === 'insert' || method === 'update' || method === 'del';
}

function setDefaultSelect(builder: QueryBuilder, knexBuilder: KnexLike): KnexLike {
  const tableRef = builder.tableRef();

  return knexBuilder.select(`${tableRef}.*`);
}

// `func` is a function or an array of functions and arrays.
// `func` is a hook function or an array of functions and arrays. The arrays are
// read when they're reached, up to the length they have then.
function runHooks(builder: QueryBuilder, func: unknown, result: unknown): unknown {
  if (isFunction(func)) {
    const res = (
      func as (this: QueryBuilder, result: unknown, builder: QueryBuilder) => unknown
    ).call(builder, result, builder);
    handleReturnImmediatelyValue(builder);
    return res;
  } else if (Array.isArray(func) && func.length > 0) {
    return runHooksFrom(builder, func, 0, func.length, result);
  } else {
    return result;
  }
}

function runHooksFrom(
  builder: QueryBuilder,
  funcs: unknown[],
  start: number,
  end: number,
  result: unknown,
): unknown {
  for (let i = start; i < end; ++i) {
    const res = runHooks(builder, funcs[i], result);

    if (isPromise(res)) {
      return Promise.resolve(res).then((res) => runHooksFrom(builder, funcs, i + 1, end, res));
    }

    result = res;
  }

  return result;
}

function createModels(result: unknown, builder: QueryBuilder, readingRows = false): unknown {
  if (result === null || result === undefined) {
    return null;
  }

  if (builder.isInsert()) {
    // results are applied to input models in `InsertOperation.onAfter1` instead.
    return result;
  }

  const modelClass = builder.resultModelClass();

  // A result that isn't an object, like the count of a delete, has no rows.
  if (!readingRows && typeof result === 'object' && readsJsonStrings(modelClass)) {
    return readDatabaseRows(builder.unsafeKnex(), createModelsOfRows, result, builder);
  }

  if (Array.isArray(result)) {
    if (result.length > 1 && shouldBeConvertedToModel(result[0], modelClass)) {
      createModelsFromDatabaseRows(modelClass, result);
    } else if (result.length === 1 && shouldBeConvertedToModel(result[0], modelClass)) {
      // One row costs less through `fromDatabaseJson()` than the lookup of
      // the writer of its class.
      result[0] = modelClass.fromDatabaseJson(result[0]);
    }
  } else if (shouldBeConvertedToModel(result, modelClass)) {
    result = modelClass.fromDatabaseJson(result);
  }

  return result;
}

// `createModels()` for `readDatabaseRows()`, which calls it with the rows. One
// function for both keeps the queries that don't read JSON strings at a single
// call, as before 5.0 (`bench/count-functions.js`).
function createModelsOfRows(result: unknown, builder: QueryBuilder): unknown {
  return createModels(result, builder, true);
}

// `castTo(Object)` keeps the rows. They aren't always instances of this `Object`: Jest
// runs an app with an `Object` of its own, and the rows of the `sqlite3` driver have
// the one of Node.js.
function shouldBeConvertedToModel(obj: unknown, modelClass: ModelClass): boolean {
  return isObject(obj) && !(obj instanceof modelClass) && modelClass.isObjectionModelClass;
}

// A patch that sets each column to `column + amount` (or `-`), for
// `increment()` and `decrement()`. The amount is bound. A missing amount was
// bound as `undefined`, which knex rejects, and `null` set the column to NULL,
// so an amount must be a finite number, a BigInt, or a string of a decimal
// number, like the DECIMAL columns that MySQL drivers return as strings.
function patchCounters<T extends QueryBuilder>(
  builder: T,
  method: string,
  operator: '+' | '-',
  properties: string | Record<string, unknown>,
  amount: unknown,
): T {
  let amounts: Record<string, unknown>;

  if (typeof properties === 'string') {
    amounts = { [properties]: amount === undefined ? 1 : amount };
  } else if (isPlainObject(properties) && Object.keys(properties).length !== 0) {
    amounts = properties;
  } else {
    return builder.reject(
      new Error(
        `${method}() takes a property name and an amount, or an object of amounts, like ${method}({ a: 1, b: 2 })`,
      ),
    );
  }

  const modelClass = builder.modelClass();
  const patch: Record<string, unknown> = {};

  for (const property of Object.keys(amounts)) {
    const value = amounts[property];

    if (!isCounterAmount(value)) {
      return builder.reject(
        new Error(
          `${method}(): the amount of ${JSON.stringify(property)} must be a number, got ${describeAmount(value)}`,
        ),
      );
    }

    const columnName = modelClass.propertyNameToColumnName(property);
    patch[columnName] = raw(`?? ${operator} ?`, [columnName, value]);
  }

  return builder.patch(patch);
}

function isCounterAmount(value: unknown): boolean {
  return (
    (typeof value === 'number' && Number.isFinite(value)) ||
    typeof value === 'bigint' ||
    (typeof value === 'string' && /^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(value))
  );
}

function describeAmount(value: unknown): string {
  if (value === null) {
    return 'null';
  } else if (typeof value === 'number') {
    return String(value);
  } else if (typeof value === 'string') {
    return 'a string that is no decimal number';
  } else {
    return `a value of type ${typeof value}`;
  }
}

// The second and third arguments of `insert()`, `update()` and `patch()`.
function addReturning(
  builder: QueryBuilder,
  returning: unknown,
  options: object | undefined,
): void {
  if (returning === undefined || returning === null) {
    return;
  }

  if (options === undefined) {
    builder.returning(returning);
  } else {
    builder.returning(returning, options);
  }
}

function writeOperation<T extends QueryBuilder>(builder: T, cb: () => unknown): T {
  if (!builder.isFind()) {
    return builder.reject(
      new Error(
        'Double call to a write method. ' +
          'You can only call one of the write methods ' +
          '(insert, update, patch, delete, relate, unrelate, increment, decrement) ' +
          'and only once per query builder.',
      ),
    );
  }

  try {
    cb();
    return builder;
  } catch (err) {
    return builder.reject(err);
  }
}

function findOperationFactory(): Operation {
  return new FindOperation('find');
}

function insertOperationFactory(): Operation {
  return new InsertOperation('insert');
}

function updateOperationFactory(): Operation {
  return new UpdateOperation('update');
}

function patchOperationFactory(): Operation {
  return new UpdateOperation('patch', {
    modelOptions: { patch: true },
  });
}

// `updateMany()` and `patchMany()` update rows of the table by their ids, so
// they don't apply to `$query()` and relation queries, whose writes are filtered
// by the instance or the relation instead.
function updateManyOperation(
  builder: QueryBuilder,
  name: string,
  modelOptions: Record<string, unknown>,
  options: Record<string, unknown> | undefined,
): Operation {
  if (builder._patchOperationFactory !== patchOperationFactory) {
    throw new Error(
      `${name}() only works on a query of the table, like ${builder.modelClass().name}.query(), not on $query(), relation queries or a query with its own patch operation factory.`,
    );
  }

  checkOptions(`${name}()`, options, ['batchSize']);
  return new UpdateManyOperation(name, { modelOptions, opt: options });
}

function relateOperationFactory(): Operation {
  // A plain query has no relation: the relation queries replace this factory.
  return new RelateOperation('relate', {} as RelationOperationOptions);
}

function unrelateOperationFactory(): Operation {
  // A plain query has no relation: the relation queries replace this factory.
  return new UnrelateOperation('unrelate', {} as RelationOperationOptions);
}

function deleteOperationFactory(): Operation {
  return new DeleteOperation('delete');
}

export { QueryBuilder, copyHookConditions, hasConditions };
