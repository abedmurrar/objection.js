import { isString, mergeMaps } from '../utils/objectUtils';
import { QueryBuilderContextBase } from './QueryBuilderContextBase';
import type { QueryBuilderContext } from './QueryBuilderContext';
import { QueryFields, getTableName } from './QueryFields';
import type { OperationsSummary } from './QueryFields';
import { QueryBuilderUserContext } from './QueryBuilderUserContext';
import { effectiveWhereScope, WhereSelector } from './whereScopes';
import { tableMapOfRelations } from './withNames';
import type { QueryBuilderOperation, HookName } from './operations/QueryBuilderOperation';
import type { QueryBuilder } from './QueryBuilder';
import type {
  KnexBuilder,
  KnexInstance,
  ModelClass as OperationModelClass,
  OperationClass,
} from './operations/types';

// A knex query builder (or join clause). Operations call whatever knex method
// they are named after, so knex builders are used dynamically.
type KnexLike = KnexBuilder;

// A model class. The model classes are user-defined subclasses of `Model`,
// with static members of their own, which are dynamic.
interface ModelClass extends OperationModelClass {
  [key: string]: any;
}

// A query builder operation.
type Operation = QueryBuilderOperation;

// A model class or a table name. Only the table name of a model class is used.
type TableSource = { getTableName(): string } | string;

// An operation hook, called with the arguments the builder passes.
type HookMethod = (...args: unknown[]) => unknown;

// `true` (every operation), a regex or a string that is matched against the
// operation name, an operation class, or a predicate.
type OperationSelector = true | RegExp | string | OperationClass | ((op: Operation) => unknown);

// Returning false stops the walk.
type OperationCallback = (op: Operation) => boolean | void;

interface ActiveOperation {
  operation: Operation;
  hookName: HookName;
}

const SelectSelector =
  /^(select|columns|column|distinct|count|countDistinct|min|max|sum|sumDistinct|avg|avgDistinct)$/;
const OrderBySelector = /orderBy/;
// The `joinRelated()` family are operations named `joinRelation`,
// `leftJoinRelation`, and so on.
const JoinSelector = /(join|joinRaw|joinRelation|joinLateral)$/i;
const FromSelector = /^(from|fromRaw|into|table)$/;
const HavingSelector = /^(having|orHaving|andHaving)/;
const GroupBySelector = /^groupBy/;

// knex's names of the parts of a query, for `clear()`, which takes them as
// knex does: `clear('order')` removes `orderBy()` and `orderByRaw()`. Other
// names select the operations of that name, like `clear('orderBy')`.
const KnexStatementSelectors = new Map<string, RegExp>([
  ['with', /^with(Wrapped|Recursive|Materialized|NotMaterialized)?$/],
  ['select', SelectSelector],
  ['columns', SelectSelector],
  ['hintComments', /^hintComment$/],
  ['where', WhereSelector],
  ['union', /^(union|unionAll|intersect|except)$/],
  ['join', JoinSelector],
  ['group', GroupBySelector],
  ['order', OrderBySelector],
  ['having', HavingSelector],
]);

class QueryBuilderOperationSupport {
  declare $$fields: QueryFields;

  constructor(...args: [modelClass: ModelClass]) {
    (this.constructor as typeof QueryBuilderOperationSupport).init(this, ...args);
  }

  // `skipContext` is for clones, which get the context of the original.
  static init(
    self: QueryBuilderOperationSupport,
    modelClass: ModelClass,
    skipContext = false,
  ): void {
    self.$$fields = new QueryFields(modelClass);

    if (!skipContext) {
      self.$$fields.context = new this.QueryBuilderContext(self) as QueryBuilderContext;
    }
  }

  static forClass<T>(this: new (modelClass: ModelClass) => T, modelClass: ModelClass): T {
    return new this(modelClass);
  }

  static get QueryBuilderContext(): typeof QueryBuilderContextBase {
    return QueryBuilderContextBase;
  }

  static get QueryBuilderUserContext(): typeof QueryBuilderUserContext {
    return QueryBuilderUserContext;
  }

  static get SelectSelector(): RegExp {
    return SelectSelector;
  }

  static get WhereSelector(): RegExp {
    return WhereSelector;
  }

  static get JoinSelector(): RegExp {
    return JoinSelector;
  }

  static get FromSelector(): RegExp {
    return FromSelector;
  }

  modelClass(): ModelClass {
    return this.$$fields.modelClass;
  }

  context(): QueryBuilderUserContext;
  context(obj: object): this;
  context(obj?: object): QueryBuilderUserContext | this {
    const ctx = this.$$fields.context;

    if (arguments.length === 0) {
      return ctx.userContext;
    } else {
      ctx.userContext = ctx.userContext.newMerge(this, obj!);
      return this;
    }
  }

  clearContext(): this {
    const ctx = this.$$fields.context;
    ctx.userContext = new (
      this.constructor as typeof QueryBuilderOperationSupport
    ).QueryBuilderUserContext(this);
    return this;
  }

  internalContext(): QueryBuilderContext;
  internalContext(ctx: QueryBuilderContext): this;
  internalContext(ctx?: QueryBuilderContext): QueryBuilderContext | this {
    if (arguments.length === 0) {
      return this.$$fields.context;
    } else {
      this.$$fields.context = ctx!;
      return this;
    }
  }

  internalOptions(): QueryBuilderContext['options'];
  internalOptions(opt: Partial<QueryBuilderContext['options']>): this;
  internalOptions(
    opt?: Partial<QueryBuilderContext['options']>,
  ): QueryBuilderContext['options'] | this {
    if (arguments.length === 0) {
      return this.$$fields.context.options;
    } else {
      const oldOpt = this.$$fields.context.options;
      this.$$fields.context.options = Object.assign(oldOpt, opt);
      return this;
    }
  }

  isPartial(): boolean;
  isPartial(isPartial: boolean): this;
  isPartial(isPartial?: boolean): boolean | this {
    if (arguments.length === 0) {
      return this.$$fields.isPartialQuery;
    } else {
      this.$$fields.isPartialQuery = isPartial!;
      return this;
    }
  }

  isInternal(): boolean {
    return this.internalOptions().isInternalQuery;
  }

  tableNameFor(modelClassOrTableName: TableSource): string;
  tableNameFor(modelClassOrTableName: TableSource, newTableName: string): this;
  tableNameFor(modelClassOrTableName: TableSource, newTableName?: string): string | this;
  tableNameFor(modelClassOrTableName: TableSource, newTableName?: string): string | this {
    const fields = this.$$fields;

    if (isString(newTableName)) {
      const ctx = fields.context;
      // A copy, as the clones of the query share the map.
      ctx.tableMap = new Map(ctx.tableMap).set(getTableName(modelClassOrTableName), newTableName!);
      return this;
    } else {
      return fields.tableNameFor(modelClassOrTableName);
    }
  }

  aliasFor(modelClassOrTableName: TableSource): string | null;
  aliasFor(modelClassOrTableName: TableSource, alias: string): this;
  aliasFor(modelClassOrTableName: TableSource, alias?: string): string | null | this;
  aliasFor(modelClassOrTableName: TableSource, alias?: string): string | null | this {
    const fields = this.$$fields;

    if (isString(alias)) {
      const ctx = fields.context;
      ctx.aliasMap = new Map(ctx.aliasMap).set(getTableName(modelClassOrTableName), alias!);
      return this;
    } else {
      return fields.aliasFor(modelClassOrTableName);
    }
  }

  tableRefFor(modelClassOrTableName: TableSource): string {
    return this.aliasFor(modelClassOrTableName) || this.tableNameFor(modelClassOrTableName);
  }

  // The query shares the context of `query`, so what it sets, like a schema, is set
  // for `query` and for the other queries that `query` starts too. With `fork` it
  // gets a copy: each query that a modifier of the user gets needs one.
  childQueryOf(
    query: QueryBuilderOperationSupport | null | undefined,
    { fork, isInternalQuery }: { fork?: boolean; isInternalQuery?: boolean } = {},
  ): this {
    if (query) {
      const { userContext } = this.internalContext();
      let ctx = query.internalContext();

      if (fork) {
        ctx = ctx.clone();

        if (ctx.tableMap !== null) {
          ctx.tableMap = tableMapOfRelations(query, ctx.tableMap);
        }
      }

      if (isInternalQuery) {
        ctx.options.isInternalQuery = true;
      }

      // The settings of this query reach the queries it starts too.
      if (this.internalContext().knexSettings) {
        ctx.knexSettings = true;
      }

      this.$$fields.parentQuery = query;
      this.internalContext(ctx);

      // The queries share the object of the user context, unless this one has values
      // of its own.
      if (Object.keys(userContext).length !== 0) {
        this.context(userContext);
      }

      // Use the parent's knex if there was no knex in `ctx`.
      if (this.unsafeKnex() === null) {
        this.knex(query.unsafeKnex());
      } else if (fork && this.unsafeKnex() !== query.unsafeKnex()) {
        // The model of this query is bound to another database.
        ctx.userContext = ctx.userContext.copyFor(this);
      }
    }

    return this;
  }

  subqueryOf(query: QueryBuilderOperationSupport | null | undefined): this {
    if (query) {
      if (this.$$fields.isPartialQuery) {
        // Merge alias and table name maps for "partial" subqueries.
        const ctx = this.internalContext();

        ctx.aliasMap = mergeMaps(query.internalContext().aliasMap, ctx.aliasMap);
        ctx.tableMap = mergeMaps(query.internalContext().tableMap, ctx.tableMap);
        // A callback is a part of the query, so a modifier in it reads the
        // context of the query.
        ctx.userContext = query.internalContext().userContext;
      }

      this.$$fields.parentQuery = query;

      if (this.unsafeKnex() === null) {
        this.knex(query.unsafeKnex());
      }
    }

    return this;
  }

  parentQuery(): QueryBuilderOperationSupport | null {
    return this.$$fields.parentQuery;
  }

  knex(): KnexInstance;
  knex(knex: KnexInstance | null | undefined): this;
  knex(...args: [knex?: KnexInstance | null]): KnexInstance | this {
    if (args.length === 0) {
      const knex = this.unsafeKnex();

      if (!knex) {
        throw new Error(
          `no database connection available for a query. You need to bind the model class or the query to a knex instance.`,
        );
      }

      return knex;
    } else {
      this.$$fields.context.setKnex(this, args[0]);
      return this;
    }
  }

  unsafeKnex(): KnexInstance | null {
    return this.$$fields.knex();
  }

  clear(operationSelector: OperationSelector): this {
    const operationsToRemove = new Set<Operation>();

    if (isString(operationSelector)) {
      operationSelector = KnexStatementSelectors.get(operationSelector) ?? operationSelector;
    }

    this.forEachOperation(operationSelector, (op) => {
      // If an ancestor operation has already been removed,
      // there's no need to remove the children anymore.
      if (!op.isAncestorInSet(operationsToRemove)) {
        operationsToRemove.add(op);
      }
    });

    for (const op of operationsToRemove) {
      this.removeOperation(op);
    }

    return this;
  }

  toFindQuery(): this {
    const findQuery = this.clone();
    const contextOperations = this.$$fields.contextOperations;

    if (contextOperations !== null) {
      // The `onBuild` hooks of the context add their operations again when
      // the find query is built, so they'd be there twice, like a join. The
      // clone has the operations in the same order.
      findQuery.$$fields.operations = findQuery.$$fields.operations.filter(
        (_, index) => !contextOperations.has(this.$$fields.operations[index]),
      );
    }

    const operationsToReplace: Array<{ op: Operation; findOp: Operation }> = [];
    const operationsToRemove: Operation[] = [];

    findQuery.forEachOperation(
      (op) => op.hasToFindOperation(),
      (op) => {
        // Only `QueryBuilder`s are turned into find queries.
        const findOp = op.toFindOperation(findQuery as unknown as QueryBuilder);

        if (!findOp) {
          operationsToRemove.push(op);
        } else {
          operationsToReplace.push({ op, findOp });
        }
      },
    );

    for (const op of operationsToRemove) {
      findQuery.removeOperation(op);
    }

    for (const { op, findOp } of operationsToReplace) {
      findQuery.replaceOperation(op, findOp);
    }

    return findQuery;
  }

  clearSelect(): this {
    return this.clear(SelectSelector);
  }

  clearWhere(): this {
    return this.clear(WhereSelector);
  }

  clearOrder(): this {
    return this.clear(OrderBySelector);
  }

  copyFrom(queryBuilder: QueryBuilderOperationSupport, operationSelector: OperationSelector): this {
    const operationsToAdd = new Set<Operation>();

    queryBuilder.forEachOperation(operationSelector, (op) => {
      // If an ancestor operation has already been added,
      // there is no need to add
      if (!op.isAncestorInSet(operationsToAdd)) {
        operationsToAdd.add(op);
      }
    });

    for (const op of operationsToAdd) {
      const opClone = op.clone();

      // The scope may come from a parent operation that is not copied.
      opClone.whereScope = effectiveWhereScope(op);

      // We may be moving nested operations to the root. Clear
      // any links to the parent operations.
      opClone.parentOperation = null;
      opClone.adderHookName = null;

      // We don't use `addOperation` here because we don't what to
      // call `onAdd` or add these operations as child operations.
      this.$$fields.operations.push(opClone);
    }

    this.$$fields.operationsVersion++;

    return this;
  }

  has(operationSelector: OperationSelector): boolean {
    return !!this.findOperation(operationSelector);
  }

  forEachOperation(
    operationSelector: OperationSelector,
    callback: OperationCallback,
    match = true,
  ): this {
    this.$$fields.forEachOperation(operationSelector, callback, match);

    return this;
  }

  findOperation<T extends Operation>(
    operationSelector: abstract new (...args: any[]) => T,
  ): T | null;
  findOperation(operationSelector: OperationSelector): Operation | null;
  findOperation(operationSelector: OperationSelector): Operation | null {
    let op: Operation | null = null;

    this.forEachOperation(operationSelector, (it) => {
      op = it;
      return false;
    });

    return op;
  }

  everyOperation(operationSelector: OperationSelector): boolean {
    let every = true;

    this.forEachOperation(
      operationSelector,
      () => {
        every = false;
        return false;
      },
      false,
    );

    return every;
  }

  removeChildOperationsByHookName(operation: Operation, hookName: HookName): void {
    this.$$fields.removeChildOperationsByHookName(operation, hookName);
  }

  operationsSummary(): OperationsSummary {
    return this.$$fields.summary();
  }

  callOperationMethod(operation: Operation, hookName: HookName, args: unknown[]): unknown {
    return this.$$fields.callOperationMethod(operation, hookName, args);
  }

  callMaybeAsyncOperationMethod(
    operation: Operation,
    hookName: HookName,
    args: unknown[],
  ): unknown {
    return this.$$fields.callMaybeAsyncOperationMethod(operation, hookName, args);
  }

  // Returns whatever the hook returns.
  async callAsyncOperationMethod(
    operation: Operation,
    hookName: HookName,
    args: unknown[],
  ): Promise<unknown> {
    this.removeChildOperationsByHookName(operation, hookName);

    this.$$fields.activeOperations.push({
      operation,
      hookName,
    });

    try {
      return await (operation[hookName] as HookMethod)(...args);
    } finally {
      this.$$fields.activeOperations.pop();
    }
  }

  addOperation(operation: Operation, args?: unknown[]): this {
    this.$$fields.addOperation(this, 'push', operation, args);
    return this;
  }

  addOperationToFront(operation: Operation, args?: unknown[]): this {
    this.$$fields.addOperation(this, 'unshift', operation, args);
    return this;
  }

  removeOperation(operation: Operation): this {
    this.$$fields.operationsVersion++;

    if (operation.parentOperation) {
      operation.parentOperation.removeChildOperation(operation);
    } else {
      const index = this.$$fields.operations.indexOf(operation);

      if (index !== -1) {
        this.$$fields.operations.splice(index, 1);
      }
    }

    return this;
  }

  replaceOperation(operation: Operation, newOperation: Operation): this {
    this.$$fields.operationsVersion++;

    if (operation.parentOperation) {
      operation.parentOperation.replaceChildOperation(operation, newOperation);
    } else {
      const index = this.$$fields.operations.indexOf(operation);

      if (index !== -1) {
        this.$$fields.operations[index] = newOperation;
      }
    }

    return this;
  }

  clone(): this {
    return this.baseCloneInto(
      new (this.constructor as new (knex: KnexInstance | null) => this)(this.unsafeKnex()),
    );
  }

  baseCloneInto<T extends QueryBuilderOperationSupport>(builder: T): T {
    const from = this.$$fields;
    const to = builder.$$fields;

    to.modelClass = from.modelClass;
    to.operations = from.operations.map((it) => it.clone());
    to.operationsVersion++;
    to.context = from.context.clone();
    to.parentQuery = from.parentQuery;
    to.isPartialQuery = from.isPartialQuery;
    to.replicaKnex = from.replicaKnex;

    // Don't copy the active operation stack. We never continue (nor can we)
    // a query from the exact mid-hook-call state.
    to.activeOperations = [];

    return builder;
  }

  toKnexQuery(knexBuilder: KnexLike = this.knex().queryBuilder()): KnexLike {
    this.executeOnBuild();
    return this.executeOnBuildKnex(knexBuilder);
  }

  executeOnBuild(): void {
    this.$$fields.executeOnBuild(this);
  }

  executeOnBuildKnex(knexBuilder: KnexLike): KnexLike {
    return this.$$fields.executeOnBuildKnex(this, knexBuilder);
  }

  toString(): string {
    return this.toKnexQuery().toString();
  }
}

// Plugins of objection 3 can read the fields where they were, like `builder._context`.
for (const name of Object.keys(new QueryFields(null!)) as (keyof QueryFields)[]) {
  Object.defineProperty(QueryBuilderOperationSupport.prototype, `_${name}`, {
    configurable: true,
    get(this: QueryBuilderOperationSupport) {
      return this.$$fields[name];
    },
    set(this: QueryBuilderOperationSupport, value: never) {
      this.$$fields[name] = value;
    },
  });
}

export { QueryBuilderOperationSupport, HavingSelector, GroupBySelector };
export type {
  ActiveOperation,
  HookMethod,
  TableSource,
  KnexLike,
  ModelClass,
  Operation,
  OperationClass,
  OperationSelector,
  OperationCallback,
};
