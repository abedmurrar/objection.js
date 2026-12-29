import { flatten, isObject, isPlainObject } from '../../utils/objectUtils';
import { isMySql } from '../../utils/knexUtils';
import { patchCompiler } from '../compilerPatches';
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

    if (builder.isUpdate() && isMySql(builder.knex())) {
      const tableName = builder.tableName();
      patchCompiler(knexBuilder, (compiler) => returnRowsOfSubqueries(compiler, tableName));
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
// an update with an order and a limit. But with these, it reads the table for a
// value while it changes the rows, so an update with such a value gets none.
function returnRowsOfSubqueries(compiler: KnexCompiler, tableName: string): void {
  const { _prepUpdate, where, order, limit } = compiler as unknown as CompilerMethods;
  let values: string[] = [];
  let conditions = '';

  const add = (clause: string) =>
    /\bselect\b/i.test(conditions) &&
    !values.some((value) => readsTable(value, tableName)) &&
    supportsReturning(compiler)
      ? clause
      : '';

  // knex's update calls them in this order.
  compiler._prepUpdate = (data: unknown) => (values = _prepUpdate.call(compiler, data));
  compiler.where = () => (conditions = where.call(compiler));
  compiler.order = () => order.call(compiler) || add('order by null');
  compiler.limit = () => limit.call(compiler) || add('limit 18446744073709551615');
}

interface CompilerMethods {
  _prepUpdate(data: unknown): string[];
  where(): string;
  order(): string;
  limit(): string;
}

// Whether the SQL has the table after a `from`, a `join` or a comma, also in a
// `raw()`.
function readsTable(sql: string, tableName: string): boolean {
  const name = tableName.slice(tableName.lastIndexOf('.') + 1).toLowerCase();

  return Array.from(
    sql.matchAll(/(?:\bfrom|\bjoin|,)[\s(]+(?:(?:`[^`]*`|[\w$]+)\.)?(?:`([^`]*)`|([\w$]+))/gi),
  ).some(([, quoted, plain]) => (quoted ?? plain).toLowerCase() === name);
}

// Only knex's `mariadb` client has it, and knows the version of the server.
function supportsReturning(compiler: KnexCompiler): boolean {
  const { _supportsReturning } = compiler as { _supportsReturning?: (method: string) => boolean };
  return _supportsReturning !== undefined && _supportsReturning.call(compiler, 'update');
}

export { ReturningOperation, readsTable };
