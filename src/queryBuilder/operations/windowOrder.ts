import { isString } from '../../utils/objectUtils';
import { isKnexRaw } from '../../utils/knexUtils';
import { Selection } from './select/Selection';
import type { QueryBuilder } from './types';

// From ditojs/objection 5be57306, where it is shared with `limitPerParent()`.

// Without underscores, so that column name mappers don't change it.
const rowNumberColumn = 'objectiontmprownum';

interface WindowOrderItem {
  column: unknown;
  order?: 'asc' | 'desc';
}

// Converts the `orderBy()` and `orderByRaw()` calls of the query to the order
// of a knex window function, which refers to the query's table by `table`.
// Bare columns are qualified with it too, as the window can be in a query that
// joins tables with the same columns.
function getWindowOrder(builder: QueryBuilder, table: string): WindowOrderItem[] {
  const knex = builder.knex();
  const order: WindowOrderItem[] = [];
  const tableRef = builder.tableRef();
  const tableName = builder.tableName();

  const getAliasedColumn = (column: unknown): unknown => {
    const selection = isString(column) ? Selection.create(column) : null;

    return selection &&
      (!selection.table || selection.table === tableRef || selection.table === tableName)
      ? `${table}.${selection.column}`
      : column;
  };

  builder.forEachOperation(builder.constructor.OrderBySelector, (op) => {
    const args = (op as unknown as { getKnexArgs(builder: QueryBuilder): any[] }).getKnexArgs(
      builder,
    );

    if (op.name === 'orderByRaw') {
      const [sql, bindings] = args;
      order.push({ column: isKnexRaw(sql) ? sql : knex.raw(sql, bindings) });
    } else {
      const [column, direction, nulls] = args;
      type Item = { column: unknown; order?: string; nulls?: string };
      const items: Item[] = Array.isArray(column)
        ? column.map((item: unknown) => (isString(item) ? { column: item } : (item as Item)))
        : [{ column, order: direction, nulls }];

      for (const item of items) {
        const aliasedColumn = getAliasedColumn(item.column);

        if (item.nulls) {
          // Not all databases support `nulls first` and `nulls last`.
          order.push({
            column: knex.raw('(case when ? is null then 0 else 1 end)', [
              isString(aliasedColumn) ? knex.ref(aliasedColumn) : (aliasedColumn as any),
            ]),
            order: item.nulls === 'first' ? 'asc' : 'desc',
          });
        }

        // Unlike in `orderBy()`, knex adds the direction to the window as it is.
        order.push({
          column: aliasedColumn,
          order: /^desc$/i.test(String(item.order)) ? 'desc' : 'asc',
        });
      }
    }
  });

  // SQL Server requires an order in the window function.
  return order.length ? order : [{ column: knex.raw('(select null)') }];
}

export { getWindowOrder, rowNumberColumn };
