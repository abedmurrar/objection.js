import { normalizeIds } from '../../utils/normalizeIds';
import { RelateOperation } from '../../queryBuilder/operations/RelateOperation';
import type { Relation, RelationQueryBuilder } from '../Relation';
import type { RelationOwner } from '../RelationOwner';
import { assertOwnerModelsHaveProps } from '../RelationOwner';
import { relatableIds } from '../relatableIds';
import { after } from '../../utils/promiseUtils';

class BelongsToOneRelateOperation extends RelateOperation {
  declare relation: Relation;
  declare owner: RelationOwner;
  declare ids: unknown[][];
  // Whether a `where()` or a filter leaves the related row out.
  declare isExcluded: boolean;

  onAdd(_: RelationQueryBuilder, args: unknown[]): boolean {
    this.input = args[0];
    this.isExcluded = false;
    this.ids = normalizeIds(args[0], this.relation.relatedProp, { arrayOutput: true });

    assertOneId(this.ids);
    // The owner row is patched by its id.
    assertOwnerModelsHaveProps(
      this.owner,
      this.relation,
      'relate',
      this.relation.ownerModelClass.getIdRelationProperty(),
    );
    return true;
  }

  onBefore2(builder: RelationQueryBuilder, result: unknown): unknown {
    return after(
      relatableIds(builder, this.relation, this.ids, (id) => id),
      (ids) => {
        this.isExcluded = ids.length === 0;
        return result;
      },
    );
  }

  queryExecutor(builder: RelationQueryBuilder): RelationQueryBuilder {
    const patch = {};
    const ownerProp = this.relation.ownerProp;
    // Read before the models get the new key: a column of the key can be part of
    // the id, and the row is still stored with the old one.
    const ownerIdProp = this.relation.ownerModelClass.getIdRelationProperty();
    const ownerIds = this.owner.getProps(this.relation, ownerIdProp);

    ownerProp.forEach((i) => {
      const relatedValue = this.ids[0][i];

      if (this.owner.isModels && !this.isExcluded) {
        for (const owner of this.owner.modelArray) {
          ownerProp.setProp(owner, i, relatedValue);
        }
      }

      ownerProp.patch(patch, i, relatedValue);
    });

    const query = this.relation.ownerModelClass
      .query()
      .childQueryOf(builder)
      .patch(patch)
      .whereInComposite(ownerIdProp.refs(builder), ownerIds);

    return this.isExcluded ? query.resolve(0) : query;
  }

  clone(): this {
    const clone = super.clone();
    clone.isExcluded = this.isExcluded;
    return clone;
  }
}

function assertOneId(ids: unknown[]): void {
  if (ids.length > 1) {
    throw new Error('can only relate one model to a BelongsToOneRelation');
  }

  if (ids.length === 0) {
    throw new Error(
      'relate() of a BelongsToOneRelation needs an id, got an empty array. Use unrelate() to remove the related row.',
    );
  }
}

export { BelongsToOneRelateOperation };
