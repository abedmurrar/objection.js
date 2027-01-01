import { isPlainObject } from '../../utils/objectUtils';
import type { ReferenceBuilder } from '../ReferenceBuilder';
import type { QueryBuilder } from './types';

// The clauses whose rows may not be rows of the model's table, with its id columns.
const OTHER_ROWS = /^(union|unionAll|intersect|except|from|table|into|groupByRaw)$/;

interface Sort {
  columns: unknown[];
  desc: boolean;
}

// `static orderPagesById`: ends the sort of a page with the id columns that aren't in it.
// Rows with the same values have no order of their own. A database can give them in another
// one for each page, and then a row is on two pages and another one on none.
//
// The ids go in the direction of the last sort column, as in `cursorPage()`: an index of
// MySQL and MariaDB ends with the primary key, and has the rows in that order already.
//
// Left alone are a query without a sort, and one whose rows may have no id or several.
function orderPageByIds(builder: QueryBuilder): void {
  // Not the class of `castTo()`, which the rows become: the ids are those of the table.
  const { modelClass } = builder.$$fields;
  const sort = sortOf(builder);

  // `idColumn` is null for a table without one.
  if (sort === null || !modelClass.getIdColumn() || builder.has(OTHER_ROWS)) {
    return;
  }

  const tableRef = builder.tableRef();
  const idColumns = modelClass.getIdColumnArray();
  const isIn = (columns: unknown[], idColumn: string) =>
    columns.includes(idColumn) || columns.includes(`${tableRef}.${idColumn}`);

  const groupColumns = groupColumnsOf(builder);
  const isDistinct = builder.has(/^distinct$/);

  for (const idColumn of idColumns) {
    if (
      (groupColumns !== null && !isIn(groupColumns, idColumn)) ||
      (isDistinct && !builder.hasSelection(`${tableRef}.${idColumn}`))
    ) {
      return;
    }
  }

  for (const idColumn of idColumns) {
    if (!isIn(sort.columns, idColumn)) {
      builder.$$fields.addLast(() =>
        builder.orderBy(`${tableRef}.${idColumn}`, sort.desc ? 'desc' : 'asc'),
      );
    }
  }
}

// The columns that the query sorts by, and the direction of the last one.
function sortOf(builder: QueryBuilder): Sort | null {
  const columns: unknown[] = [];
  let desc = false;

  builder.forEachOperation(/^orderBy(Raw)?$/, (op) => {
    const { args } = op as unknown as { args: unknown[] };
    const [first, order] = args;

    if (op.name === 'orderByRaw') {
      columns.push(null);
      desc = /\bdesc(\s+nulls\s+(first|last))?\s*$/i.test(String(first));
      return;
    }

    for (const item of Array.isArray(first) ? first : [{ column: first, order }]) {
      const sort = isPlainObject(item) ? item : { column: item };
      columns.push(nameOf(builder, sort.column));
      desc = /^desc$/i.test(String(sort.order));
    }
  });

  return columns.length === 0 ? null : { columns, desc };
}

// The columns of the `groupBy()` calls, or `null` without one.
function groupColumnsOf(builder: QueryBuilder): unknown[] | null {
  let columns: unknown[] | null = null;

  builder.forEachOperation(/^groupBy$/, (op) => {
    const { args } = op as unknown as { args: unknown[] };
    columns = [...(columns ?? []), ...args.flat().map((column) => nameOf(builder, column))];
  });

  return columns;
}

// The name of a column that is a string or a `ref()` of one, or `null`.
function nameOf(builder: QueryBuilder, column: unknown): string | null {
  if (typeof column === 'string') {
    return column;
  }

  const ref = column as ReferenceBuilder | null;
  return ref?.isObjectionReferenceBuilder === true && ref.isPlainColumnRef
    ? ref.fullColumn(builder)
    : null;
}

export { orderPageByIds };
