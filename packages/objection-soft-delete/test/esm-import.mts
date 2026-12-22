// The default import of the README, from an ES module.
import { Model } from 'objection';
import softDelete from '@abedmurrar/objection-soft-delete';

export class Poster extends softDelete({ column: 'removedAt' })(Model) {
  static tableName = 'posters';
}

export const posters = Poster.query().withDeleted();
