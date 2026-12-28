import { UnrelateOperation } from '../../queryBuilder/operations/UnrelateOperation';
import {
  OrderAndRangeSelector,
  RangeSelector,
} from '../../queryBuilder/operations/filterJoinedWriteByIds';
import { isMySql } from '../../utils/knexUtils';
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
              .childQueryOf(builder, { fork: true })
              .alias(relation.name),
            owner,
          )
          .copyFrom(builder, JoinSelector)
          .copyFrom(builder, WhereSelector)
          .copyFrom(builder, OrderAndRangeSelector);

        relatedQuery.clearSelect().select(relation.relatedProp.refs(relatedQuery));

        if (isMySql(builder.unsafeKnex())) {
          // The query reads the keys of the owners from their table, which MySQL
          // doesn't allow in an update of it, not even in a derived table when
          // it's in a subquery there. So the related keys are fetched first.
          query.runBefore(async (_: unknown, query: RelationQueryBuilder) => {
            // The raw rows: no models, so that no hooks run for them.
            const rows: Record<string, unknown>[] = await relatedQuery.toKnexQuery();
            query.whereInComposite(
              ownerProp.refs(query),
              rows.map((row) => Object.values(row)),
            );
          });
        } else {
          query.whereInComposite(ownerProp.refs(query), relatedQuery);
        }
      } else {
        query.whereExists(
          ownerModelClass
            .relatedQuery(relation.name)
            .childQueryOf(builder)
            .copyFrom(builder, JoinSelector)
            .copyFrom(builder, WhereSelector),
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
