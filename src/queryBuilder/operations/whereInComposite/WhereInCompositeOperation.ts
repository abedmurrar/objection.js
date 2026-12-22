import { ObjectionToKnexConvertingOperation } from '../ObjectionToKnexConvertingOperation';
import { isObject, asSingle } from '../../../utils/objectUtils';
import { isKnexQueryBuilder } from '../../../utils/knexUtils';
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
    const whereInArgs = buildWhereInArgs(
      builder.knex(),
      columns,
      values,
      builder.modelClass().useSqlCache,
    );

    if (this.prefix === 'not') {
      return knexBuilder.whereNotIn(...whereInArgs);
    } else {
      return knexBuilder.whereIn(...whereInArgs);
    }
  }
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

export { WhereInCompositeOperation, buildCompositeSubqueryArgs };
