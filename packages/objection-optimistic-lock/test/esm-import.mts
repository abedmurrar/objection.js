// The default import of the README, from an ES module.
import { Model } from 'objection';
import optimisticLock, { OptimisticLockError } from '@abedmurrar/objection-optimistic-lock';

export class Poster extends optimisticLock({ column: 'revision' })(Model) {
  static tableName = 'posters';
}

export const isConflict = (err: unknown) => err instanceof OptimisticLockError;
