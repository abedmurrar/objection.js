import { RelationInsertOperation } from '../RelationInsertOperation';
import { BelongsToOneRelateOperation } from './BelongsToOneRelateOperation';
import { InsertGraphOperation } from '../../queryBuilder/operations/InsertGraphOperation';
import type { RelationQueryBuilder } from '../Relation';
import { assertOwnerModelsHaveProps, assertReturnedId } from '../RelationOwner';

class BelongsToOneInsertOperation extends RelationInsertOperation {
  // Its query is the insert of its rows alone, so the SQL cache takes it.
  static readonly insertsRowsOnly = true;

  onAdd(builder: RelationQueryBuilder, args: unknown[]): boolean {
    const retVal = super.onAdd(builder, args);

    if (this.models.length > 1) {
      throw this.relation.createError('can only insert one model to a BelongsToOneRelation');
    }

    // The owner row is patched by its id after the related row is inserted.
    assertOwnerModelsHaveProps(
      this.owner,
      this.relation,
      'insert',
      this.relation.ownerModelClass.getIdRelationProperty(),
    );

    return retVal;
  }

  async onAfter1(builder: RelationQueryBuilder, ret: unknown) {
    const inserted = await super.onAfter1(builder, ret);

    // A query resolved without executing it, e.g. with `resolve()`, inserted
    // nothing. `insertGraph()` resolves the query itself, but always inserts
    // the graph. An empty array has no row to relate.
    if (
      this.models.length === 0 ||
      (!builder.isExecutable() && !builder.has(InsertGraphOperation))
    ) {
      return inserted;
    }

    if (!builder.has(/onConflict/)) {
      assertReturnedId(this.models[0], this.relation.relatedProp, this.relation);
    }

    const relateOp = new BelongsToOneRelateOperation('relate', {
      relation: this.relation,
      owner: this.owner,
    });

    if (this.assignResultToOwner && this.owner.isModels) {
      for (const owner of this.owner.modelArray) {
        owner.$setRelated(this.relation, inserted);
      }
    }

    relateOp.onAdd(builder, [inserted]);
    await relateOp.queryExecutor(builder);

    return inserted;
  }
}

export { BelongsToOneInsertOperation };
