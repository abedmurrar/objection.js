import { isMySql } from '../../utils/knexUtils';
import type { KnexBuilder } from '../operations/types';
import type { QueryBuilder } from '../QueryBuilder';

// The alias of the derived table of `limitedInSubquery()`.
const LIMITED_IDS_ALIAS = 'objection_limited_ids';

// The alias of the derived table of `sameTableSubquery()`.
const SAME_TABLE_ALIAS = 'mysql_subquery_fix';

const RangeSelector = /^(limit|offset)$/;

// `select * from (subquery) as alias`. The outer query is a knex one: a query of
// the model class would get the conditions that `filters()`, the `onBuild` hooks
// and plugins add to each query, for a table that it doesn't have.
function derivedTable(subquery: QueryBuilder, alias: string, builder: QueryBuilder): KnexBuilder {
  // A clone, as the app can use the query again: with the alias it isn't valid
  // SQL in other places.
  const table = subquery.clone().as(alias).subqueryOf(builder).toKnexQuery();
  return builder.knex().queryBuilder().from(table) as KnexBuilder;
}

// The subquery of an `in` of `builder`, like the one of `whereIn()` and
// `ref('id').in()`, or the owners of `relatedQuery('pets').for(query)`, when it
// has a limit that the database doesn't take there, and `null` if it's fine.
//
// MySQL and MariaDB have no limit in an `in` subquery ("This version of MySQL
// doesn't yet support 'LIMIT & IN/ALL/ANY/SOME subquery'"), and knex compiles an
// offset with a limit there. In a derived table they have one:
//
//   select * from foo where id in (select * from (select id from bar limit 1) as ids)
function limitedInSubquery(subquery: QueryBuilder, builder: QueryBuilder): KnexBuilder | null {
  return isMySql(builder.$$fields.knex()) && subquery.has(RangeSelector)
    ? derivedTable(subquery, LIMITED_IDS_ALIAS, builder)
    : null;
}

export { derivedTable, limitedInSubquery, LIMITED_IDS_ALIAS, SAME_TABLE_ALIAS };
