// A cache of results by strings that can come from untrusted input, like a
// relation expression from a query string or the keys of a patch from a request
// body. Without a bound, every new string a client sends would stay in memory.
//
// It stops adding entries once it holds `maxEntries` of them or its keys add up
// to `maxChars` characters, and keeps the ones it has: dropping old entries for
// new ones would thrash when an app uses more strings than fit. Counting the
// characters instead of refusing long keys keeps the long expressions that apps
// really use cached. A value much longer than its key, like the SQL of the SQL
// cache, is counted too: `set()` takes its length.
//
// ditojs/objection bounds the same caches: 138b9527 by Swaraj Nandedkar, and
// 0fee5ea5 by Jürg Lehni, which stops caching once full.
const MAX_ENTRIES = 10_000;
const MAX_CHARS = 1_000_000;

class BoundedCache<V> {
  readonly maxEntries: number;
  readonly maxChars: number;
  private readonly map = new Map<string, V>();
  private chars = 0;

  constructor(maxEntries = MAX_ENTRIES, maxChars = MAX_CHARS) {
    this.maxEntries = maxEntries;
    this.maxChars = maxChars;
  }

  get size(): number {
    return this.map.size;
  }

  get(key: string): V | undefined {
    return this.map.get(key);
  }

  // `valueChars` is the length of the value, for values that are much longer
  // than their keys.
  set(key: string, value: V, valueChars = 0): void {
    const chars = key.length + valueChars;

    if (
      this.map.size < this.maxEntries &&
      this.chars + chars <= this.maxChars &&
      !this.map.has(key)
    ) {
      this.map.set(key, value);
      this.chars += chars;
    }
  }
}

// Memoizes a function of a string with the bounds of `BoundedCache`. For the
// hot paths, like the identifier mappers that convert every column of every
// row, it reads a plain Map instead of going through a `BoundedCache`.
function memoizeBounded<O>(func: (input: string) => O): (input: string) => O {
  const cache = new Map<string, O>();
  let chars = 0;

  return (input) => {
    let output = cache.get(input);

    if (output === undefined) {
      output = func(input);

      // knex's `wrapIdentifier` passes `undefined` for a missing name, like an
      // empty constraint name, which isn't cached.
      if (
        typeof input === 'string' &&
        cache.size < MAX_ENTRIES &&
        chars + input.length <= MAX_CHARS
      ) {
        cache.set(input, output);
        chars += input.length;
      }
    }

    return output;
  };
}

export { BoundedCache, memoizeBounded };
