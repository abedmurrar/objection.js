import { FunctionOperation } from './FunctionOperation';
import { withWhereScope } from '../whereScopes';
import type { QueryBuilder } from './types';

type OnBuildFunction = (this: QueryBuilder, builder: QueryBuilder) => unknown;

class OnBuildOperation extends FunctionOperation<OnBuildFunction> {
  onBuild(builder: QueryBuilder): unknown {
    // The where clauses of the hook are in their own scope, like the ones that
    // objection adds: an `orWhere()` of the query can't escape them, as with a
    // plugin's filter, and an `orWhere()` of the hook can't escape the query's.
    return withWhereScope(builder, () => (this.func as OnBuildFunction).call(builder, builder));
  }
}

export { OnBuildOperation };
