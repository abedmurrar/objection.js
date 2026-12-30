import { RelationInsertOperation } from '../RelationInsertOperation';
import type { RelationQueryBuilder } from '../Relation';
import { assertOwnerModelsHaveProps, assertSingleOwner } from '../RelationOwner';
import { isQueryProp, removeOverriddenQueryProps } from '../../model/modelQueryProps';
import { renewModels } from '../../queryBuilder/operations/writeInput';
import { toKnexSubquery } from '../../queryBuilder/transformations/toKnexSubquery';
import { asArray } from '../../utils/objectUtils';

class HasManyInsertOperation extends RelationInsertOperation {
  // Its query is the insert of its rows alone, so the SQL cache takes it.
  static readonly insertsRowsOnly = true;

  onAdd(builder: RelationQueryBuilder, args: unknown[]): boolean {
    const retVal = super.onAdd(builder, args);
    assertSingleOwner(this.owner, this.relation, 'insert', 'HasManyRelation', 'insert');
    assertOwnerModelsHaveProps(this.owner, this.relation, 'insert');

    const ownerValues = this.owner.getSplitProps(this.relation);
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

  onBefore2(builder: RelationQueryBuilder, result: unknown): Promise<unknown> {
    // An owner that is a model gave the rows its key in `onAdd()`.
    if (this.owner.isModels) {
      return super.onBefore2(builder, result);
    }

    renewModels(this, builder);

    const reading = this.returnsIds(builder.knex()) ? undefined : this.readOwnerKey(builder);

    return reading
      ? reading.then(() => super.onBefore2(builder, result))
      : super.onBefore2(builder, result);
  }

  // The key of an owner that is given as a query, like in `relatedQuery('movies')
  // .for(query)`, is written as a subquery, and the models don't have it. When it's
  // part of their id, like the `tenantId` of `['tenantId', 'id']`, the rows couldn't be
  // fetched after the insert, nor have related rows in a graph. So the key is read
  // before the insert then. Returns `undefined` when there is nothing to read.
  readOwnerKey(builder: RelationQueryBuilder): Promise<void> | undefined {
    const { relatedProp, relatedModelClass } = this.relation;
    const idProps = relatedModelClass.getIdPropertyArray();
    const isFromQuery = (prop: string) => isQueryProp(this.models[0][prop]);

    if (
      this.owner.isModels ||
      this.models.length === 0 ||
      !relatedProp.props.some((prop) => idProps.includes(prop) && isFromQuery(prop))
    ) {
      return undefined;
    }

    return this.setOwnerKey(
      builder,
      relatedProp.props.flatMap((prop, i) =>
        relatedProp.isColumn(i) && isFromQuery(prop) ? [{ prop, column: relatedProp.cols[i] }] : [],
      ),
    );
  }

  async setOwnerKey(
    builder: RelationQueryBuilder,
    keys: { prop: string; column: string }[],
  ): Promise<void> {
    const [model] = this.models;
    const subqueries = keys.map(({ prop }, i) =>
      toKnexSubquery(model[prop], builder).as(`key${i}`),
    );
    const [row] = asArray(await builder.knex().queryBuilder().select(subqueries));
    const values = Object.values(row as Record<string, unknown>);

    for (const model of this.models) {
      model.$set(
        model.$parseDatabaseJson(
          Object.fromEntries(keys.map(({ column }, i) => [column, values[i]])),
        ),
      );
    }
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
