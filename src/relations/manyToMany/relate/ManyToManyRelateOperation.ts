import { isPostgres } from '../../../utils/knexUtils';
import { normalizeIds } from '../../../utils/normalizeIds';
import { RelateOperation } from '../../../queryBuilder/operations/RelateOperation';
import { raw } from '../../../queryBuilder/RawBuilder';
import type { RelationModel, RelationOperationOptions, RelationQueryBuilder } from '../../Relation';
import { assertOwnerModelsHaveProps, assertSingleOwner } from '../../RelationOwner';
import type { RelationOwner } from '../../RelationOwner';
import { relatableIds } from '../../relatableIds';
import { after } from '../../../utils/promiseUtils';
import type { ManyToManyRelation } from '../ManyToManyRelation';

class ManyToManyRelateOperation extends RelateOperation {
  declare opt: RelationOperationOptions<ManyToManyRelation>;
  declare relation: ManyToManyRelation;
  declare owner: RelationOwner;
  declare ids: object[];

  onAdd(builder: RelationQueryBuilder, args: unknown[]): boolean {
    this.input = args[0];
    // Without `arrayOutput`, these are id objects.
    this.ids = normalizeIds(args[0], this.relation.relatedProp) as object[];

    assertOwnerIsSingleItem(builder, this.owner, this.relation);
    assertOwnerModelsHaveProps(this.owner, this.relation, 'relate');
    return true;
  }

  onBefore2(builder: RelationQueryBuilder, result: unknown): unknown {
    const { relatedProp } = this.relation;

    return after(
      relatableIds(builder, this.relation, this.ids, (id) => relatedProp.getProps(id)),
      (ids) => {
        this.ids = ids;
        return result;
      },
    );
  }

  queryExecutor(builder: RelationQueryBuilder): RelationQueryBuilder {
    const joinModelClass = this.relation.getJoinModelClass(builder.knex())!;
    const ownerValues = this.owner.getSplitProps(this.relation);
    const joinModels: RelationModel[] = [];

    for (const ownerValue of ownerValues) {
      for (const relatedValue of this.ids) {
        const ownerKey = this._ownerKeyFor(ownerValue, relatedValue);
        joinModels.push(
          joinModelClass.fromJson(this.relation.createJoinModel(ownerKey, relatedValue)),
        );
      }
    }

    return joinModelClass
      .query()
      .childQueryOf(builder)
      .modify((query: RelationQueryBuilder) => {
        if (!this.opt.dontCopyReturning) {
          query.copyFrom(builder, /returning/);
        }

        if (!this.opt.dontCopyOnConflict) {
          query.copyFrom(builder, /onConflict|ignore|merge/);
        }
      })
      .runBefore((_: unknown, builder: RelationQueryBuilder) => {
        return this.relation.executeJoinTableBeforeInsert(joinModels, builder.context(), null);
      })
      .insert(joinModels)
      .runAfter((models: unknown) => {
        return Array.isArray(models) ? models.length : 1;
      });
  }

  // The key of the owner in the join row of `related`. Only the database knows the
  // key of an owner that a query finds, so it compares the columns that both keys
  // of the join table have, like a `tenantId`: the join row gets the value of
  // `related` in them. The other columns are null when the owner has another value,
  // as the owner of the join row would be another one, with the same id.
  _ownerKeyFor(ownerValues: unknown[], related: Record<string, any>): unknown[] {
    const { ownerProp, relatedProp, joinTableSharedKeys } = this.relation;

    if (!this.owner.isQueryBuilder || joinTableSharedKeys.length === 0) {
      return ownerValues;
    }

    return (ownerValues as RelationQueryBuilder[]).map((query, i) => {
      const conditions = joinTableSharedKeys
        .map(([ownerIndex, relatedIndex]) => [
          ownerProp.ref(query, ownerIndex),
          relatedProp.getProp(related, relatedIndex),
        ])
        .filter(([, value]) => value !== undefined);

      return conditions.length === 0
        ? query
        : query
            .clone()
            .clearSelect()
            .select(
              raw(`case when ${conditions.map(() => '? = ?').join(' and ')} then ? end`, [
                ...conditions.flat(),
                ownerProp.ref(query, i),
              ]),
            );
    });
  }
}

function assertOwnerIsSingleItem(
  builder: RelationQueryBuilder,
  owner: RelationOwner,
  relation: ManyToManyRelation,
): void {
  const { isModels, isIdentifiers, isQueryBuilder } = owner;

  if (isPostgres(builder.$$fields.knex())) {
    if (!isModels && !isIdentifiers && !isQueryBuilder) {
      throw new Error(
        'Parent must be a list of identifiers or a list of models when relating a ManyToManyRelation',
      );
    }
  } else {
    assertSingleOwner(owner, relation, 'relate', 'ManyToManyRelation', 'insert');
  }
}

export { ManyToManyRelateOperation };
