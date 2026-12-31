import { KnexOperation } from './KnexOperation';
import { padInList, paddedLength } from '../../utils/inListPadding';
import type { QueryBuilder } from './types';

// `whereIn(column, values)` and its variants of a class with `useSqlCache`. A
// list of plain values is padded to one of a few lengths, each a shape of the
// cache, see `inListPadding.ts`. `IN (1, 2, 2)` and `NOT IN (1, 2, 2)` find the
// same rows as without the repeated value.
class WhereInListOperation extends KnexOperation {
  getKnexArgs(builder: QueryBuilder): any[] {
    const args = super.getKnexArgs(builder);
    const list = plainInList(this.args);

    if (list !== null) {
      args[1] = padInList(list);
    }

    return args;
  }
}

// The operation of `whereIn()` and its variants. Models without the cache keep
// `KnexOperation`: with a second class that has a `getKnexArgs()`, V8 no longer
// inlined it, and building a find took 2.4% more CPU instructions.
function createWhereInOperation(
  builder: Pick<QueryBuilder, '$$fields'>,
  name: string,
): KnexOperation {
  return builder.$$fields.modelClass.useSqlCache
    ? new WhereInListOperation(name)
    : new KnexOperation(name);
}

// A copy of the values of `whereIn(column, values)`, or `null` when the list
// can't be padded and cached: an empty or a long one, one with a `null`, an
// array or an object in it, or with values of two types.
function plainInList(args: unknown[] | null): unknown[] | null {
  const values = args !== null && args.length === 2 ? args[1] : null;

  if (!Array.isArray(values) || paddedLength(values.length) === -1) {
    return null;
  }

  const type = typeof values[0];

  for (const value of values) {
    if (typeof value !== type || !isPlainValue(value)) {
      return null;
    }
  }

  return values.slice();
}

// A value that knex binds as it is, without a change of the SQL.
function isPlainValue(value: unknown): boolean {
  switch (typeof value) {
    case 'string':
    case 'boolean':
    case 'bigint':
      return true;
    case 'number':
      return Number.isFinite(value);
    default:
      return value instanceof Date;
  }
}

export { WhereInListOperation, createWhereInOperation, plainInList, isPlainValue };
