import { KnexOperation } from './KnexOperation';
import type { KnexBuilder, QueryBuilder } from './types';

// The part of knex's query builder that holds the joins. knex has no public
// way to read them.
interface KnexStatements {
  _statements?: { clauses?: unknown[] }[];
}

// `join(table, conditions)` and its variants. knex writes a join whose
// conditions are empty, like `{}` or a callback that adds none, without an
// `on`. MySQL, MariaDB and SQLite run `inner join pets` as a cross join: the
// query found each row once per pet, and a patch or a delete with the join
// changed every row. postgres rejects it. `join(table)` without conditions
// stays as it is, as its table can be raw SQL that has them.
class JoinOperation extends KnexOperation {
  // The check looks at the join that knex added. Wrapping the callback, to look
  // when it returns, kept the objects of a query alive for longer: V8 moved 14
  // times as much memory to its old generation, and `withGraphFetched()` of 100
  // rows with a many-to-many relation took 29% more CPU instructions.
  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const result = super.onBuildKnex(knexBuilder, builder);

    if ((this.args as unknown[]).length > 1 && lastJoinIsEmpty(result)) {
      const name = this.name as string;
      throw new Error(
        `${name}(): the join has no conditions, so it would join every row with every row. Add one, or use crossJoin().`,
      );
    }

    return result;
  }
}

function lastJoinIsEmpty(knexBuilder: KnexBuilder): boolean {
  const statements = (knexBuilder as KnexStatements)._statements;
  return statements?.[statements.length - 1]?.clauses?.length === 0;
}

export { JoinOperation };
