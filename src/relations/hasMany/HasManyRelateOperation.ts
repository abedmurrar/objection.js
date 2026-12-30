import { withWhereScope } from '../../queryBuilder/whereScopes';
import { normalizeIds } from '../../utils/normalizeIds';
import { RelateOperation } from '../../queryBuilder/operations/RelateOperation';
import type { Relation, RelationQueryBuilder } from '../Relation';
import { assertOwnerModelsHaveProps, assertSingleOwner, isQueryBuilder } from '../RelationOwner';
import type { RelationOwner } from '../RelationOwner';
import { copyRelatedFilters } from './copyRelatedFilters';

class HasManyRelateOperation extends RelateOperation {
  declare relation: Relation;
  declare owner: RelationOwner;

  onAdd(_: RelationQueryBuilder, args: unknown[]): boolean {
    this.input = args[0];

    this.ids = normalizeIds(args[0], this.relation.relatedModelClass.getIdRelationProperty(), {
      arrayOutput: true,
    });

    assertSingleOwner(this.owner, this.relation, 'relate', 'HasManyRelation', 'update');
    assertOwnerModelsHaveProps(this.owner, this.relation, 'relate');
    return true;
  }

  queryExecutor(builder: RelationQueryBuilder): RelationQueryBuilder {
    const patch = {};
    const relatedProp = this.relation.relatedProp;
    const ownerValues = this.owner.getSplitProps(builder, this.relation);

    relatedProp.forEach((i) => {
      relatedProp.patch(patch, i, ownerValues[0][i]);
    });

    const query = this.relation.relatedModelClass.query().childQueryOf(builder).patch(patch);

    copyRelatedFilters(builder, query, this.relation);
    query.findByIds(this.ids);
    withWhereScope(query, () => query.modify(this.relation.modify));

    // The owner of `for(query)` may not be there, or have no key. Its subquery is
    // null then, which would take the rows from the owner that they have.
    for (const value of ownerValues[0]) {
      if (isQueryBuilder(value)) {
        withWhereScope(query, () =>
          query.whereRaw('? is not null', [(value as RelationQueryBuilder).clone()]),
        );
      }
    }

    return query;
  }
}

export { HasManyRelateOperation };
