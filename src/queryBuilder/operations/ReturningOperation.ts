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
      patchCompiler(knexBuilder, returnRowsOfSubqueries);
    }

    if (this.options !== null) {
      return knexBuilder.returning(columns, this.options);
    }

    return knexBuilder.returning(columns);
  }

  // MariaDB sends no rows when it sees that a write can't match any, like one
  // with an empty `whereIn()`, only the status of the write, which knex returns
  // in their place.
  onRawResult(_builder: QueryBuilder, result: unknown): unknown {
    return isObject(result) && (result as { affectedRows?: unknown }).affectedRows === 0
      ? []
      : result;
  }

  clone(): this {
    const clone = super.clone();
    clone.options = this.options;
    return clone;
  }
}

const WITHOUT_SEMIJOIN = "set statement optimizer_switch='semijoin=off' for ";

// MariaDB 13 runs an update with a subquery, like `where id in (select ...)`, as
// a join of the tables, for which it has no `returning`: it changes the rows,
// but sends none of them. This turns the join off for the statement. MariaDB
// ignores the optimizer hint `NO_SEMIJOIN()` in updates.
function returnRowsOfSubqueries(compiler: KnexCompiler): void {
  const update = compiler.update as (this: KnexCompiler) => unknown;

  compiler.update = function (this: KnexCompiler): unknown {
    const result = update.call(this);

    // knex for MySQL and MariaDB only returns an object when the server has
    // `returning` for the update.
    if (!isObject(result)) {
      return result;
    }

    const statement = result as { sql: string };
    return /\bselect\b/i.test(statement.sql)
      ? { ...statement, sql: WITHOUT_SEMIJOIN + statement.sql }
      : statement;
  };
}

// `explain` goes after the `set statement ... for` of such an update.
function addExplain(explain: string, sql: string): string {
  return sql.startsWith(WITHOUT_SEMIJOIN)
    ? WITHOUT_SEMIJOIN + explain + sql.slice(WITHOUT_SEMIJOIN.length)
    : explain + sql;
}

export { ReturningOperation, addExplain };
