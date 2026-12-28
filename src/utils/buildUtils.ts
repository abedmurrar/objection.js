import { isObject, isFunction } from './objectUtils';
import { hasQueryBuilderMarker } from './markers';
import { toKnexBinding } from '../queryBuilder/transformations/toKnexSubquery';
import type { QueryBuilder } from '../queryBuilder/QueryBuilder';

// The objection values that are converted into knex values: raw, ref, fn and
// value builders have `toKnexRaw`, and query builders become subqueries.
interface BuildableArg {
  toKnexRaw?: (builder: unknown) => unknown;
}

function buildArg(arg: unknown, builder: unknown): unknown {
  if (!isObject(arg)) {
    return arg;
  }

  const buildable = arg as BuildableArg;

  if (isFunction(buildable.toKnexRaw)) {
    return buildable.toKnexRaw(builder);
  } else if (hasQueryBuilderMarker(buildable)) {
    return toKnexBinding(arg as QueryBuilder, builder as QueryBuilder);
  } else {
    return arg;
  }
}

export { buildArg };
