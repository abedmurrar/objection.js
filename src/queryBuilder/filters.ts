// Named filters: a model declares them in its static `filters`, and a query
// turns them on by name with `filters({ tenant: 7 })`. The query and every query
// it starts, the child queries of eager loading, joins, graph operations and
// its subqueries, apply the filter of each model class that declares one with
// that name.
//
// The active filters are kept by a hook in the `onBuild` hooks of the internal
// context, like `withSchema()`'s: child queries share or copy that context, so
// they get the hook too, and a query without filters does no work for them.
// Subqueries have a context of their own, so `toKnexQuery()` gives them the
// filters of the query they're in, see `inheritFilters()`.

import { WhereSelector, withWhereScope } from './whereScopes';
import { isFunction, isPlainObject } from '../utils/objectUtils';
import type { ModelClass, QueryBuilderOperationSupport } from './QueryBuilderOperationSupport';
import type { QueryBuilder } from './QueryBuilder';

type FilterArgs = Readonly<Record<string, unknown>>;
type Filter = (query: QueryBuilder, arg: unknown) => void;

interface FiltersHook {
  (builder: QueryBuilder): void;
  filterArgs: FilterArgs;
}

// The names of the filters that a model class and the model classes of its
// relations, and of theirs, declare. A name that none declares is a typo.
const reachableNamesCache = new WeakMap<ModelClass, Set<string>>();

function declaredFilters(modelClass: ModelClass): Record<string, unknown> | null {
  return (modelClass as unknown as { filters: Record<string, unknown> | null }).filters ?? null;
}

function declares(modelClass: ModelClass, name: string): boolean {
  const filters = declaredFilters(modelClass);
  return filters !== null && Object.hasOwn(filters, name);
}

function reachableNames(root: ModelClass): Set<string> {
  let names = reachableNamesCache.get(root);

  if (names === undefined) {
    names = new Set();
    const seen = new Set<ModelClass>();
    const stack = [root];

    while (stack.length !== 0) {
      const modelClass = stack.pop()!;

      if (seen.has(modelClass)) {
        continue;
      }

      seen.add(modelClass);
      const filters = declaredFilters(modelClass);

      if (filters !== null) {
        for (const name of Object.keys(filters)) {
          names.add(name);
        }
      }

      for (const relationName of modelClass.getRelationNames()) {
        const relation = modelClass.getRelation(relationName) as {
          relatedModelClass: ModelClass;
          joinTableModelClass?: ModelClass | null;
        };

        stack.push(relation.relatedModelClass);

        if (relation.joinTableModelClass) {
          stack.push(relation.joinTableModelClass);
        }
      }
    }

    reachableNamesCache.set(root, names);
  }

  return names;
}

function checkFilterArgs(modelClass: ModelClass, args: unknown): asserts args is FilterArgs {
  if (!isPlainObject(args)) {
    throw new Error('filters() takes an object of filter names and their arguments');
  }

  for (const name of Object.keys(args)) {
    if ((args as Record<string, unknown>)[name] === undefined) {
      // Like an unset tenant id: leaving the filter out would find more rows
      // than meant.
      throw new Error(`undefined passed as the argument of the filter "${name}"`);
    }

    if (!declares(modelClass, name) && !reachableNames(modelClass).has(name)) {
      throw new Error(
        `no model class that ${modelClass.name} reaches through its relations declares ` +
          `the filter "${name}" in its static filters`,
      );
    }
  }
}

function isFiltersHook(hook: unknown): hook is FiltersHook {
  return isFunction(hook) && (hook as Partial<FiltersHook>).filterArgs !== undefined;
}

function findFiltersHook(builder: QueryBuilderOperationSupport): FiltersHook | null {
  // A join builder has no hooks.
  const onBuild = (builder.$$fields.context as { onBuild?: unknown[] }).onBuild;

  if (onBuild !== undefined && onBuild.length !== 0) {
    for (const hook of onBuild) {
      if (isFiltersHook(hook)) {
        return hook;
      }
    }
  }

  return null;
}

function createFiltersHook(filterArgs: FilterArgs): FiltersHook {
  const names = Object.keys(filterArgs);
  const hook = ((builder: QueryBuilder) => applyFilters(builder, names, filterArgs)) as FiltersHook;
  hook.filterArgs = filterArgs;
  return hook;
}

function applyFilters(builder: QueryBuilder, names: string[], filterArgs: FilterArgs): void {
  const modelClass = builder.modelClass();
  const filters = declaredFilters(modelClass);

  // An insert has no rows to filter, but its `merge()` updates rows that are there.
  if (filters === null || (builder.isInsert() && !builder.has('merge'))) {
    return;
  }

  for (const name of names) {
    if (!Object.hasOwn(filters, name)) {
      continue;
    }

    const filter = filters[name];

    if (!isFunction(filter)) {
      throw new Error(`the filter "${name}" of ${modelClass.name} is not a function`);
    }

    // Its own where scope, so that an `orWhere()` of the query or of the
    // filter can't escape the other's conditions.
    withWhereScope(builder, () => (filter as Filter)(builder, filterArgs[name]));
  }
}

// Whether a filter applies to the query of a join, which then can't be
// replaced by the plain table when it selects everything.
function hasFiltersToApply(builder: QueryBuilder): boolean {
  const hook = findFiltersHook(builder);

  if (hook === null) {
    return false;
  }

  const modelClass = builder.modelClass();
  return Object.keys(hook.filterArgs).some((name) => declares(modelClass, name));
}

// Whether the `merge()` of an insert leaves the rows alone that don't meet a condition:
// its `where()`, or the filters of the model class.
function hasMergeCondition(builder: QueryBuilder): boolean {
  return builder.has('merge') && (builder.has(WhereSelector) || hasFiltersToApply(builder));
}

function getFilters(builder: QueryBuilder): Record<string, unknown> {
  const hook = findFiltersHook(builder);
  return hook === null ? {} : { ...hook.filterArgs };
}

// Sets the filters of `builder` and of the queries it starts. The context gets
// copied first: a child query shares the context of its parent, whose other
// queries keep their filters.
function setFilters(builder: QueryBuilder, filterArgs: FilterArgs): void {
  const ctx = builder.internalContext().clone();
  const onBuild = ctx.onBuild;
  const hook = createFiltersHook(Object.freeze(filterArgs));
  const index = onBuild.findIndex(isFiltersHook);

  if (index === -1) {
    onBuild.push(hook);
  } else {
    onBuild[index] = hook;
  }

  builder.internalContext(ctx);
}

function addFilters(builder: QueryBuilder, filterArgs: unknown): void {
  checkFilterArgs(builder.modelClass(), filterArgs);
  setFilters(builder, { ...getFilters(builder), ...filterArgs });
}

// Gives a subquery, a clone that's about to be built, the filters of the query
// it's in. Filters that the subquery has itself win. A subquery in a callback, like
// in `where((group) => ...)`, is in the builder of the callback, which has a context
// of its own: the query is the first one above that isn't partial.
function inheritFilters(subquery: QueryBuilder, parent: QueryBuilderOperationSupport): void {
  addFiltersOf(subquery, parent);

  while (parent.$$fields.isPartialQuery && parent.$$fields.parentQuery !== null) {
    parent = parent.$$fields.parentQuery;
    addFiltersOf(subquery, parent);
  }
}

function addFiltersOf(subquery: QueryBuilder, parent: QueryBuilderOperationSupport): void {
  const parentHook = findFiltersHook(parent);

  if (parentHook === null) {
    return;
  }

  const ownHook = findFiltersHook(subquery);

  if (ownHook === parentHook) {
    // A child query that shares the context of the parent.
    return;
  }

  setFilters(
    subquery,
    ownHook === null ? parentHook.filterArgs : { ...parentHook.filterArgs, ...ownHook.filterArgs },
  );
}

export { addFilters, getFilters, hasFiltersToApply, hasMergeCondition, inheritFilters };
