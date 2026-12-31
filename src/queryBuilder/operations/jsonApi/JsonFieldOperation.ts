import { ObjectionToKnexConvertingOperation } from '../ObjectionToKnexConvertingOperation';
import { isFunction, isObject, isPlainObject } from '../../../utils/objectUtils';
import type { ReferenceBuilder } from '../../ReferenceBuilder';
import type { QueryBuilder } from '../types';

// The base class of the `whereJson*` methods that take a field expression like
// `data:address.city`. A `ref()` works too, and uses the alias of its table.
class JsonFieldOperation extends ObjectionToKnexConvertingOperation {
  getKnexArgs(builder: QueryBuilder): any[] {
    const args = super.getKnexArgs(builder);

    for (const [i, arg] of this.args!.entries()) {
      if (isRef(arg)) {
        args[i] = arg.fieldExpression(builder);
      } else if (i === 0 ? typeof arg !== 'string' : isBuilder(arg)) {
        throw new Error(
          i === 0
            ? `${this.name}() takes a column, a field expression like 'data:address.city' or a ref() first.`
            : `${this.name}() takes a value, a field expression or a ref() second, not an SQL expression.`,
        );
      } else if (i > 0 && (Array.isArray(arg) || isPlainObject(arg))) {
        // A JSON value, whose builders aren't SQL: `toJsonText()` rejects them.
        args[i] = arg;
      }
    }

    return args;
  }
}

function isRef(arg: unknown): arg is ReferenceBuilder {
  return (
    isObject(arg) &&
    !!(arg as { isObjectionReferenceBuilder?: boolean }).isObjectionReferenceBuilder
  );
}

// A `raw()`, `val()` or `fn()`, which was written as JSON text.
function isBuilder(arg: unknown): boolean {
  return isObject(arg) && isFunction((arg as { toKnexRaw?: unknown }).toKnexRaw);
}

export { JsonFieldOperation };
