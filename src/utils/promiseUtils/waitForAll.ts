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

// Rejects with `err` once all `promises` have settled, for a loop that starts them
// and throws for a later item. It also handles their rejections, which would
// otherwise be an `unhandledRejection`, and end the process by default.
function rejectAfterAll(promises: Promise<unknown>[], err: unknown): Promise<never> {
  return Promise.allSettled(promises).then(() => {
    throw err;
  });
}

export { waitForAll, rejectAfterAll };
