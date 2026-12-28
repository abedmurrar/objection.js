import { KnexOperation } from './KnexOperation';
import type { KnexBuilder, QueryBuilder } from './types';

// knex's `onConflict()` returns a builder that only has `ignore()` and
// `merge()`. Without one of them, the query failed with `knexBuilder.table is
// not a function`.
class OnConflictOperation extends KnexOperation {
  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    if (!builder.has(/^(ignore|merge)$/)) {
      throw new Error('onConflict() needs ignore() or merge() after it.');
    }

    return super.onBuildKnex(knexBuilder, builder);
  }
}

export { OnConflictOperation };
