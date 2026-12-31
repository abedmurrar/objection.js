import type { OnConnection } from './abortSignal';
import type { QueryBuilder } from './QueryBuilder';
import type { QueryBuilderContext } from './QueryBuilderContext';
import type {
  ActiveOperation,
  ModelClass,
  Operation,
  OperationsSummary,
  QueryBuilderOperationSupport,
} from './QueryBuilderOperationSupport';
import type { RelationExpression } from './RelationExpression';
import type { FindOptions, KnexInstance } from './operations/types';
import type { WhereScope } from './whereScopes';

// Creates the operation that a write method (or a find query) adds. Called with the query
// as `this`, so not as a method of the fields: the type of `this` rejects that.
type OperationFactory = (this: QueryBuilder, builder: QueryBuilder) => Operation;

// The fields of a query builder. They are in an object of their own because an app can have
// a query builder class for each model: V8 gives the objects of each class a layout of their
// own, and code that meets more than four layouts looks every field up again. With 60
// classes, a query took three times as long as with one. Every builder has the same class of
// fields, so only the lookup of `$$fields` is slow.
class QueryFields {
  declare modelClass: ModelClass;
  declare operations: Operation[];
  // Goes up on every change of the operations or their child operations.
  declare operationsVersion: number;
  declare operationsSummary: OperationsSummary | null;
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
    this.context = null!;
    this.parentQuery = null;
    this.isPartialQuery = false;
    this.replicaKnex = null;
    this.activeOperations = [];
    this.whereScope = null;
    this.contextOperations = null;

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
}

export { QueryFields };
export type { OperationFactory };
