import { isString } from '../utils/objectUtils';
import { isPromise } from '../utils/promiseUtils/isPromise';
import { HookBits } from './operations/QueryBuilderOperation';
import { forEachOperation } from './visitOperations';
import { createWhereGrouping } from './whereScopes';
import type { HookName } from './operations/QueryBuilderOperation';
import type { EagerOperation } from './operations/eager/EagerOperation';
import type { OnConnection } from './abortSignal';
import type { QueryBuilder } from './QueryBuilder';
import type { QueryBuilderContext } from './QueryBuilderContext';
import type {
  ActiveOperation,
  HookMethod,
  KnexLike,
  ModelClass,
  Operation,
  OperationCallback,
  OperationSelector,
  QueryBuilderOperationSupport,
  TableSource,
} from './QueryBuilderOperationSupport';
import type { RelationExpression } from './RelationExpression';
import type { FindOptions, KnexInstance } from './operations/types';
import type { WhereScope } from './whereScopes';

// Creates the operation that a write method (or a find query) adds. Called with the query
// as `this`, so not as a method of the fields: the type of `this` rejects that.
type OperationFactory = (this: QueryBuilder, builder: QueryBuilder) => Operation;

// What a walk of the operations found, for the version of the operations it
// was made for. Queries ask the same questions about their operations many
// times while they are built and executed.
interface OperationsSummary {
  version: number;
  // The `HookBits` of the hooks that any of the operations has.
  hooks: number;

  // The others stay as they are in the summary of a join builder.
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

// Takes one operation in, without its child operations. A walk takes them in
// in order. `isAdded` is for an operation added to a current summary, which
// may come before others in the order: returns false if the summary has to
// be made again by a walk instead.
type SummarizeOperation = (summary: OperationsSummary, op: Operation, isAdded: boolean) => boolean;

// A join builder has nothing else to know about its operations.
function summarizeHooks(summary: OperationsSummary, op: Operation): boolean {
  summary.hooks |= op.hookMask();
  return true;
}

// The fields of a query builder. They are in an object of their own because an app can have
// a query builder class for each model: V8 gives the objects of each class a layout of their
// own, and code that meets more than four layouts looks every field up again. With 60
// classes, a query took three times as long as with one. Every builder has the same class of
// fields, so only the lookup of `$$fields` is slow. The methods that each query calls many
// times are here too, for the same reason.
class QueryFields {
  declare modelClass: ModelClass;
  declare operations: Operation[];
  // Goes up on every change of the operations or their child operations.
  declare operationsVersion: number;
  declare operationsSummary: OperationsSummary | null;
  declare summarizeOperation: SummarizeOperation;
  // A `QueryBuilderContextBase` in a join builder, which has no hooks.
  declare context: QueryBuilderContext;
  declare parentQuery: QueryBuilderOperationSupport | null;
  declare isPartialQuery: boolean;
  // The read replica that `execute()` chose for this query, see `replicas.ts`.
  declare replicaKnex: KnexInstance | null;
  declare activeOperations: ActiveOperation[];
  declare whereScope: WhereScope | null;
  // The operations that the `onBuild` hooks of the context added when the
  // query was built, which `toFindQuery()` leaves out, or `null`.
  declare contextOperations: Set<Operation> | null;
  // Whether the class of the builder has its own version of one of the methods
  // that `queryMethods.ts` calls.
  declare hasOwnMethods: boolean;

  // The others are those of a `QueryBuilder`, which a join builder doesn't use.
  declare resultModelClass: ModelClass | null;
  declare explicitRejectValue: unknown;
  declare explicitResolveValue: unknown;
  // What an operation does on the connection of the query just before it runs.
  // Set while the query executes, so clones don't get it.
  declare onConnection: OnConnection | null;
  declare modifiers: Record<string, unknown>;

  declare allowedGraphExpression: RelationExpression | null;
  declare findOperationOptions: FindOptions;
  declare relatedQueryFor: unknown;
  declare isRelatedQuery: boolean;
  // An error in how the query was made, like `for()` on a query that isn't a
  // static `relatedQuery()`, or `deleteById(undefined)`. Thrown when the query
  // is executed or built, before any hook runs.
  declare forError: Error | null;

  // `QueryBuilder.init()` sets the factories.
  declare findOperationFactory: OperationFactory;
  declare insertOperationFactory: OperationFactory;
  declare updateOperationFactory: OperationFactory;
  declare patchOperationFactory: OperationFactory;
  declare relateOperationFactory: OperationFactory;
  declare unrelateOperationFactory: OperationFactory;
  declare deleteOperationFactory: OperationFactory;
  // Whether a factory was set with the public `*OperationFactory()` methods,
  // see `markCustomFactoryOperation()`.
  declare customOperationFactories: boolean;

  constructor(modelClass: ModelClass) {
    this.modelClass = modelClass;
    this.operations = [];
    this.operationsVersion = 0;
    this.operationsSummary = null;
    this.summarizeOperation = summarizeHooks;
    this.context = null!;
    this.parentQuery = null;
    this.isPartialQuery = false;
    this.replicaKnex = null;
    this.activeOperations = [];
    this.whereScope = null;
    this.contextOperations = null;
    this.hasOwnMethods = false;

    this.resultModelClass = null;
    this.explicitRejectValue = null;
    this.explicitResolveValue = null;
    this.onConnection = null;
    this.modifiers = {};

    this.allowedGraphExpression = null;
    this.findOperationOptions = null!;
    this.relatedQueryFor = null;
    this.isRelatedQuery = false;
    this.forError = null;

    this.findOperationFactory = null!;
    this.insertOperationFactory = null!;
    this.updateOperationFactory = null!;
    this.patchOperationFactory = null!;
    this.relateOperationFactory = null!;
    this.unrelateOperationFactory = null!;
    this.deleteOperationFactory = null!;
    this.customOperationFactories = false;
  }

  // Null if neither the query nor its model class has a knex instance.
  knex(): KnexInstance | null {
    return this.context.knex || this.replicaKnex || this.modelClass.knex() || null;
  }

  tableNameFor(modelClassOrTableName: TableSource): string {
    const tableName = getTableName(modelClassOrTableName);
    const { tableMap } = this.context;
    return (tableMap && tableMap.get(tableName)) || tableName;
  }

  aliasFor(modelClassOrTableName: TableSource): string | null {
    const { aliasMap } = this.context;
    return (aliasMap && aliasMap.get(getTableName(modelClassOrTableName))) || null;
  }

  tableRefFor(modelClassOrTableName: TableSource): string {
    return this.aliasFor(modelClassOrTableName) || this.tableNameFor(modelClassOrTableName);
  }

  // The summary of the operations, made by one walk of them whenever they
  // have changed.
  summary(): OperationsSummary {
    const summary = this.operationsSummary;

    if (summary !== null && summary.version === this.operationsVersion) {
      return summary;
    }

    return this.makeSummary();
  }

  makeSummary(): OperationsSummary {
    const summary: OperationsSummary = {
      version: this.operationsVersion,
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

    this.forEachOperation(true, (op) => {
      this.summarizeOperation(summary, op, false);
    });

    this.operationsSummary = summary;
    return summary;
  }

  forEachOperation(
    operationSelector: OperationSelector,
    callback: OperationCallback,
    match = true,
  ): void {
    forEachOperation(this.operations, operationSelector, callback, match);
  }

  // The child operations that an earlier call of the hook added are removed
  // before it's called again.
  removeChildOperationsByHookName(operation: Operation, hookName: HookName): void {
    const count = operation.childOperations.length;

    if (count !== 0) {
      operation.removeChildOperationsByHookName(hookName);

      if (operation.childOperations.length !== count) {
        this.operationsVersion++;
      }
    }
  }

  // Returns whatever the hook returns.
  callOperationMethod(operation: Operation, hookName: HookName, args: unknown[]): unknown {
    const { activeOperations } = this;

    try {
      this.removeChildOperationsByHookName(operation, hookName);

      activeOperations.push({
        operation,
        hookName,
      });

      return (operation[hookName] as HookMethod)(...args);
    } finally {
      activeOperations.pop();
    }
  }

  // Calls a hook that may or may not be async. Returns the hook's value as is
  // when it isn't a promise, so sync hooks cost no promise or microtask. The
  // operation stays active until a returned promise settles, as with
  // `callAsyncOperationMethod()`.
  callMaybeAsyncOperationMethod(
    operation: Operation,
    hookName: HookName,
    args: unknown[],
  ): unknown {
    this.removeChildOperationsByHookName(operation, hookName);

    const { activeOperations } = this;
    activeOperations.push({
      operation,
      hookName,
    });

    let result: unknown;

    try {
      result = (operation[hookName] as HookMethod)(...args);
    } catch (err) {
      activeOperations.pop();
      throw err;
    }

    if (isPromise(result)) {
      return Promise.resolve(result).then(
        (value) => {
          activeOperations.pop();
          return value;
        },
        (err: unknown) => {
          activeOperations.pop();
          throw err;
        },
      );
    }

    activeOperations.pop();
    return result;
  }

  addOperation(
    builder: QueryBuilderOperationSupport,
    arrayMethod: 'push' | 'unshift',
    operation: Operation,
    args?: unknown[],
  ): void {
    const shouldAdd = this.callOperationMethod(operation, 'onAdd', [builder, args]);

    if (shouldAdd) {
      if (this.whereScope !== null && operation.whereScope === null) {
        operation.whereScope = this.whereScope;
      }

      if (this.activeOperations.length) {
        const { operation: parentOperation, hookName } = this.activeOperations.at(-1)!;
        parentOperation.addChildOperation(hookName, operation);
      } else {
        this.operations[arrayMethod](operation);
      }

      // A new operation has no child operations yet, so a current summary
      // only needs to take it in.
      const summary = this.operationsSummary;
      const isCurrent = summary !== null && summary.version === this.operationsVersion;

      this.operationsVersion++;

      if (isCurrent && this.summarizeOperation(summary, operation, true)) {
        summary.version = this.operationsVersion;
      }
    }
  }

  // Calls `add`, and puts the operations that it adds after all the others. An operation
  // that a hook adds is a child of the hook's operation otherwise, and is built in its
  // place: with `page().orderBy('name')`, a sort that `page()` adds came before the name.
  addLast(add: () => void): void {
    const { activeOperations } = this;
    this.activeOperations = [];

    try {
      add();
    } finally {
      this.activeOperations = activeOperations;
    }
  }

  executeOnBuild(builder: QueryBuilderOperationSupport): void {
    if ((this.summary().hooks & HookBits.onBuild) === 0) {
      return;
    }

    this.executeOnBuildOf(builder, this.operations);
  }

  // Calls the `onBuild()` hooks of `operations` and their children. A hook can
  // remove operations, like one calling `clearSelect()`, also the current one
  // or the ones before it, and going on by index would then skip the next
  // operation, like the one of `findById()`, whose where clause a patch lost.
  // After a hook, the walk continues after the current operation's new
  // position, or at the operation that took its place. Operations that a hook
  // adds after the current one are called too, as before.
  executeOnBuildOf(builder: QueryBuilderOperationSupport, operations: Operation[]): void {
    for (let i = 0; i < operations.length; ++i) {
      const op = operations[i];

      if ((op.hookMask() & HookBits.onBuild) !== 0) {
        this.callOperationMethod(op, 'onBuild', [builder]);

        if (operations[i] !== op) {
          const index = operations.indexOf(op);

          if (index === -1) {
            // Removed, with its children: call the operation in its place next.
            --i;
            continue;
          }

          i = index;
        }
      }

      if (op.childOperations.length !== 0) {
        this.executeOnBuildOf(builder, op.childOperations);
      }
    }
  }

  // Where clauses are only grouped when some have a where scope, and it takes
  // two where operations to have two scopes.
  needsWhereGrouping(): boolean {
    const summary = this.summary();
    return summary.hasScopedWhereOperation && summary.whereOperationCount > 1;
  }

  executeOnBuildKnex(builder: QueryBuilderOperationSupport, knexBuilder: KnexLike): KnexLike {
    const whereGrouping = this.needsWhereGrouping() ? createWhereGrouping(builder) : null;

    this.forEachOperation(true, (op) => {
      if (whereGrouping !== null && whereGrouping.isGrouped(op)) {
        knexBuilder = whereGrouping.build(op, knexBuilder);
      } else if ((op.hookMask() & HookBits.onBuildKnex) !== 0) {
        const newKnexBuilder = this.callOperationMethod(op, 'onBuildKnex', [knexBuilder, builder]);
        // Default to the input knex builder for backwards compatibility
        // with QueryBuilder.onBuildKnex hooks.
        knexBuilder = newKnexBuilder || knexBuilder;
      }
    });

    return knexBuilder;
  }
}

function getTableName(modelClassOrTableName: TableSource): string {
  if (isString(modelClassOrTableName)) {
    return modelClassOrTableName as string;
  } else {
    return (modelClassOrTableName as ModelClass).getTableName();
  }
}

export { QueryFields, getTableName };
export type { OperationFactory, OperationsSummary };
