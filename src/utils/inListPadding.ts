// The values of a `whereIn()` of a model with `useSqlCache`, padded to one of a
// few lengths by repeating the last value. knex writes one placeholder per
// value, so each length of the list is SQL of its own: without padding, the
// queries of eager loading, whose lists have as many values as there are
// owners, would each need a cache entry of their own. `IN (1, 2, 2)` finds the
// same rows as `IN (1, 2)`, and the values are still bound.
//
// Up to 4 values the list keeps its length. Above that, the length is rounded
// up to a quarter of the power of two below it: 5, 6, 7, 8, 10, 12, 14, 16,
// 20, ... 448, 512. That adds less than a quarter more values, with 32 lengths
// in all. Longer lists keep their length and aren't cached: SQLite allows 999
// values in a query by default, and they're rare outside of eager loading.
const MAX_PADDED_LENGTH = 512;

// The length a list of `length` values is padded to, or `-1` for a list that
// isn't padded.
function paddedLength(length: number): number {
  if (length > MAX_PADDED_LENGTH || length === 0) {
    return -1;
  }

  if (length <= 4) {
    return length;
  }

  const step = 2 ** Math.floor(Math.log2(length - 1)) / 4;
  return Math.ceil(length / step) * step;
}

// `values` padded to `paddedLength()`, in place.
function padInList(values: unknown[]): unknown[] {
  const length = paddedLength(values.length);

  if (length > values.length) {
    const last = values[values.length - 1];

    for (let i = values.length; i < length; ++i) {
      values.push(last);
    }
  }

  return values;
}

// The values of a `whereIn()` without `null` and `undefined`, which never
// match, with nested arrays flattened.
function nonNullInValues(values: unknown[], output: unknown[] = []): unknown[] {
  for (let i = 0, l = values.length; i < l; ++i) {
    const val = values[i];

    if (Array.isArray(val)) {
      nonNullInValues(val, output);
    } else if (val !== null && val !== undefined) {
      output.push(val);
    }
  }

  return output;
}

export { paddedLength, padInList, nonNullInValues, MAX_PADDED_LENGTH };
