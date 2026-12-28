import { flatten, isObject, isPlainObject } from '../../utils/objectUtils';
import { ObjectionToKnexConvertingOperation } from './ObjectionToKnexConvertingOperation';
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

    if (this.options !== null) {
      return knexBuilder.returning(columns, this.options);
    }

    return knexBuilder.returning(columns);
  }

  // MariaDB sends no rows when it sees that a write can't match any, like one
  // with an empty `whereIn()`, only the status of the write, which knex returns
  // in their place.
  onRawResult(_builder: QueryBuilder, result: unknown): unknown {
    return isObject(result) && !Array.isArray(result) && 'affectedRows' in result ? [] : result;
  }

  clone(): this {
    const clone = super.clone();
    clone.options = this.options;
    return clone;
  }
}

export { ReturningOperation };
