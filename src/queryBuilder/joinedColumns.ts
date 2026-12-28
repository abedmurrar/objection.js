import type { ReferenceBuilder } from './ReferenceBuilder';
import type { QueryBuilder } from './operations/types';

// The columns that the callback of a join compares, for the key of the SQL cache
// (see `sqlCache.ts`). A callback can do anything, so only the ones that
// objection makes itself have them, and a query with another isn't cached.
//
// They are a property of the callback, an object with what they are read from.
// With a function as the property, V8 kept the objects of each query alive for
// longer: 33 MB instead of 7 MB in 3,300 loads of a many-to-many relation, which
// took 12% more CPU instructions. A `WeakMap` cost as much.
const JOINED_COLUMNS = Symbol('joinedColumns');

interface JoinCallback {
  [JOINED_COLUMNS]?: { builder: QueryBuilder; refs: () => ReferenceBuilder[] };
}

// `refs` returns the references that `callback` compares, always in one order.
function setJoinedColumns(
  callback: object,
  builder: QueryBuilder,
  refs: () => ReferenceBuilder[],
): void {
  if (builder.modelClass().useSqlCache) {
    (callback as JoinCallback)[JOINED_COLUMNS] = { builder, refs };
  }
}

// The columns, or `null` if they aren't known or one isn't a plain column.
function getJoinedColumns(callback: unknown): string[] | null {
  const joined =
    typeof callback === 'function' ? (callback as JoinCallback)[JOINED_COLUMNS] : undefined;

  if (joined === undefined) {
    return null;
  }

  const refs = joined.refs();
  return refs.every((ref) => ref.isPlainColumnRef)
    ? refs.map((ref) => ref.fullColumn(joined.builder))
    : null;
}

export { setJoinedColumns, getJoinedColumns };
