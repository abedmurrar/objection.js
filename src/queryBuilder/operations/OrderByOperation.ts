import { KnexOperation } from './KnexOperation';
import { getDialect } from '../../utils/knexUtils';
import { isString } from '../../utils/objectUtils';
import type { Knex } from 'knex';
import type { KnexBuilder, QueryBuilder } from './types';

interface OrderItem {
  column: unknown;
  order?: unknown;
  nulls?: unknown;
}

// The dialects whose knex compiler writes `nulls first` and `nulls last`.
const NATIVE_NULLS = new Set(['postgresql', 'redshift', 'oracle', 'oracledb']);

// `orderBy(column, direction, nulls)` and `orderBy([{ column, order, nulls }])`.
//
// On the other databases, knex 3.3 compiles `orderBy('v', 'desc', 'first')` to
// `order by (v is not null) desc`: it sorts by whether the value is null only,
// not by the column, and the direction flips the side of the nulls. On those,
// an order with `nulls` becomes two: first whether the value is null, then the
// column, like the order of `limitPerParent()` (see `windowOrder.ts`).
//
// `orderBy()` adds this operation only for an order with `nulls`, see
// `hasNullsOrder()`. A query with one isn't put in the SQL cache, which reads
// only the operations it knows.
class OrderByOperation extends KnexOperation {
  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const args = this.getKnexArgs(builder);
    const column = args[0];
    const knex = builder.knex();

    if (NATIVE_NULLS.has(getDialect(knex) as string)) {
      return knexBuilder.orderBy.apply(knexBuilder, args as Parameters<KnexBuilder['orderBy']>);
    }

    const items: unknown[] = Array.isArray(column)
      ? column
      : [{ column, order: args[1], nulls: args[2] }];
    const order: unknown[] = [];

    for (const item of items) {
      const nullsOf = isOrderItem(item) ? item.nulls : undefined;

      if (nullsOf !== 'first' && nullsOf !== 'last') {
        order.push(item);
        continue;
      }

      const { column, order: itemOrder } = item as OrderItem;

      order.push({
        column: knex.raw('(case when ? is null then 0 else 1 end)', [
          isString(column) ? knex.ref(column) : (column as Knex.Value),
        ]),
        order: nullsOf === 'first' ? 'asc' : 'desc',
      });

      order.push({ column, order: itemOrder });
    }

    return knexBuilder.orderBy(order);
  }
}

function isOrderItem(item: unknown): item is OrderItem {
  return item !== null && typeof item === 'object' && 'column' in item;
}

function hasNulls(item: unknown): boolean {
  return isOrderItem(item) && !!item.nulls;
}

// Whether the arguments of `orderBy()` have `nulls`: `orderBy(column, order,
// nulls)` or an object with `nulls` in `orderBy([...])`.
function hasNullsOrder(args: unknown[]): boolean {
  const column = args[0];
  return Array.isArray(column) ? column.some(hasNulls) : args.length > 2 && !!args[2];
}

export { OrderByOperation, hasNullsOrder };
