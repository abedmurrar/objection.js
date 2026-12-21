import { QueryBuilderOperation } from './QueryBuilderOperation';
import { callStaticBeforeHook, callStaticAfterHook } from '../StaticHookArguments';
import { afterReturn } from '../../utils/promiseUtils';
import type { KnexBuilder, QueryBuilder } from './types';

class DeleteOperation extends QueryBuilderOperation {
  onBefore2(builder: QueryBuilder, result: unknown): unknown {
    return afterReturn(callStaticBeforeHook(builder, 'beforeDelete'), result);
  }

  // knex leaves the offset out of deletes, and their order on MySQL. Deletes
  // with an offset, or with an order and a limit, filter their rows by their
  // ids in a subquery that has them instead, see `filterJoinedWriteByIds.ts`.
  onBuildKnex(knexBuilder: KnexBuilder, _builder: QueryBuilder): KnexBuilder {
    return knexBuilder.delete();
  }

  onAfter2(builder: QueryBuilder, result: unknown): unknown {
    return callStaticAfterHook(builder, 'afterDelete', result);
  }

  toFindOperation(): QueryBuilderOperation | null {
    return null;
  }
}

export { DeleteOperation };
