import { KnexOperation } from './KnexOperation';
import type { KnexBuilder } from './types';

// `havingIn(column, [])` and its `or`, `and` and `not` forms. knex 3.3 writes
// the always-false condition of an empty list in `WHERE`, so it removed the
// rows before they were grouped: `.having(raw('count(*)'), '>', 1)
// .orHavingIn('sku', [])` returned no group instead of the groups with more
// than one row, and `orHavingNotIn('sku', [])` added `or 1 = 1` to the where
// clause, which matched every row (knex #6603). This writes it in `HAVING`.
//
// `havingIn()` and the others add this operation only for an empty array, see
// `QueryBuilderBase`.
class EmptyHavingInOperation extends KnexOperation {
  onBuildKnex(knexBuilder: KnexBuilder): KnexBuilder {
    const name = this.name as string;
    const condition = name.endsWith('NotIn') ? '1 = 1' : '1 = 0';

    return name.startsWith('or')
      ? knexBuilder.orHavingRaw(condition)
      : knexBuilder.havingRaw(condition);
  }
}

// Whether `values` is the empty list that `EmptyHavingInOperation` is for.
function isEmptyList(values: unknown): boolean {
  return Array.isArray(values) && values.length === 0;
}

export { EmptyHavingInOperation, isEmptyList };
