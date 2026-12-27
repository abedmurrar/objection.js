// The columns that the callback of a join compares, for the key of the SQL cache
// (see `sqlCache.ts`). A callback can do anything, so only the ones that
// objection makes itself have them, and a query with another isn't cached.
//
// They are a property of the callback. In a `WeakMap`, which outlives the
// queries, V8 kept the callback of each query alive for longer, and loading a
// many-to-many relation of one row spent four times as much on garbage
// collection.
const JOINED_COLUMNS = Symbol('joinedColumns');

// The columns in the order of the SQL, or `null` if one isn't a plain column.
type JoinedColumns = () => string[] | null;

interface JoinCallback {
  [JOINED_COLUMNS]?: JoinedColumns;
}

function setJoinedColumns(callback: object, columns: JoinedColumns): void {
  (callback as JoinCallback)[JOINED_COLUMNS] = columns;
}

function getJoinedColumns(callback: unknown): string[] | null {
  const columns =
    typeof callback === 'function' ? (callback as JoinCallback)[JOINED_COLUMNS] : undefined;
  return columns === undefined ? null : columns();
}

export { setJoinedColumns, getJoinedColumns };
