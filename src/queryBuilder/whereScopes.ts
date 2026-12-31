import { isObject, isFunction } from '../utils/objectUtils';
import { isKnexRaw } from '../utils/knexUtils';
import type {
  KnexLike,
  Operation,
  QueryBuilderOperationSupport,
} from './QueryBuilderOperationSupport';

// Where clauses objection adds on its own, like the owner condition of a relation
// query or the id condition of `$query()`, are tagged with a "where scope". When
// a query has where clauses from more than one scope, the clauses of each scope
// are wrapped in parentheses so that an `orWhere` in one scope can't escape the
// conditions of the others. Without this, `$relatedQuery('pets').where(a).orWhere(b)`
// would produce `owner and a or b` and match other owners' pets.
//
// The scopes are only used when the knex query is built. The operation tree is
// never modified.

// A fresh object works as a unique token.
type WhereScope = object;

interface WhereGrouping {
  isGrouped(op: Operation): boolean;
  build(op: Operation, knexBuilder: KnexLike): KnexLike;
}

const WhereSelector = /^(where|orWhere|andWhere|find\w+)/;

// Where operations that only ever produce a single predicate or predicates
// joined with `and`. A scope that only contains these (and no raw arguments)
// doesn't need to be wrapped in parentheses.
const AND_ONLY_OPERATIONS = new Set([
  'where',
  'andWhere',
  'whereNot',
  'andWhereNot',
  'whereIn',
  'whereNotIn',
  'whereNull',
  'whereNotNull',
  'whereBetween',
  'whereNotBetween',
  'whereExists',
  'whereNotExists',
  'whereColumn',
  'andWhereColumn',
  'whereNotColumn',
  'andWhereNotColumn',
  'whereLike',
  'whereILike',
  'whereWrapped',
  'whereComposite',
  'whereInComposite',
  'whereJsonSupersetOf',
  'whereJsonSubsetOf',
  'whereJsonNotSupersetOf',
  'whereJsonNotSubsetOf',
  'whereJsonHasAny',
  'whereJsonHasAll',
  'whereJsonNotArray',
  'whereJsonNotObject',
  'whereJsonOverlaps',
  'whereJsonNotOverlaps',
  'whereJsonObject',
  'whereNotJsonObject',
  'whereJsonPath',
  'findById',
  'findByIds',
]);

function withWhereScope<T>(builder: QueryBuilderOperationSupport, callback: () => T): T {
  const previous = builder.$$fields.whereScope;
  // A fresh object works as a unique token.
  builder.$$fields.whereScope = {};

  try {
    return callback();
  } finally {
    builder.$$fields.whereScope = previous;
  }
}

// Puts the where clauses that the query has now in a scope of their own, so that
// one added later can't end up inside an `orWhere()` of them. The operations of
// `builder` must be its own, as those of a clone are.
function closeWhereScope(builder: QueryBuilderOperationSupport): void {
  const scope = {};

  for (const op of builder.$$fields.operations) {
    if (op.whereScope === null) {
      op.whereScope = scope;
    }
  }

  builder.$$fields.operationsVersion++;
}

// Returns the where scope token, or null.
function effectiveWhereScope(op: Operation | null): unknown {
  while (op) {
    if (op.whereScope !== null) {
      return op.whereScope;
    }

    op = op.parentOperation;
  }

  return null;
}

// Returns null if no where clauses need to be grouped. Otherwise returns an
// object that tells, for each operation, whether the operation is built as
// part of a group.
function createWhereGrouping(builder: QueryBuilderOperationSupport): WhereGrouping | null {
  const scopes = new Map<unknown, Operation[]>();

  builder.forEachOperation(WhereSelector, (op) => {
    if (!hasWhereAncestor(op)) {
      const scope = effectiveWhereScope(op);
      const ops = scopes.get(scope) || [];

      ops.push(op);
      scopes.set(scope, ops);
    }
  });

  if (scopes.size < 2) {
    return null;
  }

  const groupByFirstOp = new Map<Operation, Operation[]>();
  const groupedOps = new Set<Operation>();

  for (const ops of scopes.values()) {
    if (ops.every(isAndOnlyTree)) {
      continue;
    }

    groupByFirstOp.set(ops[0], ops);

    for (const op of ops) {
      groupedOps.add(op);
      op.forEachDescendantOperation((it) => {
        groupedOps.add(it);
      });
    }
  }

  if (groupedOps.size === 0) {
    return null;
  }

  return {
    isGrouped(op) {
      return groupedOps.has(op);
    },

    // Builds the whole group if `op` is the first operation of a group.
    build(op, knexBuilder) {
      const ops = groupByFirstOp.get(op);

      if (!ops) {
        return knexBuilder;
      }

      return knexBuilder.where(function (this: KnexLike) {
        let groupBuilder = this;

        for (const groupOp of ops) {
          groupBuilder = buildOperationTree(builder, groupOp, groupBuilder);
        }
      });
    },
  };
}

// Which where clauses of the query are in the same scope, for the key of the SQL
// cache: with the clauses themselves, it decides the groups. `null` when the clauses of
// a scope aren't next to each other: a group is written where its first clause is, so
// the SQL then has the values in another order than the clauses.
function whereScopeKey(builder: QueryBuilderOperationSupport): string | null {
  const scopes = new Map<unknown, number>();
  let key = '';
  let previous: unknown;
  let isInOrder = true;

  builder.forEachOperation(WhereSelector, (op) => {
    if (!hasWhereAncestor(op)) {
      const scope = effectiveWhereScope(op);

      if (!scopes.has(scope)) {
        scopes.set(scope, scopes.size);
      } else if (scope !== previous) {
        isInOrder = false;
      }

      previous = scope;
      key += `${scopes.get(scope)},`;
    }
  });

  return isInOrder ? key : null;
}

function buildOperationTree(
  builder: QueryBuilderOperationSupport,
  op: Operation,
  knexBuilder: KnexLike,
): KnexLike {
  const ops = [op];

  op.forEachDescendantOperation((it) => {
    ops.push(it);
  });

  for (const it of ops) {
    if (it.hasOnBuildKnex()) {
      knexBuilder =
        builder.callOperationMethod(it, 'onBuildKnex', [knexBuilder, builder]) || knexBuilder;
    }
  }

  return knexBuilder;
}

function hasWhereAncestor(op: Operation): boolean {
  for (let parent = op.parentOperation; parent; parent = parent.parentOperation) {
    // A null name is tested as 'null', as `test()` converts it to a string.
    if (WhereSelector.test(parent.name as string)) {
      return true;
    }
  }

  return false;
}

function isAndOnlyTree(op: Operation): boolean {
  if (!isAndOnly(op)) {
    return false;
  }

  let andOnly = true;

  op.forEachDescendantOperation((it): boolean | void => {
    if (it.hasOnBuildKnex() && !isAndOnly(it)) {
      andOnly = false;
      return false;
    }
  });

  return andOnly;
}

function isAndOnlyName(name: string): boolean {
  return AND_ONLY_OPERATIONS.has(name);
}

function isAndOnly(op: Operation): boolean {
  // The operations that convert their arguments for knex have `args`.
  return isAndOnlyName(op.name as string) && !containsRaw((op as { args?: unknown }).args);
}

// `value` is a user value of any shape: operation arguments.
function containsRaw(value: any): boolean {
  if (Array.isArray(value)) {
    return value.some(containsRaw);
  } else if (!isObject(value)) {
    return false;
  } else if (value.isObjectionReferenceBuilder) {
    // A reference is always a single (possibly casted) column or json path.
    return false;
  } else if (value.isObjectionFunctionBuilder) {
    // `fn()` calls and expressions like `ref('a').eq(1)` are wrapped in parentheses,
    // so only their arguments can contain anything.
    return containsRaw(value._args);
  } else if (isKnexRaw(value) || isFunction(value.toKnexRaw)) {
    // Raw sql (and anything that is converted into it) can contain anything.
    return true;
  } else if (value.isObjectionQueryBuilderBase || isFunction(value.toSQL)) {
    // Subqueries are always wrapped in parentheses.
    return false;
  } else if (Object.getPrototypeOf(value) === Object.prototype) {
    return Object.values(value).some(containsRaw);
  } else {
    return false;
  }
}

export {
  withWhereScope,
  closeWhereScope,
  effectiveWhereScope,
  createWhereGrouping,
  hasWhereAncestor,
  WhereSelector,
  isAndOnlyName,
  whereScopeKey,
};
export type { WhereScope, WhereGrouping };
