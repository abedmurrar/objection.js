import { isMySql } from '../../utils/knexUtils';
import type { QueryBuilder } from '../QueryBuilder';

// The alias of the derived table of `limitedInSubquery()`.
const LIMITED_IDS_ALIAS = 'objection_limited_ids';

const RangeSelector = /^(limit|offset)$/;

// The subquery of an `in` of `builder`, like the one of `whereIn()` and
// `ref('id').in()`, or the owners of `relatedQuery('pets').for(query)`.
//
// MySQL and MariaDB have no limit in an `in` subquery ("This version of MySQL
// doesn't yet support 'LIMIT & IN/ALL/ANY/SOME subquery'"), and knex compiles an
// offset with a limit there. In a derived table they have one:
//
//   select * from foo where id in (select * from (select id from bar limit 1) as ids)
function limitedInSubquery(
  subquery: QueryBuilder,
  builder: { unsafeKnex(): unknown },
): QueryBuilder {
  if (!isMySql(builder.unsafeKnex()) || !subquery.has(RangeSelector)) {
    return subquery;
  }

  // A clone, as the app can use the query again.
  return subquery.modelClass().query().from(subquery.clone().as(LIMITED_IDS_ALIAS));
}

export { limitedInSubquery, LIMITED_IDS_ALIAS };
