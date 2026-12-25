import type { AnyModelConstructor, Model, ModelClass } from 'objection';

/**
 * Optimistic locking: every update raises a version column, and a write that
 * gives the version it read only changes the row if the row still has it.
 * Otherwise it rejects with an `OptimisticLockError`, whose `statusCode` is 409.
 *
 * ```ts
 * class Movie extends optimisticLock()(Model) {
 *   static tableName = 'movies';
 * }
 *
 * const movie = await Movie.query().findById(1);
 * await movie.$query().patch({ title: 'The Longest Night' });
 * await Movie.query().patchAndFetchById(1, { title: 'Night', version: 2 });
 * ```
 */
declare function optimisticLock(
  options?: optimisticLock.OptimisticLockOptions,
): <MC extends AnyModelConstructor>(modelClass: MC) => optimisticLock.OptimisticLockModelClass<MC>;

declare namespace optimisticLock {
  export { optimisticLock, optimisticLock as default };

  export interface OptimisticLockOptions {
    /** The property of the version, an integer column. Defaults to `'version'`. */
    column?: string;
  }

  /** The model class that the plugin returns. */
  export type OptimisticLockModelClass<MC extends AnyModelConstructor> = MC & {
    /** The property of the option `column`. */
    readonly versionColumn: string;
  };

  /**
   * The rejection of a write that found no row with the version it gave: the
   * row was changed or deleted after that version was read.
   */
  export class OptimisticLockError extends Error {
    name: 'OptimisticLockError';
    statusCode: 409;
    /** The model class of the write. */
    modelClass: ModelClass<Model>;
    /** The version that the write gave. */
    version: number | string | bigint;
  }
}

export = optimisticLock;
