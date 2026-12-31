import { withWhereScope } from '../../queryBuilder/whereScopes';
import { FindByIdOperation } from '../../queryBuilder/operations/FindByIdOperation';
import { FindByIdsOperation } from '../../queryBuilder/operations/FindByIdsOperation';
import {
  OrderAndRangeSelector,
  RangeSelector,
} from '../../queryBuilder/operations/filterJoinedWriteByIds';
import type { ReferenceBuilder } from '../../queryBuilder/ReferenceBuilder';
import { isMariaDbBefore } from '../../queryBuilder/transformations/toKnexSubquery';
import { isMariaDb, isMySql } from '../../utils/knexUtils';
import { isPlainObject } from '../../utils/objectUtils';
import { ManyToManyFindOperation } from './find/ManyToManyFindOperation';
import type { RelationOperationOptions, RelationQueryBuilder } from '../Relation';
import type { RelationOwner } from '../RelationOwner';
import type { ManyToManyRelation } from './ManyToManyRelation';

// What the mixin needs from the operation class it extends (one of the
// ManyToMany*OperationBase classes).
interface ManyToManyModifyOperation {
  relation: ManyToManyRelation;
  owner: RelationOwner;
  // Whether the operation writes join rows (unrelate, or a patch with join
  // table extras), and whether it writes only those (unrelate).
  readonly modifiesJoinTable: boolean;
  readonly modifiesJoinTableOnly: boolean;
  // Patches that fetch the ids of the related rows to update first, and the
  // ids, see `ManyToManyUpdateOperationBase`.
  readonly fetchesRelatedIds?: boolean;
  readonly relatedIds?: unknown[][] | null;
  readonly queryBatch?: unknown[][] | null;
  createRelatedIdsQuery?(
    builder: RelationQueryBuilder,
    filterQuery: RelationQueryBuilder,
  ): RelationQueryBuilder;
  onAdd(builder: RelationQueryBuilder, args: unknown[]): boolean;
  onBuild(builder: RelationQueryBuilder): void;
  clone(): this;
  applyModifyFilterForRelatedTable(builder: RelationQueryBuilder): RelationQueryBuilder;
  applyModifyFilterForJoinTable(builder: RelationQueryBuilder): RelationQueryBuilder;
}

// An operation that the mixin was applied to.
interface ManyToManyModifyMixinOperation extends ManyToManyModifyOperation {
  createModifyFilterSubquery(builder: RelationQueryBuilder): RelationQueryBuilder;
  applyIdFilterForRelatedTable(
    builder: RelationQueryBuilder,
    ids: unknown[][] | RelationQueryBuilder,
  ): RelationQueryBuilder;
}

// A mixin's base class must have a constructor that takes `...args: any[]`.
export type ManyToManyModifyOperationClass = new (...args: any[]) => ManyToManyModifyOperation;

// This mixin contains the shared code of the update, patch, delete and unrelate
// operations of ManyToManyRelation. Relate only inserts join rows, and doesn't use it.
//
// The most important thing this mixin does is that it moves the filters from the main query
// into a subquery and then adds a single where clause that uses the subquery. This is done so
// that we are able to `innerJoin` the join table to the query. Most SQL engines don't allow
// joins in updates or deletes. Join table is joined so that queries can reference the join
// table columns.
//
// The join rows are filtered separately, by a subquery for each join row, so
// that only the join rows that match the filters are modified (#1853).
const ManyToManyModifyMixin = <T extends ManyToManyModifyOperationClass>(Operation: T) => {
  return class extends Operation {
    declare modifyFilterSubquery: RelationQueryBuilder | null;
    declare joinRowFilterSubquery: RelationQueryBuilder | null;
    // Selects the join rows of an unrelate with a limit or an offset.
    declare limitedJoinRowsQuery: RelationQueryBuilder | null;
    declare skipRelationFilter: boolean;
    declare joinRowRelatedIds: unknown[] | null;

    // The arguments of the operation class this mixin is applied to.
    constructor(...args: any[]) {
      super(...args);
      this.modifyFilterSubquery = null;
      this.joinRowFilterSubquery = null;
      this.limitedJoinRowsQuery = null;
      this.skipRelationFilter = false;
      this.joinRowRelatedIds = null;
    }

    // `upsertGraph()` sets `skipRelationFilter` for the rows it deletes,
    // unrelates and patches. They are known to be related to the owner, so
    // they keep their own filters, like the ids of `findByIds()`, and the join
    // rows are filtered by the ids of both sides, see `relatedIdsOfFilters()`.
    // A subquery that joins the join table deadlocks concurrent updates on
    // MySQL (#135).
    onAdd(builder: RelationQueryBuilder, args: unknown[]): boolean {
      this.skipRelationFilter = builder.$$fields.context.options.skipRelationFilter;
      return super.onAdd(builder, args);
    }

    // Unrelate doesn't execute the main query, and updates of rows that are
    // known to be related, like the patches of `upsertGraph()`, keep their own
    // filters (#135).
    get modifyMainQuery(): boolean {
      return !this.modifiesJoinTableOnly && !this.skipRelationFilter;
    }

    // The filters are copied to the subqueries below.
    get buildsAfterHooks(): boolean {
      return true;
    }

    get hasConditionsInSubquery(): boolean {
      return this.modifyMainQuery;
    }

    // At this point `builder` should only have the user's own wheres and joins. There can
    // be other operations (like orderBy) too, but those are meaningless with modify operations.
    onBuild(builder: RelationQueryBuilder) {
      if (this.modifiesJoinTableOnly && this.skipRelationFilter) {
        this.joinRowRelatedIds = this.relatedIdsOfFilters(builder);
      }

      if (this.modifiesJoinTableOnly && builder.has(RangeSelector)) {
        this.limitedJoinRowsQuery = this.createLimitedJoinRowsQuery(builder);
      }

      // Patches that skip the relation filter filter the join rows by ids
      // themselves, and by the other conditions of the query when it has some,
      // like those of a filter that only applies to writes.
      if (
        this.modifiesJoinTable &&
        this.joinRowRelatedIds === null &&
        this.limitedJoinRowsQuery === null &&
        (!this.skipRelationFilter || this.modifiesJoinTableOnly || findIdsFilter(builder).hasOthers)
      ) {
        this.joinRowFilterSubquery = this.createJoinRowFilterSubquery(builder);
      }

      if (this.modifyMainQuery) {
        this.modifyFilterSubquery = this.createModifyFilterSubquery(builder);

        // We can now remove the where and join statements from the main query.
        this.removeFiltersFromMainQuery(builder);

        // Add a single where clause that uses the created subquery. Patches
        // that fetch the ids of the related rows first are executed in
        // batches of the ids instead, see `queryBatches()` (dito #161). The
        // callback reads the batch when the statement is built.
        withWhereScope(builder, () => {
          if (this.fetchesRelatedIds) {
            builder.where((whereBuilder: RelationQueryBuilder) => {
              if (this.queryBatch) {
                this.applyIdFilterForRelatedTable(whereBuilder, this.queryBatch);
              } else {
                this.applyModifyFilterForRelatedTable(whereBuilder);
              }
            });
          } else {
            this.applyModifyFilterForRelatedTable(builder);
          }
        });
      }

      return super.onBuild(builder);
    }

    createModifyFilterSubquery(builder: RelationQueryBuilder): RelationQueryBuilder {
      const relatedModelClass = this.relation.relatedModelClass;
      const builderClass = builder.constructor;

      // Create an empty subquery.
      const modifyFilterSubquery = relatedModelClass
        .query()
        .childQueryOf(builder)
        .copySettingsOf(builder);

      // Add the necessary joins and wheres so that only rows related to
      // `this.owner` are selected.
      this.relation.findQuery(modifyFilterSubquery, this.owner);

      // Copy all where and join statements from the main query to the subquery.
      modifyFilterSubquery
        .copyFrom(builder, builderClass.WhereSelector)
        .copyFrom(builder, builderClass.JoinSelector);

      if (this.limitsFilterSubquery(builder)) {
        modifyFilterSubquery.copyFrom(builder, OrderAndRangeSelector);
      }

      return modifyFilterSubquery.clearSelect();
    }

    // The order, the limit and the offset pick the related rows in the filter
    // subquery, where the join table is: they can use its columns, and knex
    // leaves them out of updates and deletes on most databases. Writes that
    // fetch the ids of the related rows first pick them there, see
    // `createRelatedIdsQuery()`.
    limitsFilterSubquery(builder: RelationQueryBuilder): boolean {
      return !this.fetchesRelatedIds && builder.has(RangeSelector);
    }

    removeFiltersFromMainQuery(builder: RelationQueryBuilder): void {
      const builderClass = builder.constructor;

      if (this.limitsFilterSubquery(builder)) {
        builder.clear(OrderAndRangeSelector);
      }

      builder.clear(builderClass.WhereSelector);
      builder.clear(builderClass.JoinSelector);
    }

    applyModifyFilterForRelatedTable(builder: RelationQueryBuilder): RelationQueryBuilder {
      const idRefs = this.relation.relatedModelClass.getIdRelationProperty().refs(builder);
      const subquery = this.modifyFilterSubquery!.clone().select(idRefs);

      if (picksRowsFirst(builder, subquery)) {
        subquery.forUpdate(subquery.tableRef());
      }

      return builder.whereInComposite(idRefs, subquery);
    }

    applyIdFilterForRelatedTable(
      builder: RelationQueryBuilder,
      ids: unknown[][] | RelationQueryBuilder,
    ): RelationQueryBuilder {
      const idRefs = this.relation.relatedModelClass.getIdRelationProperty().refs(builder);
      return builder.whereInComposite(idRefs, ids);
    }

    // Only modifies the join rows of the owner whose related row matches the
    // filters (#1853).
    applyModifyFilterForJoinTable(builder: RelationQueryBuilder): RelationQueryBuilder {
      if (this.joinRowRelatedIds !== null) {
        return this.applyRelatedIdFilterForJoinTable(builder);
      }

      if (this.limitedJoinRowsQuery !== null) {
        return builder.whereInComposite(this.joinRowKeyRefs(builder), this.limitedJoinRowsQuery);
      }

      const joinTableOwnerRefs = this.relation.joinTableOwnerProp.refs(builder);
      const ownerValues = this.owner.getProps(this.relation);

      return builder
        .whereInComposite(joinTableOwnerRefs, ownerValues)
        .whereExists(this.joinRowFilterSubquery!);
    }

    // Selects the keys of the join rows of the related rows that a find with
    // the same order, limit and offset returns. Join rows with the same keys
    // can't be told apart, as a join table doesn't need an id.
    createLimitedJoinRowsQuery(builder: RelationQueryBuilder): RelationQueryBuilder {
      const query = this.createModifyFilterSubquery(builder);
      return query.select(this.joinRowKeyRefs(query));
    }

    // The columns of the join table that refer to the owner and the related
    // row. A column can be part of both keys, like a `tenant_id` of both the
    // owner and the related rows. The rows of a select have each column once,
    // so the list of columns needs it once too.
    joinRowKeyRefs(builder: RelationQueryBuilder): ReferenceBuilder[] {
      const { joinTableOwnerProp, joinTableRelatedProp } = this.relation;
      return uniqueColumnRefs([
        ...joinTableOwnerProp.refs(builder),
        ...joinTableRelatedProp!.refs(builder),
      ]);
    }

    // The join rows of the owner and the related ids.
    applyRelatedIdFilterForJoinTable(builder: RelationQueryBuilder): RelationQueryBuilder {
      return builder
        .whereInComposite(
          this.relation.joinTableOwnerProp.refs(builder),
          this.owner.getProps(this.relation),
        )
        .whereInComposite(
          this.relation.joinTableRelatedProp!.refs(builder),
          this.joinRowRelatedIds,
        );
    }

    // The ids of an unrelate of rows that are known to be related, like the
    // unrelates of `upsertGraph()`, when they are its only filter. The join
    // rows are then filtered by these ids, without a subquery of the related
    // table: on MySQL the subquery locks the related rows, and deadlocks with
    // concurrent deletes of them that cascade to the join table. Null if the
    // relation has its own filter, doesn't join the ids of the related table,
    // or the query has other filters.
    relatedIdsOfFilters(builder: RelationQueryBuilder): unknown[] | null {
      const { relation } = this;
      const idColumns = relation.relatedModelClass.getIdColumnArray();
      const relatedColumns = relation.relatedProp.cols;

      if (
        relation.modify ||
        idColumns.length !== relatedColumns.length ||
        idColumns.some((column, i) => column !== relatedColumns[i])
      ) {
        return null;
      }

      const { idsFilter, hasOthers } = findIdsFilter(builder);
      const ids = idsFilter instanceof FindByIdsOperation ? idsFilter.ids : null;

      if (hasOthers || !Array.isArray(ids) || ids.length === 0 || !ids.every(isSimpleFilterArg)) {
        return null;
      }

      return ids;
    }

    // Selects the related row of a join row if it matches the filters. The
    // join table isn't joined, so that the filters on its columns apply to the
    // join row of the outer query.
    createJoinRowFilterSubquery(builder: RelationQueryBuilder): RelationQueryBuilder {
      const { relation } = this;
      const builderClass = builder.constructor;
      const subquery = relation.relatedModelClass
        .query()
        .childQueryOf(builder)
        .copySettingsOf(builder);
      const joinTableRef = builder.tableRefFor(relation.joinTable!);

      withWhereScope(subquery, () => {
        relation.relatedProp.forEach((i: number) => {
          const relatedRef = relation.relatedProp.ref(subquery, i);
          const joinTableRelatedRef = relation.joinTableRelatedProp!.ref(subquery, i);

          subquery.where(relatedRef, joinTableRelatedRef.table(joinTableRef));
        });
      });

      return relation
        .applyModify(subquery)
        .copyFrom(builder, builderClass.WhereSelector)
        .copyFrom(builder, builderClass.JoinSelector)
        .select(1);
    }

    toFindOperation(builder: RelationQueryBuilder): ManyToManyFindOperation {
      const opt = {
        relation: this.relation,
        owner: this.owner,
      };

      if (this.modifyMainQuery && this.modifyFilterSubquery) {
        // `onBuild()` has already moved the main query's filters into the
        // subquery and removed them. Apply them to the find query too (#2266).
        // The options are kept by clones of the operation.
        return new ManyToManyModifyFindOperation('find', {
          ...opt,
          modifyOperation: this,
        } as RelationOperationOptions<ManyToManyRelation>);
      } else if (this.fetchesRelatedIds && builder.has(RangeSelector)) {
        return new ManyToManyLimitedPatchFindOperation('find', {
          ...opt,
          modifyOperation: this,
        } as RelationOperationOptions<ManyToManyRelation>);
      } else {
        return new ManyToManyFindOperation('find', opt);
      }
    }

    clone(): this {
      const clone = super.clone();
      clone.modifyFilterSubquery = this.modifyFilterSubquery;
      clone.joinRowFilterSubquery = this.joinRowFilterSubquery;
      clone.limitedJoinRowsQuery = this.limitedJoinRowsQuery;
      clone.skipRelationFilter = this.skipRelationFilter;
      clone.joinRowRelatedIds = this.joinRowRelatedIds;
      return clone;
    }
  };
};

// The find query of `asFindQuery()`, with the filters that the modify
// operation moved into its subquery.
class ManyToManyModifyFindOperation extends ManyToManyFindOperation {
  onBuild(builder: RelationQueryBuilder): void {
    super.onBuild(builder);

    // Once the patch has fetched the ids of the related rows, it finds them by
    // these, as the patch can change what its filters read (dito #161).
    const { modifyOperation } = this.opt as { modifyOperation: ManyToManyModifyMixinOperation };
    const { relatedIds } = modifyOperation;

    withWhereScope(builder, () => {
      if (relatedIds) {
        modifyOperation.applyIdFilterForRelatedTable(builder, relatedIds);
      } else {
        modifyOperation.applyModifyFilterForRelatedTable(builder);
      }
    });
  }
}

// The find query of `asFindQuery()` in a hook that runs before a patch with join table
// extras and a limit. The limit of the patch counts the related rows, and a find with
// it counts the joined rows, of which a related row can have several. So the related
// rows are picked like the patch picks them, see `createRelatedIdsQuery()`.
class ManyToManyLimitedPatchFindOperation extends ManyToManyFindOperation {
  onBuild(builder: RelationQueryBuilder): void {
    if (builder.isFind()) {
      const { modifyOperation } = this.opt as { modifyOperation: ManyToManyModifyMixinOperation };
      const filterQuery = modifyOperation.createModifyFilterSubquery(builder);
      const relatedIdsQuery = modifyOperation.createRelatedIdsQuery!(builder, filterQuery);

      builder.clear(RangeSelector);
      withWhereScope(builder, () => {
        modifyOperation.applyIdFilterForRelatedTable(builder, relatedIdsQuery);
      });
    }

    super.onBuild(builder);
  }
}

type IdsFilter = FindByIdOperation | FindByIdsOperation;

function isIdsFilter(op: unknown): op is IdsFilter {
  return op instanceof FindByIdsOperation || op instanceof FindByIdOperation;
}

// The first `findById()` or `findByIds()` of a query, and whether the query has
// joins or conditions besides it.
function findIdsFilter(builder: RelationQueryBuilder): {
  idsFilter: IdsFilter | null;
  hasOthers: boolean;
} {
  const { JoinSelector, WhereSelector } = builder.constructor;
  let idsFilter: IdsFilter | null = null;
  let hasOthers = builder.has(JoinSelector);

  builder.forEachOperation(WhereSelector, (op: unknown): boolean | void => {
    if (idsFilter === null && isIdsFilter(op)) {
      idsFilter = op;
    } else if (!isIdsFilter((op as { parentOperation: unknown }).parentOperation)) {
      hasOthers = true;
      return false;
    }
  });

  return { idsFilter, hasOthers };
}

// The references of `refs` without the ones to a column that an earlier one
// refers to.
function uniqueColumnRefs(refs: ReferenceBuilder[]): ReferenceBuilder[] {
  const seen = new Set<string>();

  return refs.filter((ref) => {
    const key = `${ref.tableName}.${ref.column}`;

    if (seen.has(key)) {
      return false;
    }

    seen.add(key);
    return true;
  });
}

// A value, a column reference, or an array or object of those: arguments that
// can't contain a subquery or raw SQL.
function isSimpleFilterArg(arg: unknown): boolean {
  if (arg === null || arg === undefined) {
    return true;
  }

  switch (typeof arg) {
    case 'string':
    case 'number':
    case 'boolean':
    case 'bigint':
      return true;
    case 'object':
      if (arg instanceof Date || Buffer.isBuffer(arg)) {
        return true;
      } else if ((arg as { isObjectionReferenceBuilder?: boolean }).isObjectionReferenceBuilder) {
        return true;
      } else if (Array.isArray(arg)) {
        return arg.every(isSimpleFilterArg);
      } else if (isPlainObject(arg)) {
        return Object.values(arg).every(isSimpleFilterArg);
      } else {
        return false;
      }
    default:
      // Functions (where groups and subquery callbacks) and symbols.
      return false;
  }
}

// Whether the database reads the subquery into a derived table, see
// `readsTableOfWrite()` and `limitedInSubquery()`. MySQL and MariaDB take shared locks
// of the rows for that, and exclusive ones when they write them. Two writes of the same
// rows both got the shared locks, and then waited for each other: a deadlock. So the
// subquery takes the exclusive ones.
function picksRowsFirst(builder: RelationQueryBuilder, subquery: RelationQueryBuilder): boolean {
  const knex = builder.$$fields.knex();

  return (
    isMySql(knex) &&
    (!isMariaDb(knex) ||
      subquery.has(RangeSelector) ||
      (builder.isDelete() && isMariaDbBefore(knex, 11, 1)))
  );
}

export { ManyToManyModifyMixin, isSimpleFilterArg };
