import { RelationDeleteOperation } from '../RelationDeleteOperation';
import type { RelationQueryBuilder } from '../Relation';
import { clearedKeyIndexes } from '../unrelateKeys';

class BelongsToOneDeleteOperation extends RelationDeleteOperation {
  onAfter1(builder: RelationQueryBuilder, result: unknown): unknown {
    // A query resolved without executing it, e.g. with `none()`, deleted
    // nothing, so the owners are left untouched.
    if (this.owner.isModels && !builder.isExplicitlyResolvedOrRejected()) {
      const { ownerProp, ownerModelClass } = this.relation;
      const keyIndexes = clearedKeyIndexes(this.relation, ownerProp, ownerModelClass);

      for (const owner of this.owner.modelArray) {
        for (const i of keyIndexes) {
          ownerProp.setProp(owner, i, null);
        }
      }
    }

    return result;
  }
}

export { BelongsToOneDeleteOperation };
