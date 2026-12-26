import { KnexOperation } from './KnexOperation';
import { isEmpty, isPlainObject } from '../../utils/objectUtils';
import type { QueryBuilder } from './types';

type JoinCallback = (this: unknown, join: { clauses?: unknown[] }) => unknown;

// `join(table, conditions)` and its variants. knex writes a join whose
// conditions are empty, like `{}` or a callback that adds none, without an
// `on`. MySQL, MariaDB and SQLite run `inner join pets` as a cross join: the
// query found each row once per pet, and a patch or a delete with the join
// changed every row. postgres rejects it. `join(table)` without conditions
// stays as it is, as its table can be raw SQL that has them.
class JoinOperation extends KnexOperation {
  getKnexArgs(builder: QueryBuilder): unknown[] {
    const args = super.getKnexArgs(builder);

    if (args.length < 2) {
      return args;
    }

    const conditions = args[1];

    if (typeof conditions === 'function') {
      const name = this.name as string;

      args[1] = function (this: unknown, join: { clauses?: unknown[] }) {
        (conditions as JoinCallback).call(this, join);

        if (join.clauses?.length === 0) {
          throw noConditionsError(name);
        }
      };
    } else if (!conditions || (isPlainObject(conditions) && isEmpty(conditions))) {
      throw noConditionsError(this.name as string);
    }

    return args;
  }
}

function noConditionsError(name: string): Error {
  return new Error(
    `${name}(): the join has no conditions, so it would join every row with every row. Add one, or use crossJoin().`,
  );
}

export { JoinOperation };
