import { flatten, isObject, isPlainObject } from '../../utils/objectUtils';
import { isMySql } from '../../utils/knexUtils';
import { patchCompiler } from '../compilerPatches';
import { valuesReadOwnTable } from './filterJoinedWriteByIds';
import { ObjectionToKnexConvertingOperation } from './ObjectionToKnexConvertingOperation';
import type { KnexCompiler } from '../compilerPatches';
import type { KnexBuilder, QueryBuilder } from './types';

// This class's only purpose is to normalize the arguments into an array.
//
// In knex, if a single column is given to `returning` it returns an array with the that column's value
// in it. If an array is given with a one item inside, the return value is an object.
class ReturningOperation extends ObjectionToKnexConvertingOperation {
  // knex's options, like `{ includeTriggerModifications: true }`, or `null`.
  declare options: object | null;

  constructor(...args: ConstructorParameters<typeof ObjectionToKnexConvertingOperation>) {
    super(...args);
    this.options = null;
  }

  onAdd(builder: QueryBuilder, args: unknown[]): boolean {
    // The options come after the columns. They were taken for columns, and
    // compiled to `"true" as "includeTriggerModifications"` (#2309).
    if (args.length > 1 && isPlainObject(args[args.length - 1])) {
      this.options = args[args.length - 1] as object;
      args = args.slice(0, -1);
    }

    args = flatten(args);

    // Don't add an empty returning list.
    if (args.length === 0) {
      return false;
    }

    return super.onAdd(builder, args);
  }

  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    // Always pass an array of columns to knex.returning.
    const columns = this.getKnexArgs(builder);

    // With an order and a limit, MariaDB reads the table for a value while it
    // changes the rows.
    if (builder.isUpdate() && isMySql(builder.knex()) && !valuesReadOwnTable(builder)) {
      patchCompiler(knexBuilder, returnRowsOfSubqueries);
    }

    if (this.options !== null) {
      return knexBuilder.returning(columns, this.options);
    }

    return knexBuilder.returning(columns);
  }

  // MariaDB sends no rows when it sees that a write can't match any, like one
  // with an empty `whereIn()`, and when it runs an update as a join. knex returns
  // the status of the write in their place.
  onRawResult(_builder: QueryBuilder, result: unknown): unknown {
    const affectedRows = isObject(result)
      ? (result as { affectedRows?: number }).affectedRows
      : undefined;

    return affectedRows === undefined ? result : affectedRows === 0 ? [] : affectedRows;
  }

  clone(): this {
    const clone = super.clone();
    clone.options = this.options;
    return clone;
  }
}

// MariaDB 13 runs an update whose conditions have a subquery, like
// `where id in (select ...)`, as a join of the tables, for which it has no
// `returning`: it changes the rows, but sends none of them. It doesn't do so for
// an update with an order and a limit.
function returnRowsOfSubqueries(compiler: KnexCompiler): void {
  const { where, order, limit } = compiler as unknown as Record<string, () => string>;
  let conditions = '';

  // knex's update has `where()`, `order()` and `limit()`, in this order.
  const add = (clause: string) =>
    /\bselect\b/i.test(conditions) && supportsReturning(compiler) ? clause : '';

  compiler.where = () => (conditions = where.call(compiler));
  compiler.order = () => order.call(compiler) || add('order by null');
  compiler.limit = () => limit.call(compiler) || add('limit 18446744073709551615');
}

// Only knex's `mariadb` client has it, and knows the version of the server.
function supportsReturning(compiler: KnexCompiler): boolean {
  const { _supportsReturning } = compiler as { _supportsReturning?: (method: string) => boolean };
  return _supportsReturning !== undefined && _supportsReturning.call(compiler, 'update');
}

export { ReturningOperation };
