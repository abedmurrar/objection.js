import { isObject } from '../objectUtils';

// When each error was first seen here. A group of promises can be in another one, like
// the hooks of a relation in those of its parent, and rejects only after it has
// waited. In the meantime another error can come up because of the first one, like
// those of every query after the one that failed in a PostgreSQL transaction.
const seenErrors = new WeakMap<object, number>();
let numSeen = 0;

// Resolves to `returnValue` when all `promises` have resolved. When one rejects, this
// rejects once the others have settled too: they may be hooks that run queries, and
// the caller may roll back their transaction, run it again or go on with it.
//
// These have to be promises, not query builders, which run again each time that
// something waits for them.
function waitForAll<R>(promises: Promise<unknown>[], returnValue: R): Promise<R> {
  return Promise.all(promises).then(
    () => returnValue,
    (err) => rejectAfterAll(promises, err),
  );
}

// Rejects with `err`, or with an error of `promises` that came first, once all
// `promises` have settled. For a loop that starts them and throws for a later item
// too: this handles their rejections, which would otherwise be an
// `unhandledRejection`, and end the process by default.
async function rejectAfterAll(promises: Promise<unknown>[], err: unknown): Promise<never> {
  if (isObject(err) && !seenErrors.has(err)) {
    seenErrors.set(err, ++numSeen);
  }

  let first = err;

  for (const result of await Promise.allSettled(promises)) {
    if (result.status === 'rejected' && seenAt(result.reason) < seenAt(first)) {
      first = result.reason;
    }
  }

  throw first;
}

function seenAt(err: unknown): number {
  return (isObject(err) && seenErrors.get(err)) || Number.POSITIVE_INFINITY;
}

export { waitForAll, rejectAfterAll };
