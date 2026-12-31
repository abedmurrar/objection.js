import { isPostgres } from '../../utils/knexUtils';
import { isFunction } from '../../utils/objectUtils';
import { hasStaticHook } from '../StaticHookArguments';
import type { Model, QueryBuilder } from './types';

// Whether `insertAndFetch()`, `patchAndFetchById()` and the others can read
// the written row with `returning *` on PostgreSQL, in the write's own
// statement, instead of with a find query after the write. That saves a round
// trip: about half the time of each call on a local server.
//
// The find query runs what a find runs, and the write doesn't: the
// `beforeFind`, `afterFind` and `$afterFind()` hooks, the hooks of the
// context and of the query builder, which may filter or select, and eager
// loading. So the find query stays whenever any of them could apply, and when
// the query has a `returning` of its own or a `castTo()`.
function canFetchWithReturning(builder: QueryBuilder): boolean {
  const modelClass = builder.$$fields.modelClass;

  if (!isPostgres(builder.knex()) || builder.resultModelClass() !== modelClass) {
    return false;
  }

  if (builder.has(/^(returning|eager|onBuild|onBuildKnex|runBefore|runAfter)$/)) {
    return false;
  }

  const context = builder.context();
  const internalContext = builder.$$fields.context;

  // The internal `onBuild` hooks, of `withSchema()` and `debug()`, apply to
  // the write itself.
  if (
    hasHooks(context.runBefore) ||
    hasHooks(context.runAfter) ||
    hasHooks(context.onBuild) ||
    hasHooks(internalContext.runBefore) ||
    hasHooks(internalContext.runAfter)
  ) {
    return false;
  }

  if (hasStaticHook(modelClass, 'beforeFind') || hasStaticHook(modelClass, 'afterFind')) {
    return false;
  }

  const prototype = modelClass.prototype as Model;
  return prototype.$afterFind === prototype.$objectionModelClass.prototype.$afterFind;
}

// A hook of the context: a function, or an array of them.
function hasHooks(hooks: unknown): boolean {
  return isFunction(hooks) || (Array.isArray(hooks) && hooks.length !== 0);
}

export { canFetchWithReturning, hasHooks };
