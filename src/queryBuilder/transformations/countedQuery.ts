import { buildArg } from '../../utils/buildUtils';
import { hasQueryBuilderMarker } from '../../utils/markers';
import { isObject, isString } from '../../utils/objectUtils';
import { isKnexQueryBuilder, isMariaDb, isMySql } from '../../utils/knexUtils';
import { SelectOperation } from '../operations/select/SelectOperation';
import { RawBuilder } from '../RawBuilder';
import { ReferenceBuilder } from '../ReferenceBuilder';
import type { FunctionBuilder } from '../FunctionBuilder';
import type { QueryBuilder } from '../operations/types';

// The operations with which the selected values decide how many rows there are.
// `having()` can also name a selected column on MySQL.
const COUNTS_SELECTED_VALUES = /distinct|group|having|union|intersect|except/i;

// The aggregate functions of MySQL, with the start of their first argument.
const AGGREGATES =
  /\b(?:avg|bit_(?:and|or|xor)|count|group_concat|json_(?:array|object)agg|max|min|st_collect|std\w*|sum|var\w*)\s*\(\s*(?:distinct\s+)?([\s\S]*?)\s*[,)]/gi;

// The tables that a query reads, with their aliases.
const TABLES = /\b(?:from|join)\s+(?:`[^`]+`\.)*(`[^`]+`)(?:\s+as\s+(`[^`]+`))?/gi;

// `*`, or a column with or without its table.
const COLUMN = /^(?:\*|\w+|(?:(?:`[^`]+`\.)*(`[^`]+`)\.)?`[^`]+`)$/;

// The query that `resultSize()` counts, without the subqueries that it selects, and
// without the columns of joined tables and without repeated ones.
//
// The count is `select count(*) from (<the query>)`. MySQL merges the query into the
// count when it can, and then never looks at the selected columns. It can't with a
// subquery among them, and runs that for every row that it counts. A subquery gives one
// value for each row, so the number of rows is the same without it. The other
// databases, also MariaDB, leave out what the count doesn't use themselves.
//
// The columns of joined tables can have the same name, like `movies.id` and `people.id`,
// and a query can select one twice, like `id` and `movies.*`. MySQL and MariaDB reject
// that in a derived table.
//
// Changes `query`, which has been cloned and whose `onBuild()` hooks have run.
function countedQuery(query: QueryBuilder): QueryBuilder {
  const knex = query.knex();

  if (!isMySql(knex) || query.has(COUNTS_SELECTED_VALUES)) {
    return query;
  }

  if (selectsEveryTable(query)) {
    return query.select(new RawBuilder('1', []));
  }

  const omitsSubqueries = !isMariaDb(knex);
  const omitsColumns = query.has(/join/i) ? selectsSeveral(query) : repeatsColumns(query);
  const emptied: SelectOperation[] = [];

  query.forEachOperation(SelectOperation, (it) => {
    const op = it as SelectOperation;
    const args = op.args as unknown[];
    const kept = args.filter(
      (arg) =>
        !(omitsColumns && op.aggregateSelections === null && isColumn(arg)) &&
        !(omitsSubqueries && isSubqueryValue(arg) && hasOwnAggregates(arg, query)),
    );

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

// Whether the query is a `select *` of several tables: one with a join and without a
// select, whose `from()` is a subquery, like a union. The others select `movies.*`.
function selectsEveryTable(query: QueryBuilder): boolean {
  const from = query.$$fields.summary().lastFromOperation as { table?: unknown } | null;
  return Boolean(from) && !from!.table && query.has(/join/i) && !query.hasSelects();
}

function selectsSeveral(query: QueryBuilder): boolean {
  let count = 0;

  query.forEachOperation(SelectOperation, (op) => {
    count += ((op as SelectOperation).args as unknown[]).length;
  });

  return count > 1;
}

// Whether the query selects two columns of one name, or anything besides a `*`.
function repeatsColumns(query: QueryBuilder): boolean {
  const names: string[] = [];

  query.forEachOperation(SelectOperation, (op) => {
    for (const { name } of (op as SelectOperation).selections) {
      // The names of columns ignore the case.
      names.push(String(name).toLowerCase());
    }
  });

  return names.length > 1 && (names.includes('*') || new Set(names).size !== names.length);
}

// `'movies.id'`, `'movies.id as movieId'`, `'movies.*'` or `ref('movies.id')`.
function isColumn(value: unknown): boolean {
  return isString(value) || (value instanceof ReferenceBuilder && value.isPlainColumnRef);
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

// Whether the aggregates of a subquery are those of its own rows. In
//
//   select (select max(`movies`.`id`) from `people` limit 1) from `movies`
//
// the maximum is the one of the outer query, which then has a single row. An aggregate
// of anything but a column counts as one that could be. A column without its table is
// taken for one of the subquery.
function hasOwnAggregates(subquery: unknown, query: QueryBuilder): boolean {
  const { sql } = (buildArg(subquery, query) as { toSQL(): { sql: string } }).toSQL();
  const tables = new Set(Array.from(sql.matchAll(TABLES), ([, table, alias]) => alias ?? table));

  return Array.from(sql.matchAll(AGGREGATES)).every(([, argument]) => {
    const column = COLUMN.exec(argument);
    return column !== null && (column[1] === undefined || tables.has(column[1]));
  });
}

export { countedQuery };
