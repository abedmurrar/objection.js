import { UnrelateOperation } from '../../queryBuilder/operations/UnrelateOperation';
import {
  notFromContext,
  OrderAndRangeSelector,
  RangeSelector,
} from '../../queryBuilder/operations/filterJoinedWriteByIds';
import type { Relation, RelationQueryBuilder } from '../Relation';
import type { RelationOwner } from '../RelationOwner';
import type { Model } from '../../model/Model';
import { unrelateKeyIndexes } from '../unrelateKeys';

class BelongsToOneUnrelateOperation extends UnrelateOperation {
  declare relation: Relation;
  declare owner: RelationOwner;

  queryExecutor(builder: RelationQueryBuilder): RelationQueryBuilder {
    const { relation, owner } = this;
    const { ownerProp, ownerModelClass } = relation;
    const patch = {};
    const keyIndexes = unrelateKeyIndexes(relation, ownerProp, ownerModelClass);

    for (const i of keyIndexes) {
      ownerProp.patch(patch, i, null);
    }

    const ownerIdProp = ownerModelClass.getIdRelationProperty();
    const ownerRefs = ownerIdProp.refs(builder);
    const ownerIds = owner.getProps(relation, ownerIdProp);
    const { JoinSelector, WhereSelector } = builder.constructor;
    const isLimited = builder.has(RangeSelector);
    const isFiltered =
      isLimited || !!relation.modify || builder.has(WhereSelector) || builder.has(JoinSelector);

    const clearOwnerKeys = (owners: Model[]): void => {
      for (const owner of owners) {
        for (const i of keyIndexes) {
          ownerProp.setProp(owner, i, null);
        }
      }
    };

    const query = ownerModelClass
      .query()
      .childQueryOf(builder)
      .patch(patch)
      .whereInComposite(ownerRefs, ownerIds);

    if (!isFiltered) {
      if (owner.isModels) {
        clearOwnerKeys(owner.modelArray);
      }
    } else {
      // We are creating a query to the related items. So any `where` statements
      // and the relation's `modify` must filter the *related* items, not the
      // root query above, which is actually for the owners.
      if (isLimited) {
        // The order, the limit and the offset pick from the related rows of all
        // owners. The related table has the name of the relation, as in the
        // subquery below. Forked, so that the owners' table doesn't get it too
        // when it's the same one.
        const relatedQuery = relation
          .findQuery(
            relation.relatedModelClass
              .query()
              .childQueryOf(query, { fork: true })
              .copySettingsOf(builder)
              .alias(relation.name),
            owner,
          )
          .copyFrom(builder, notFromContext(builder, JoinSelector))
          .copyFrom(builder, notFromContext(builder, WhereSelector))
          .copyFrom(builder, notFromContext(builder, OrderAndRangeSelector));

        relatedQuery.clearSelect().select(relation.relatedProp.refs(relatedQuery));
        query.whereInComposite(ownerProp.refs(query), relatedQuery);
      } else {
        query.whereExists(
          ownerModelClass
            .relatedQuery(relation.name)
            .childQueryOf(builder)
            .copySettingsOf(builder)
            .copyFrom(builder, notFromContext(builder, JoinSelector))
            .copyFrom(builder, notFromContext(builder, WhereSelector)),
        );
      }

      if (owner.isModels) {
        // Only clear the keys of the owner models whose related row matched.
        // Unless all or none did, read back which ones the query unrelated.
        query.runAfter(async (numUnrelated: number) => {
          if (numUnrelated === ownerIds.length) {
            clearOwnerKeys(owner.modelArray);
          } else if (numUnrelated > 0) {
            const keysQuery = ownerModelClass
              .query()
              .childQueryOf(builder)
              .findOptions({ dontCallFindHooks: true });
            const table = keysQuery.tableRefFor(ownerModelClass);
            // Select the whole columns, also for JSON field expressions.
            const rows: Model[] = await keysQuery
              .select([...ownerRefs, ...ownerProp.cols.map((col) => `${table}.${col}`)])
              .whereInComposite(ownerRefs, ownerIds);
            const unrelatedIds = new Set(
              rows.filter((row) => !ownerProp.hasProps(row)).map((row) => row.$idKey()),
            );

            clearOwnerKeys(owner.modelArray.filter((owner) => unrelatedIds.has(owner.$idKey())));
          }

          return numUnrelated;
        });
      }
    }

    return query;
  }
}

export { BelongsToOneUnrelateOperation };
