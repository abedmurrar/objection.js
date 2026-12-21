import { KnexOperation } from './KnexOperation';
import { isKnexQueryBuilder } from '../../utils/knexUtils';
import type { KnexBuilder, QueryBuilder } from './types';

// `where()`, `having()` and their `or`, `and` and `not` forms, whose first
// argument is a column. A subquery there, like
// `where(Movie.relatedQuery('reviews').count(), '>=', 2)`, is passed to knex as
// a binding of `raw('?')`, which compiles it in parentheses with its bindings.
// knex's `where()` took the subquery for a `where({ column: value })` object and
// recursed through its fields until the stack overflowed (knex#3490), and
// `having()` left out the parentheses.
class KnexColumnFirstOperation extends KnexOperation {
  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const args = this.getKnexArgs(builder);

    // A column name, the usual first argument, is a string.
    if (args.length >= 2 && typeof args[0] === 'object' && isKnexQueryBuilder(args[0])) {
      args[0] = builder.knex().raw('?', [args[0]]);
    }

    return knexBuilder[this.name as string].apply(knexBuilder, args);
  }
}

export { KnexColumnFirstOperation };
