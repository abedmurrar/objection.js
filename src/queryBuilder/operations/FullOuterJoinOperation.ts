import { JoinOperation } from './JoinOperation';
import { isMariaDb, isMySql } from '../../utils/knexUtils';
import type { KnexBuilder, QueryBuilder } from './types';

// `fullOuterJoin()`, and `fullOuterJoinRelated()`, which calls it. MySQL and
// MariaDB have no `FULL OUTER JOIN`, and knex compiles it for them anyway, so
// the query failed with a bare "error in your SQL syntax" when it ran. It
// throws when it's built there instead, with the way to write it.
class FullOuterJoinOperation extends JoinOperation {
  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const knex = builder.knex();

    if (isMySql(knex)) {
      throw new Error(
        `${this.name as string}(): ${isMariaDb(knex) ? 'MariaDB' : 'MySQL'} has no FULL OUTER JOIN. ` +
          'Union a leftJoin() query with a rightJoin() query that keeps only the rows without a match on the left, ' +
          "like .whereNull('left.id').",
      );
    }

    return super.onBuildKnex(knexBuilder, builder);
  }
}

export { FullOuterJoinOperation };
