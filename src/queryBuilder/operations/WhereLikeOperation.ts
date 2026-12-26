import { KnexOperation } from './KnexOperation';
import { isMySql } from '../../utils/knexUtils';
import type { KnexBuilder, QueryBuilder } from './types';

// `whereLike()`, `andWhereLike()` and `orWhereLike()`, the case sensitive
// LIKE. knex 3.3 writes it on MySQL and MariaDB as `col like ? COLLATE
// utf8_bin`, which only a connection in utf8mb3 takes: with the utf8mb4 that
// mysql2 uses by default, both servers reject it with "COLLATION 'utf8_bin' is
// not valid for CHARACTER SET 'utf8mb4'" (knex#5143, knex#5971, knex#5503).
//
// The pattern is converted to utf8mb4 first, which works with any connection
// charset and any column charset, and compared in utf8mb4's binary collation:
// case sensitive, and `_` still matches one character, like `é`, where a
// comparison of bytes would need two. It's a raw condition, so it keeps its
// SQL in a subquery and in a `where()` group, which knex compiles with its own
// compiler.
class WhereLikeOperation extends KnexOperation {
  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    if (!isMySql(knexBuilder)) {
      return super.onBuildKnex(knexBuilder, builder);
    }

    const [column, pattern] = this.getKnexArgs(builder);
    // A column name is an identifier, and a raw or a query is written as it is.
    const columnSql = typeof column === 'string' ? '??' : '?';
    const method = this.name === 'orWhereLike' ? 'orWhereRaw' : 'whereRaw';

    return (knexBuilder[method] as (sql: string, bindings: unknown[]) => KnexBuilder)(
      `${columnSql} like convert(? using utf8mb4) collate utf8mb4_bin`,
      [column, pattern],
    );
  }
}

export { WhereLikeOperation };
