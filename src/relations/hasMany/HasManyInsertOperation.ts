import { RelationInsertOperation } from '../RelationInsertOperation';
import type { RelationQueryBuilder } from '../Relation';
import { assertOwnerModelsHaveProps, assertSingleOwner } from '../RelationOwner';
import { isQueryProp, removeOverriddenQueryProps } from '../../model/modelQueryProps';

class HasManyInsertOperation extends RelationInsertOperation {
  // Its query is the insert of its rows alone, so the SQL cache takes it.
  static readonly insertsRowsOnly = true;

  onAdd(builder: RelationQueryBuilder, args: unknown[]): boolean {
    const retVal = super.onAdd(builder, args);
    assertSingleOwner(this.owner, this.relation, 'insert', 'HasManyRelation', 'insert');
    assertOwnerModelsHaveProps(this.owner, this.relation, 'insert');

    const ownerValues = this.owner.getSplitProps(builder, this.relation);
    const relatedProp = this.relation.relatedProp;

    for (const model of this.models) {
      for (let j = 0, lp = relatedProp.size; j < lp; ++j) {
        relatedProp.setProp(model, j, ownerValues[0][j]);
      }

      // The foreign keys set here beat query properties given for them.
      removeOverriddenQueryProps(model);
    }

    return retVal;
  }

  async onAfter1(builder: RelationQueryBuilder, ret: unknown) {
    const inserted = await super.onAfter1(builder, ret);

    if (!this.owner.isModels) {
      this.removeOwnerQueries();
    }

    if (!this.assignResultToOwner) {
      return inserted;
    }

    if (this.owner.isModels) {
      for (const owner of this.owner.modelArray) {
        owner.$appendRelated(this.relation, inserted);
      }
    }

    return inserted;
  }

  // Without the owner model, like in `relatedQuery('pets').for(query)`, a
  // foreign key can be a query of the owner's key. The database has its value,
  // and the models are returned without it, like for a `raw()` value.
  removeOwnerQueries(): void {
    for (const model of this.models) {
      for (const prop of this.relation.relatedProp.props) {
        if (isQueryProp(model[prop])) {
          delete model[prop];
        }
      }
    }
  }
}

export { HasManyInsertOperation };
