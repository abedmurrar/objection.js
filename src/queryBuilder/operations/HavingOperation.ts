import { KnexOperation } from './KnexOperation';
import { isFunction } from '../../utils/objectUtils';
import type { KnexBuilder, QueryBuilder } from './types';

// The conditions that a knex builder keeps, which its types don't have.
interface KnexStatements {
  _statements: { grouping?: string }[];
}

// `having()` with its `or` and `and` forms, and `havingWrapped()`. knex compiles
// the callback of `having((group) => ...)` as the callback of a `where()`, so it
// only wrote the `where()` conditions that the callback added, and left out the
// `having()` ones without an error. The two kinds of conditions differ only in the
// clause that they're for, so in the callback this makes the conditions of the
// `having` clause ones of the `where` clause. knex still writes the group in
// `HAVING`.
class HavingOperation extends KnexOperation {
  getKnexArgs(builder: QueryBuilder): any[] {
    const [callback, ...args] = super.getKnexArgs(builder);

    if (!isFunction(callback)) {
      return [callback, ...args];
    }

    return [
      function (this: KnexBuilder) {
        callback.call(this, this);

        for (const statement of (this as unknown as KnexStatements)._statements) {
          if (statement.grouping === 'having') {
            statement.grouping = 'where';
          }
        }
      },
    ];
  }
}

export { HavingOperation };
