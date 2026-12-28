import { withWhereScope } from '../../queryBuilder/whereScopes';
import { UnrelateOperation } from '../../queryBuilder/operations/UnrelateOperation';
import {
  OrderAndRangeSelector,
  RangeSelector,
} from '../../queryBuilder/operations/filterJoinedWriteByIds';
import type { Relation, RelationQueryBuilder } from '../Relation';
import type { RelationOwner } from '../RelationOwner';
import { unrelateKeyIndexes } from '../unrelateKeys';

class HasManyUnrelateOperation extends UnrelateOperation {
  declare relation: Relation;
  declare owner: RelationOwner;

  queryExecutor(builder: RelationQueryBuilder): RelationQueryBuilder {
    const patch = {};
    const relatedProp = this.relation.relatedProp;
    const ownerValues = this.owner.getProps(this.relation);
    const relatedRefs = relatedProp.refs(builder);

    for (const i of unrelateKeyIndexes(
      this.relation,
      relatedProp,
      this.relation.relatedModelClass,
    )) {
      relatedProp.patch(patch, i, null);
    }

    const query = this.relation.relatedModelClass.query().childQueryOf(builder).patch(patch);

    // An update can have joins, an order and a limit, see
    // `filterJoinedWriteByIds.ts`.
    query
      .copyFrom(builder, builder.constructor.JoinSelector)
      .copyFrom(builder, builder.constructor.WhereSelector);

    if (builder.has(RangeSelector)) {
      query.copyFrom(builder, OrderAndRangeSelector);
    }

    withWhereScope(query, () => query.whereInComposite(relatedRefs, ownerValues));
    withWhereScope(query, () => query.modify(this.relation.modify));

    return query;
  }
}

export { HasManyUnrelateOperation };
