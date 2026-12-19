const OWNER_JOIN_COLUMN_ALIAS_PREFIX = 'objectiontmpjoin';

function getTempColumn(index: number): string {
  return `${OWNER_JOIN_COLUMN_ALIAS_PREFIX}${index}`;
}

// Whether `column` is one of the aliases of `getTempColumn()`, which the query
// of a ManyToManyRelation selects for the key of the owner of each row.
function isTempColumn(column: string): boolean {
  return column.startsWith(OWNER_JOIN_COLUMN_ALIAS_PREFIX);
}

export { getTempColumn, isTempColumn };
