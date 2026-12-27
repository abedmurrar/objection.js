// The columns that the callback of a join compares, for the key of the SQL cache
// (see `sqlCache.ts`). A callback can do anything, so only the ones that
// objection makes itself have them, and a query with another isn't cached.

// The columns in the order of the SQL, or `null` if one isn't a plain column.
type JoinedColumns = () => string[] | null;

const joinedColumns = new WeakMap<object, JoinedColumns>();

function setJoinedColumns(callback: object, columns: JoinedColumns): void {
  joinedColumns.set(callback, columns);
}

function getJoinedColumns(callback: unknown): string[] | null {
  const columns = typeof callback === 'function' ? joinedColumns.get(callback) : undefined;
  return columns === undefined ? null : columns();
}

export { setJoinedColumns, getJoinedColumns };
