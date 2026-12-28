import { isPromise } from './isPromise';
import { rejectAfterAll, waitForAll } from './waitForAll';

// Map `arr` with `mapper` and after that return `returnValue`. If none of
// the mapped values is a promise, return synchronously for performance
// reasons. If one fails, the others have finished before this rejects.
function mapAfterAllReturn<T, R>(
  arr: ArrayLike<T>,
  mapper: (item: T) => unknown,
  returnValue: R,
): R | Promise<R> {
  let promises: Promise<unknown>[] | null = null;

  try {
    for (let i = 0, l = arr.length; i < l; ++i) {
      const result = mapper(arr[i]);

      if (isPromise(result)) {
        promises ??= [];
        promises.push(Promise.resolve(result));
      }
    }
  } catch (err) {
    if (promises === null) {
      throw err;
    }

    return rejectAfterAll(promises, err);
  }

  return promises === null ? returnValue : waitForAll(promises, returnValue);
}

export { mapAfterAllReturn };
