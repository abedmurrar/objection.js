import type { ReferenceBuilder } from './ReferenceBuilder';
import type { QueryBuilder } from './operations/types';

// The columns that the callback of a join compares, for the key of the SQL cache
// (see `sqlCache.ts`). A callback can do anything, so only the ones that
// objection makes itself have them, and a query with another isn't cached.
//
// They are a property of the callback. In a `WeakMap`, which outlives the
// queries, V8 kept the callback of each query alive for longer, and loading a
// many-to-many relation of one row spent four times as much on garbage
// collection.
const JOINED_COLUMNS = Symbol('joinedColumns');

interface JoinCallback {
  [JOINED_COLUMNS]?: () => string[] | null;
}

// `refs` returns the references that `callback` compares, always in one order.
function setJoinedColumns(
  callback: object,
  builder: QueryBuilder,
  refs: () => ReferenceBuilder[],
): void {
  if (builder.modelClass().useSqlCache) {
    (callback as JoinCallback)[JOINED_COLUMNS] = () => {
      const columns = refs();
      return columns.every((ref) => ref.isPlainColumnRef)
        ? columns.map((ref) => ref.fullColumn(builder))
        : null;
    };
  }
}

// The columns, or `null` if they aren't known or one isn't a plain column.
function getJoinedColumns(callback: unknown): string[] | null {
  const columns =
    typeof callback === 'function' ? (callback as JoinCallback)[JOINED_COLUMNS] : undefined;
  return columns === undefined ? null : columns();
}

export { setJoinedColumns, getJoinedColumns };
