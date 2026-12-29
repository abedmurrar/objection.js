import { hasQueryBuilderMarker } from '../../utils/markers';
import { isObject } from '../../utils/objectUtils';
import { isKnexQueryBuilder, isMariaDb, isMySql } from '../../utils/knexUtils';
import { SelectOperation } from '../operations/select/SelectOperation';
import { RawBuilder } from '../RawBuilder';
import type { FunctionBuilder } from '../FunctionBuilder';
import type { QueryBuilder } from '../operations/types';

// The operations with which the selected values decide how many rows there are.
// `having()` can also name a selected column on MySQL.
const COUNTS_SELECTED_VALUES = /distinct|group|having|union|intersect|except/i;

// The query that `resultSize()` counts, without the subqueries that it selects.
//
// The count is `select count(*) from (<the query>)`. MySQL merges the query into the
// count when it can, and then never looks at the selected columns. It can't with a
// subquery among them, and runs that for every row that it counts. A subquery gives one
// value for each row, so the number of rows is the same without it. The other
// databases, also MariaDB, leave out what the count doesn't use themselves.
//
// Changes `query`, which has been cloned and whose `onBuild()` hooks have run.
function countedQuery(query: QueryBuilder): QueryBuilder {
  const knex = query.knex();

  if (!isMySql(knex) || isMariaDb(knex) || query.has(COUNTS_SELECTED_VALUES)) {
    return query;
  }

  const emptied: SelectOperation[] = [];

  query.forEachOperation(SelectOperation, (it) => {
    const op = it as SelectOperation;
    const args = op.args as unknown[];
    const kept = args.filter((arg) => !isSubqueryValue(arg));

    if (kept.length !== args.length) {
      op.args = kept;

      if (kept.length === 0) {
        emptied.push(op);
      }
    }
  });

  for (const op of emptied) {
    query.removeOperation(op);
  }

  // Without a select, the query would select every column, and the names of those of
  // joined tables can be the same, which a derived table can't have.
  return emptied.length !== 0 && !query.hasSelects()
    ? query.select(new RawBuilder('1', []))
    : query;
}

// A subquery, `fn.exists(subquery)`, or `fn.coalesce(subquery, 0)`.
function isSubqueryValue(value: unknown): boolean {
  if (!isObject(value)) {
    return false;
  }

  if (hasQueryBuilderMarker(value) || isKnexQueryBuilder(value)) {
    return true;
  }

  const { isObjectionFunctionBuilder, _sql: sql, _args: args } = value as FunctionBuilder;

  return (
    isObjectionFunctionBuilder === true &&
    /^(\(EXISTS|COALESCE\()/.test(sql) &&
    args.some(isSubqueryValue) &&
    args.every((it) => !isObject(it) || isSubqueryValue(it))
  );
}

export { countedQuery };
