import { ObjectionToKnexConvertingOperation } from './ObjectionToKnexConvertingOperation';
import { getDialect, isMariaDb, isMySql, isPostgres } from '../../utils/knexUtils';
import type { KnexBuilder, QueryBuilder } from './types';

// `joinLateral(subquery, on)` and `leftJoinLateral(subquery, on)`: a join of a
// subquery that reads the columns of the rows before it, like the best reviews
// of each movie: `inner join lateral (select ... where reviews.movieId =
// movies.id limit 3) as top on true`. MySQL 8.0.14+ and PostgreSQL have
// `LATERAL`, MariaDB and SQLite don't. knex has no API for it, and compiles a
// raw `lateral ?` table with the subquery and its alias.
class JoinLateralOperation extends ObjectionToKnexConvertingOperation {
  onAdd(builder: QueryBuilder, args: unknown[]): boolean {
    const name = this.name as string;
    const [subquery, on] = args;

    if (!hasAlias(subquery)) {
      throw new Error(
        `${name}() takes a subquery with an alias, like ${name}(Review.query().where(...).as('top')).`,
      );
    }

    if (on !== undefined && typeof on !== 'function') {
      throw new Error(
        `${name}(): the condition is a function, like (join) => join.on('top.stars', '>', 3).`,
      );
    }

    return super.onAdd(builder, args);
  }

  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const name = this.name as string;
    const knex = builder.knex();

    if (!((isMySql(knex) && !isMariaDb(knex)) || isPostgres(knex))) {
      throw new Error(
        `${name}() works on MySQL 8.0.14+ and PostgreSQL. ${isMariaDb(knex) ? 'MariaDB' : getDialect(knex)} has no LATERAL.`,
      );
    }

    const [subquery, on] = this.getKnexArgs(builder);
    const table = knex.raw('lateral ?', [subquery as KnexBuilder]);
    const join = (name === 'joinLateral' ? knexBuilder.join : knexBuilder.leftJoin) as (
      this: KnexBuilder,
      table: unknown,
      on: unknown,
    ) => KnexBuilder;

    // `on true` keeps every row the subquery gives for a row.
    return join.call(knexBuilder, table, on === undefined ? knex.raw('true') : on);
  }
}

function hasAlias(subquery: unknown): boolean {
  if (subquery === null || typeof subquery !== 'object') {
    return false;
  }

  const query = subquery as {
    isObjectionQueryBuilderBase?: boolean;
    has?(selector: string): boolean;
    _single?: { as?: unknown };
  };

  return query.isObjectionQueryBuilderBase ? query.has!('as') : !!query._single?.as;
}

export { JoinLateralOperation };
