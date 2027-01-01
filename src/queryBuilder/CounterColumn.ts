import { RawBuilder } from './RawBuilder';
import { findUpdate } from './operations/filterJoinedWriteByIds';
import type { QueryBuilder } from './QueryBuilder';

// The column that `increment()` and `decrement()` read, in the `raw()` of their patch.
class CounterColumn {
  declare readonly name: string;

  constructor(name: string) {
    this.name = name;
  }

  // The name of the column, which the query that the patch becomes gives its table when
  // it has joins: a column of the same name in a joined table made it ambiguous.
  toKnexRaw(builder: QueryBuilder): string {
    // Postgres and SQLite read the value in a subquery that the joins were moved to.
    return builder.$$fields.summary().hasJoinOperation || findUpdate(builder)?.joinedValueQuery
      ? `${builder.tableRef()}.${this.name}`
      : this.name;
  }
}

// The value of a patch for a column that has another name in its table, like an extra of a
// many-to-many relation: a counter reads the column that it writes.
function withCounterColumn(value: unknown, name: string): unknown {
  if (value instanceof RawBuilder && value._args[0] instanceof CounterColumn) {
    return new RawBuilder(value._sql, [new CounterColumn(name), ...value._args.slice(1)]);
  }

  return value;
}

export { CounterColumn, withCounterColumn };
