import { ObjectionToKnexConvertingOperation } from '../ObjectionToKnexConvertingOperation';
import { isObject, asSingle } from '../../../utils/objectUtils';
import { isKnexQueryBuilder, isPostgres } from '../../../utils/knexUtils';
import { nonNullInValues, padInList } from '../../../utils/inListPadding';
import type {
  KnexBuilder,
  KnexInstance,
  OperationOptions,
  QueryBuilder,
  RawBinding,
} from '../types';

class WhereInCompositeOperation extends ObjectionToKnexConvertingOperation {
  declare prefix: string | null;

  constructor(name: string | null, opt?: OperationOptions) {
    super(name, opt);
    this.prefix = this.opt.prefix || null;
  }

  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const [columns, values] = this.getKnexArgs(builder) as [unknown, unknown];
    const anyValues = postgresAnyValues(builder, columns, values);

    if (anyValues !== null) {
      const column = asSingle(columns);
      // A column that `ref()` made is a raw already.
      const columnSql = isObject(column) ? '?' : '??';
      const sql = this.prefix === 'not' ? `${columnSql} <> all(?)` : `${columnSql} = any(?)`;
      return knexBuilder.whereRaw(sql, [column as RawBinding, anyValues as RawBinding]);
    }

    const whereInArgs = buildWhereInArgs(
      builder.knex(),
      columns,
      values,
      builder.$$fields.modelClass.useSqlCache,
    );

    if (this.prefix === 'not') {
      return knexBuilder.whereNotIn(...whereInArgs);
    } else {
      return knexBuilder.whereIn(...whereInArgs);
    }
  }
}

// On postgres, the values of one column as one array, for `column = any(?)`
// instead of `column in (?, ?, ...)`, or `null` to use `in`. The SQL is the
// same for any number of values, and so is the plan, as postgres turns an `in`
// list into `= any` itself. It takes less time to send and parse: 9% less for
// 10 ids, 16% for 100 and 19% for 5,000 on postgres 18. The array is one
// bound value, which the driver writes as an array literal with every element
// quoted. Only numbers or only strings: an array has one type, and the `in`
// of mixed values, booleans, dates and the others stays as it was.
function postgresAnyValues(
  builder: QueryBuilder,
  columns: unknown,
  values: unknown,
): unknown[] | null {
  // A list of fewer than two values stays `in`, see `isAnyArray()`. It's the
  // list of most queries, like the `where` of `$relatedQuery()`, so it's
  // checked before anything else.
  if (
    !Array.isArray(values) ||
    values.length < 2 ||
    isCompositeKey(columns) ||
    !isPostgres(builder.knex())
  ) {
    return null;
  }

  const list = nonNullInValues(values);
  return isAnyArray(list) ? list : null;
}

// Whether `values` can be one postgres array: all strings or all finite
// numbers, and more than one. postgres turns `in (?)` of one value into `= ?`,
// which took 3% less time than `= any(?)` of one; an empty list is `1 = 0`.
function isAnyArray(values: unknown[]): boolean {
  if (values.length < 2) {
    return false;
  }

  const type = typeof values[0];

  if (type !== 'string' && type !== 'number') {
    return false;
  }

  for (let i = 0, l = values.length; i < l; ++i) {
    const value = values[i];

    if (typeof value !== type || (type === 'number' && !Number.isFinite(value))) {
      return false;
    }
  }

  return true;
}

// With `pad`, the list of values of one column is padded for the SQL cache.
function buildWhereInArgs(
  knex: KnexInstance,
  columns: unknown,
  values: unknown,
  pad: boolean,
): unknown[] {
  if (isCompositeKey(columns)) {
    return buildCompositeArgs(knex, columns as unknown[], values);
  } else {
    return buildNonCompositeArgs(columns, values, pad);
  }
}

function isCompositeKey(columns: unknown): boolean {
  return Array.isArray(columns) && columns.length > 1;
}

function buildCompositeArgs(knex: KnexInstance, columns: unknown[], values: unknown): unknown[] {
  if (Array.isArray(values)) {
    return buildCompositeValueArgs(columns, values);
  } else {
    return buildCompositeSubqueryArgs(knex, columns, values);
  }
}

function buildCompositeValueArgs(columns: unknown[], values: unknown[]): unknown[] {
  if (values.length === 0) {
    // knex turns an empty `whereIn` into `1 = 0` and an empty `whereNotIn`
    // into `1 = 1`. A composite one would be `(a, b) in (())`, which is
    // invalid SQL (#1914).
    return [columns, []];
  } else if (!Array.isArray(values[0])) {
    return [columns, [values]];
  } else {
    return [columns, values];
  }
}

function buildCompositeSubqueryArgs(
  knex: KnexInstance,
  columns: unknown[],
  subquery: unknown,
): unknown[] {
  const sql = `(${columns
    .map((col) => {
      // On older versions of knex, raw doesn't work
      // with `??`. We use `?` for those.
      if (isObject(col)) {
        return '?';
      } else {
        return '??';
      }
    })
    .join(',')})`;

  return [knex.raw(sql, columns as RawBinding[]), subquery];
}

function buildNonCompositeArgs(columns: unknown, values: unknown, pad: boolean): unknown[] {
  if (Array.isArray(values)) {
    values = nonNullInValues(values);

    if (pad) {
      values = padInList(values as unknown[]);
    }
  } else if (!isKnexQueryBuilder(values)) {
    values = [values];
  }

  return [asSingle(columns), values];
}

export { WhereInCompositeOperation, buildCompositeSubqueryArgs, isAnyArray };
