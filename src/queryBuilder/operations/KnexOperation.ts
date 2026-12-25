import { ObjectionToKnexConvertingOperation } from './ObjectionToKnexConvertingOperation';
import { getDialect } from '../../utils/knexUtils';
import type { KnexBuilder, QueryBuilder } from './types';

// An operation that simply calls the equivalent knex method.
class KnexOperation extends ObjectionToKnexConvertingOperation {
  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const method = knexBuilder[this.name as string];

    // knex has some methods only for some databases, like `updateFrom()` for
    // postgres. Calling one elsewhere threw `Cannot read properties of
    // undefined (reading 'apply')`.
    if (typeof method !== 'function') {
      throw new Error(missingMethodError(this.name as string, knexBuilder));
    }

    return method.apply(knexBuilder, this.getKnexArgs(builder));
  }
}

function missingMethodError(name: string, knexBuilder: KnexBuilder): string {
  const dialect = getDialect(knexBuilder);
  return `${name}() can't be used ${dialect ? `with ${dialect}` : 'here'}: knex doesn't have it${dialect ? ' for that database' : ''}.`;
}

export { KnexOperation };
