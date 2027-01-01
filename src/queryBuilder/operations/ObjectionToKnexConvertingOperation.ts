import { QueryBuilderOperation } from './QueryBuilderOperation';
import { isPlainObject, isObject, isFunction, once } from '../../utils/objectUtils';
import { isKnexQueryBuilder, isKnexJoinBuilder } from '../../utils/knexUtils';
import { hasModelMarker, hasQueryBuilderMarker } from '../../utils/markers';
import { limitedInSubquery } from '../transformations/derivedTable';
import { toKnexSubquery } from '../transformations/toKnexSubquery';
import { isModelClass } from '../../utils/resolveModel';
import { buildArg } from '../../utils/buildUtils';
import type { QueryBuilderBase } from '../QueryBuilderBase';
import type {
  KnexBuilder,
  ModelClass,
  OperationOptions,
  QueryBuilder,
  QueryBuilderClass,
} from './types';

// `JoinBuilder` requires this file, so it's required lazily.
const getJoinBuilder: () => QueryBuilderClass = once(() => require('../JoinBuilder').JoinBuilder);

// An objection value that converts itself to a knex raw, like a `RawBuilder`.
interface ToKnexRaw {
  toKnexRaw(builder: QueryBuilder): unknown;
}

// An objection query builder base, like a `QueryBuilder` or a `JoinBuilder`.
type ObjectionQueryBuilderBase = QueryBuilderBase;

// A function passed as an argument, like a `where` callback. It may return a
// value or nothing (`unknown` doesn't allow a function to return nothing on
// some code paths).
type ArgumentFunctionResult = {} | null | void;
type ArgumentFunction = (this: unknown, ...args: unknown[]) => ArgumentFunctionResult;

// An abstract operation base class that converts all arguments from objection types
// to knex types. For example objection query builders are converted into knex query
// builders and objection RawBuilder instances are converted into knex Raw instances.
class ObjectionToKnexConvertingOperation extends QueryBuilderOperation {
  declare args: unknown[] | null;

  constructor(name: string | null, opt?: OperationOptions) {
    super(name, opt);
    this.args = null;
  }

  // The arguments converted for knex. `any`: they are arbitrary user values
  // that the subclasses pass on to knex.
  getKnexArgs(builder: QueryBuilder): any[] {
    return convertArgs(this.name, builder, this.args as unknown[]);
  }

  onAdd(_builder: QueryBuilder, args: ArrayLike<unknown>): boolean {
    this.args = Array.from(args);
    assertNoUndefinedArgs(this.name, this.args);
    return true;
  }

  clone(): this {
    const clone = super.clone();
    clone.args = this.args;
    return clone;
  }
}

// An undefined argument is a mistake, like an unset variable: leaving the
// condition out would match more rows than meant.
function assertNoUndefinedArgs(opName: string | null, args: unknown[]): void {
  for (let i = 0, l = args.length; i < l; ++i) {
    if (isUndefined(args[i])) {
      throw new Error(`undefined passed as argument #${i} for '${opName}' operation`);
    }
  }
}

// The operations whose first argument is a column, which can be a subquery,
// like `where(Movie.relatedQuery('reviews').count(), '>', 2)`.
const ColumnFirstOperations = new Set([
  'where',
  'andWhere',
  'orWhere',
  'whereNot',
  'andWhereNot',
  'orWhereNot',
  'having',
  'orHaving',
  'andHaving',
]);

// The operations whose second argument can be the subquery of an `in`, like
// `whereIn`, `orWhereNotIn`, `havingIn`, `onIn` and `whereInComposite`.
const InOperation = /In(Composite)?$/;

function convertArgs(opName: string | null, builder: QueryBuilder, args: unknown[]): unknown[] {
  return args.map((arg, i) => {
    if (hasToKnexRawMethod(arg)) {
      return convertToKnexRaw(arg, builder);
    } else if (isObjectionQueryBuilderBase(arg)) {
      const isIn = i === 1 && InOperation.test(opName as string);
      const limited = isIn ? limitedInSubquery(arg as QueryBuilder, builder) : null;
      return (
        limited ?? subqueryAsColumn(opName, builder, args, i, convertQueryBuilderBase(arg, builder))
      );
    } else if (isArray(arg)) {
      return convertArray(arg, builder, i, opName);
    } else if (isModelClass(arg)) {
      // Model classes can be used in place of their table names, for example
      // `join(Pet, ...)`. They are functions, so this check must come first.
      return (arg as ModelClass).getTableName();
    } else if (isFunction(arg)) {
      return convertFunction(arg as ArgumentFunction, builder);
    } else if (isModel(arg)) {
      return convertModel(arg as { $toDatabaseJson(): unknown });
    } else if (isPlainObject(arg)) {
      return convertPlainObject(arg, builder, i, opName);
    } else if (i === 0 && typeof arg === 'object' && arg !== null && isKnexQueryBuilder(arg)) {
      return subqueryAsColumn(opName, builder, args, i, arg);
    } else {
      return arg;
    }
  });
}

// knex takes a query builder in the column of `where()` for a callback, and
// recursed until the stack overflowed, and `having()` compiled it without
// parentheses (knex#3490). As a binding of a raw, knex compiles it in
// parentheses, with the subquery's bindings as parameters.
function subqueryAsColumn(
  opName: string | null,
  builder: QueryBuilder,
  args: unknown[],
  i: number,
  subquery: unknown,
): unknown {
  if (i === 0 && args.length >= 2 && ColumnFirstOperations.has(opName as string)) {
    return builder.knex().raw('?', [subquery as KnexBuilder]);
  }

  return subquery;
}

function isUndefined(item: unknown): item is undefined {
  return item === undefined;
}

function hasToKnexRawMethod(item: unknown): item is ToKnexRaw {
  return isObject(item) && isFunction((item as Partial<ToKnexRaw>).toKnexRaw);
}

function convertToKnexRaw(item: ToKnexRaw, builder: QueryBuilder): unknown {
  return item.toKnexRaw(builder);
}

function isObjectionQueryBuilderBase(item: unknown): item is ObjectionQueryBuilderBase {
  return isObject(item) && hasQueryBuilderMarker(item);
}

function convertQueryBuilderBase(
  item: ObjectionQueryBuilderBase,
  builder: QueryBuilder,
): KnexBuilder {
  return toKnexSubquery(item as QueryBuilder, builder);
}

function isArray(item: unknown): item is unknown[] {
  return Array.isArray(item);
}

function convertArray(
  arr: unknown[],
  builder: QueryBuilder,
  i: number,
  opName: string | null,
): unknown[] {
  return arr.map((item) => {
    if (item === undefined) {
      throw new Error(`undefined passed as an item in argument #${i} for '${opName}' operation`);
    } else if (opName === 'orderBy' && typeof item !== 'string') {
      return convertOrderItem(item, builder, i, opName);
    } else if (hasToKnexRawMethod(item)) {
      return convertToKnexRaw(item, builder);
    } else if (isObjectionQueryBuilderBase(item)) {
      return convertQueryBuilderBase(item, builder);
    } else if (isModelClass(item)) {
      return (item as ModelClass).getTableName();
    } else if (isArray(item) && i === 1 && InOperation.test(opName as string)) {
      return convertCompositeValue(item, builder);
    } else {
      return item;
    }
  });
}

// An item of `orderBy([...])`. knex only reads `{ column, order, nulls }` objects from
// an array, so a ref, a raw or a query builder is put in one, and the properties of the
// object are converted (#2252). knex leaves out everything else, like
// `{ title: 'desc' }`, and the rows came in any order.
function convertOrderItem(
  item: unknown,
  builder: QueryBuilder,
  i: number,
  opName: string,
): Record<string, unknown> | number {
  if (typeof item === 'number') {
    return item;
  } else if (!isObject(item) || (isPlainObject(item) && !('column' in item))) {
    throw new Error(
      "orderBy(): an item of the list is a column, ref(), raw() or an object like { column: 'title', order: 'desc' }",
    );
  }

  const obj = isPlainObject(item) ? (item as Record<string, unknown>) : { column: item };
  return convertPlainObject(obj, builder, i, opName);
}

// One value of a list of composite values, like `[ref('a'), 1]` in
// `whereInComposite(['x', 'y'], [[ref('a'), 1]])`. The driver got the builders
// themselves. Most lists have none, and aren't copied.
function convertCompositeValue(value: unknown[], builder: QueryBuilder): unknown[] {
  return value.some(isObject) ? value.map((item) => buildArg(item, builder)) : value;
}

function convertFunction(func: ArgumentFunction, builder: QueryBuilder): ArgumentFunction {
  return function convertedKnexArgumentFunction(
    this: unknown,
    ...args: unknown[]
  ): ArgumentFunctionResult {
    if (isKnexQueryBuilder(this)) {
      convertQueryBuilderFunction(this, func, builder);
    } else if (isKnexJoinBuilder(this)) {
      convertJoinBuilderFunction(this, func, builder);
    } else {
      return func.apply(this, args);
    }
  };
}

function convertQueryBuilderFunction(
  knexQueryBuilder: KnexBuilder,
  func: ArgumentFunction,
  builder: QueryBuilder,
): void {
  const modelClass = builder.$$fields.modelClass;
  // knex calls the function of `join.onExists()` with a query builder.
  const isJoin = builder.constructor === getJoinBuilder();
  const QueryBuilderClass = isJoin ? modelClass.QueryBuilder : builder.constructor;
  const convertedQueryBuilder = QueryBuilderClass.forClass(modelClass);

  convertedQueryBuilder.isPartial(true).subqueryOf(builder);
  func.call(convertedQueryBuilder, convertedQueryBuilder);

  convertedQueryBuilder.toKnexQuery(knexQueryBuilder);
}

function convertJoinBuilderFunction(
  knexJoinBuilder: KnexBuilder,
  func: ArgumentFunction,
  builder: QueryBuilder,
): void {
  const JoinBuilder = getJoinBuilder();
  const joinClauseBuilder = JoinBuilder.forClass(builder.$$fields.modelClass);

  joinClauseBuilder.isPartial(true).subqueryOf(builder);
  func.call(joinClauseBuilder, joinClauseBuilder);

  joinClauseBuilder.toKnexQuery(knexJoinBuilder);
}

function isModel(item: unknown): boolean {
  return isObject(item) && hasModelMarker(item);
}

function convertModel(model: { $toDatabaseJson(): unknown }): unknown {
  return model.$toDatabaseJson();
}

function convertPlainObject(
  obj: Record<string, unknown>,
  builder: QueryBuilder,
  i: number,
  opName: string | null,
): Record<string, unknown> {
  return Object.keys(obj).reduce((out: Record<string, unknown>, key) => {
    const item = obj[key];

    if (item === undefined) {
      throw new Error(`undefined passed as a property in argument #${i} for '${opName}' operation`);
    } else if (hasToKnexRawMethod(item)) {
      out[key] = convertToKnexRaw(item, builder);
    } else if (isObjectionQueryBuilderBase(item)) {
      out[key] = convertQueryBuilderBase(item, builder);
    } else if (isModelClass(item)) {
      // `{ alias: ModelClass }`.
      out[key] = (item as ModelClass).getTableName();
    } else {
      out[key] = item;
    }

    return out;
  }, {});
}

export { ObjectionToKnexConvertingOperation };
