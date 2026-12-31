import { RelationInsertOperation } from '../../RelationInsertOperation';
import { ManyToManyRelateOperation } from '../relate/ManyToManyRelateOperation';
import { assertOwnerModelsHaveProps, assertReturnedId, isQueryBuilder } from '../../RelationOwner';
import { InsertGraphOperation } from '../../../queryBuilder/operations/InsertGraphOperation';
import type { RelationModel, RelationQueryBuilder } from '../../Relation';
import type { ManyToManyRelation } from '../ManyToManyRelation';

class ManyToManyInsertOperation extends RelationInsertOperation {
  // Its query is the insert of its rows alone, so the SQL cache takes it.
  static readonly insertsRowsOnly = true;

  declare relation: ManyToManyRelation;

  onAdd(builder: RelationQueryBuilder, args: unknown[]): boolean {
    const retVal = super.onAdd(builder, args);
    // Before the related rows are inserted, which would otherwise be left
    // without join rows.
    assertOwnerModelsHaveProps(this.owner, this.relation, 'insert');
    this._assertNoSharedKeyConflicts();

    // Omit extra properties so that we don't try to insert
    // them to the related table. We don't actually remove them
    // from the objects, but simply mark them to be removed
    // from the inserted row.
    this.relation.omitExtraProps(this.models);

    return retVal;
  }

  _assertNoSharedKeyConflicts(): void {
    const { relation, owner } = this;

    if (relation.joinTableSharedKeys.length === 0) {
      return;
    }

    const owners = owner.getProps(relation);

    // The key of an owner that is found by a query isn't known yet.
    if (!isQueryBuilder(owners)) {
      for (const ownerValues of owners as unknown[][]) {
        for (const model of this.models) {
          relation.assertNoSharedKeyConflict(ownerValues, model);
        }
      }
    }
  }

  async onAfter1(builder: RelationQueryBuilder, ret: unknown) {
    const inserted = await super.onAfter1(builder, ret);

    // A query resolved without executing it, e.g. with `resolve()`, inserted nothing,
    // and `onConflict()` can ignore rows.
    if (
      (builder.isExecutable() || builder.has(InsertGraphOperation)) &&
      !builder.has(/onConflict/)
    ) {
      for (const model of this.models) {
        assertReturnedId(model, this.relation.relatedProp, this.relation);
      }
    }

    const relateOp = new ManyToManyRelateOperation('relate', {
      dontCopyReturning: true,
      dontCopyOnConflict: true,
      relation: this.relation,
      owner: this.owner,
    });

    const modelsToRelate = inserted.filter((it: RelationModel) => {
      return this.relation.relatedProp.hasProps(it);
    });

    if (this.assignResultToOwner && this.owner.isModels) {
      for (const owner of this.owner.modelArray) {
        owner.$appendRelated(this.relation, inserted);
      }
    }

    if (modelsToRelate.length === 0) {
      return inserted;
    }

    relateOp.onAdd(builder, [modelsToRelate]);
    await relateOp.queryExecutor(builder);

    return inserted;
  }
}

export { ManyToManyInsertOperation };
