import { KnexOperation } from './KnexOperation';
import { patchCompiler } from '../compilerPatches';
import { getDialect } from '../../utils/knexUtils';
import type { KnexCompiler } from '../compilerPatches';
import type { KnexBuilder, QueryBuilder } from './types';

// `union()`, `unionAll()`, `intersect()` and `except()`. knex 3.3 writes the
// `group by` and `having` of the query after its unions, where they belong to
// the last query of the union:
//
//   select x, count(*) from a union all select y, z from b group by x
//
// so the first query isn't grouped, and the last one is grouped by a column of
// the first (knex#913, knex#1054, knex#1630). With `wrap`, they end up after
// the parentheses, which is a syntax error. Here, a query with a union and a
// `group by` or a `having` writes them with the first query, before the unions,
// and inside its parentheses with `wrap`. The order, limit and offset stay
// after the unions, where they apply to the whole result, as knex writes them.
// The clauses are compiled in the order they're written, which is also the
// order of their bindings.
//
// MSSQL and Oracle have their own `select()` in knex, which this leaves alone.
class UnionOperation extends KnexOperation {
  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const query = super.onBuildKnex(knexBuilder, builder);
    const dialect = getDialect(builder.knex());

    if (dialect !== 'mssql' && !dialect?.startsWith('oracle')) {
      patchCompiler(query, groupBeforeUnions);
    }

    return query;
  }
}

const FIRST_QUERY = ['comments', 'columns', 'join', 'where', 'group', 'having'];
const AFTER_UNIONS = ['order', 'limit', 'offset', 'lock', 'waitMode'];

function groupBeforeUnions(compiler: KnexCompiler): void {
  const select = compiler.select as () => string;

  compiler.select = function (this: KnexCompiler): string {
    const grouped = this.grouped as Record<string, unknown[] | undefined>;
    const unions = grouped.union as { wrap?: boolean }[] | undefined;

    // Without a group or a having, and for a query of only unions, which has
    // no first query to put them in, knex's SQL is right.
    if (!unions || (!grouped.group && !grouped.having) || (this.onlyUnions as () => boolean)()) {
      return select.call(this);
    }

    const clauses = (names: string[]) =>
      names
        .map((name) => (this[name] as (compiler: KnexCompiler) => string).call(this, this))
        .filter(Boolean)
        .join(' ');

    const withSql = (this.with as () => string)();
    const firstQuery = clauses(FIRST_QUERY);
    const unionSql = (this.union as (compiler: KnexCompiler) => string).call(this, this);
    const afterUnions = clauses(AFTER_UNIONS);
    const wrap = unions.some((union) => union.wrap);

    return [withSql + (wrap ? `(${firstQuery})` : firstQuery), unionSql, afterUnions]
      .filter(Boolean)
      .join(' ');
  };
}

export { UnionOperation };
