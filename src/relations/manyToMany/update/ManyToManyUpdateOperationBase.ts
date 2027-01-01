import { withWhereScope } from '../../../queryBuilder/whereScopes';
import { withCounterColumn } from '../../../queryBuilder/CounterColumn';
import { UpdateOperation } from '../../../queryBuilder/operations/UpdateOperation';
import type * as WindowOrderModule from '../../../queryBuilder/operations/windowOrder';
import { chunk, isObject } from '../../../utils/objectUtils';
import { maxBoundValues } from '../../../utils/knexUtils';
import type { RelationOperationOptions, RelationQueryBuilder } from '../../Relation';
import type { RelationOwner } from '../../RelationOwner';
import type { ManyToManyRelation } from '../ManyToManyRelation';
import type { Model } from '../../../model/Model';

const LimitSelector = /^(limit|offset)$/;
const LimitAndOrderSelector = /^(orderBy\w*|limit|offset)$/;

// Set by the first update that needs it.
let windowOrderModule: typeof WindowOrderModule | undefined;

// The related rows are updated by their ids, so the order, the limit and the
// offset pick the ids, on every database: knex leaves them out of updates on
// the databases without a limit in updates, which then changed every row.
function hasLimit(builder: RelationQueryBuilder): boolean {
  return builder.has(LimitSelector);
}

// A query that selects from another one, which gets no conditions of its own:
// those that `filters()`, the `onBuild` hooks and plugins add to each query are
// for the table of its model class. The class is created when it's first needed,
// as `Model` requires this file.
let derivedTableClass: typeof Model | undefined;

function derivedTableQuery(builder: RelationQueryBuilder): RelationQueryBuilder {
  derivedTableClass ??= class extends (
    (require('../../../model/Model') as { Model: typeof Model }).Model
  ) {
    static tableName = 'objection_derived_table';
  };

  // The context is a copy, as the hooks of the other queries stay.
  return derivedTableClass
    .query()
    .childQueryOf(builder, { fork: true })
    .context({ onBuild: undefined });
}

// Whether the result of an update, a number or the rows of a `returning()`, says
// that it updated rows.
function hasUpdatedRows(result: unknown): boolean {
  return Array.isArray(result) ? result.length > 0 : isObject(result) || Number(result) > 0;
}

class ManyToManyUpdateOperationBase extends UpdateOperation {
  // Defined by `ManyToManyModifyMixin`, which every concrete class uses.
  declare applyModifyFilterForRelatedTable: (builder: RelationQueryBuilder) => RelationQueryBuilder;
  declare applyModifyFilterForJoinTable: (builder: RelationQueryBuilder) => RelationQueryBuilder;
  declare modifyFilterSubquery: RelationQueryBuilder | null;
  declare joinRowFilterSubquery: RelationQueryBuilder | null;
  declare modifyMainQuery: boolean;

  declare relation: ManyToManyRelation;
  declare owner: RelationOwner;

  declare hasExtraProps: boolean;
  declare joinTablePatch: Record<string, unknown>;
  // Set by `ManyToManyModifyMixin.onAdd()`.
  declare skipRelationFilter: boolean;

  // The query that selects the ids of the related rows to update, see
  // `fetchesRelatedIds`, and the ids it fetched when the query was executed.
  declare relatedIdsQuery: RelationQueryBuilder | null;
  declare relatedIds: unknown[][] | null;
  // The ids of the related rows that the statement being built updates.
  declare queryBatch: unknown[][] | null;
  // The number of join rows that a patch of only join table extras updated.
  declare numJoinRowsUpdated: number | null;

  // The most values of the related ids in one statement. Tests set it lower.
  static maxBatchValues: number | null = null;

  constructor(name: string, opt: RelationOperationOptions<ManyToManyRelation>) {
    super(name, opt);

    this.relation = opt.relation;
    this.owner = opt.owner;

    this.hasExtraProps = false;
    this.joinTablePatch = {};
    this.relatedIdsQuery = null;
    this.relatedIds = null;
    this.queryBatch = null;
    this.numJoinRowsUpdated = null;
  }

  // Only patches with join table extras write join rows.
  get modifiesJoinTable(): boolean {
    return this.hasExtraProps;
  }

  get modifiesJoinTableOnly(): boolean {
    return false;
  }

  // Patches with join table extras. The filters can read what the patch
  // changes in either table, so the ids of the related rows are fetched first,
  // then their join rows are updated while the filters still match them, and
  // then the related rows by their ids (dito #161). A patch of only join table
  // extras fetches them too, for `asFindQuery()` and `patchAndFetch()`, which
  // find the patched rows afterwards.
  get fetchesRelatedIds(): boolean {
    return this.hasExtraProps && this.modifyMainQuery;
  }

  onAdd(builder: RelationQueryBuilder, args: unknown[]): boolean {
    const obj = args[0] as Record<string, unknown>;

    // Copy all extra properties to the `joinTablePatch` object.
    for (const extra of this.relation.joinTableExtras) {
      if (extra.aliasProp in obj) {
        this.hasExtraProps = true;
        this.joinTablePatch[extra.joinTableProp] = withCounterColumn(
          obj[extra.aliasProp],
          extra.joinTableCol,
        );
      }
    }

    const res = super.onAdd(builder, args);

    if (this.hasExtraProps) {
      // Make sure we don't try to insert the extra properties
      // to the target table.
      this.relation.omitExtraProps([this.model]);
    }

    return res;
  }

  // Runs at the end of the `onBuild()` of `ManyToManyModifyMixin`, which has
  // created the filter subquery then.
  onBuild(builder: RelationQueryBuilder): void {
    if (this.fetchesRelatedIds) {
      this.relatedIdsQuery = this.createRelatedIdsQuery(
        builder,
        this.modifyFilterSubquery!.clone(),
      );
      builder.clear(LimitAndOrderSelector);
    }

    super.onBuild(builder);
  }

  // Selects the ids of the related rows to update from the filter subquery
  // itself: filtering the related table by them again lets Postgres pick plans
  // that run the subquery once per related row (dito 59db0841).
  createRelatedIdsQuery(
    builder: RelationQueryBuilder,
    filterQuery: RelationQueryBuilder,
  ): RelationQueryBuilder {
    const { relatedModelClass } = this.relation;
    const idProperty = relatedModelClass.getIdRelationProperty();
    const idRefs = idProperty.refs(filterQuery);

    // The related rows are updated by their ids, so the order and the limit
    // pick the ids instead of limiting each statement (dito 800a142d and
    // 5be57306).
    if (!hasLimit(builder)) {
      return filterQuery.distinct(idRefs);
    }

    // The filter subquery returns a row for each join row, and `distinct`
    // can't order by columns that it doesn't select. So the rows are numbered
    // in the order of the query, which can use the columns of the join table,
    // and the limit picks the related rows by their first row.
    // Loaded when it's first needed: importing it with this module made the
    // small queries of the benchmarks, like a find, run about 0.8% more
    // instructions, though they never call it.
    windowOrderModule ??=
      require('../../../queryBuilder/operations/windowOrder') as typeof WindowOrderModule;
    const { getWindowOrder, rowNumberColumn } = windowOrderModule;
    const order = getWindowOrder(builder, builder.tableRef());
    const numberedQuery = filterQuery
      .select(idRefs)
      .onBuildKnex((knexBuilder: any) =>
        knexBuilder.rowNumber(rowNumberColumn, (window: any) => window.orderBy(order)),
      );

    return derivedTableQuery(builder)
      .from(numberedQuery.as(rowNumberColumn))
      .select(idProperty.cols)
      .groupBy(idProperty.cols)
      .orderByRaw('min(??)', [rowNumberColumn])
      .copyFrom(builder, LimitSelector);
  }

  // Runs when the statement of the related rows is executed, right before it.
  // `upsertGraph()` updates the join rows by their ids after the related rows,
  // see `onAfter1()`.
  onAfterBuild(builder: RelationQueryBuilder): unknown {
    if (!this.hasExtraProps || this.skipRelationFilter || this.relatedIdsQuery === null) {
      return undefined;
    }

    return this.updateJoinRowsOfRelatedIds(builder);
  }

  async updateJoinRowsOfRelatedIds(builder: RelationQueryBuilder): Promise<void> {
    const relatedIdsQuery = this.relatedIdsQuery!;
    // The raw rows: no models, so that no hooks run for them.
    const rows: Record<string, unknown>[] = await relatedIdsQuery.toKnexQuery();
    this.relatedIds = rows.map((row) => Object.values(row));

    let numUpdated: unknown;

    if (relatedIdsQuery.has(LimitSelector)) {
      // The filters match the join rows of more related rows than the limit
      // picks, so only update the join rows of the picked ones.
      numUpdated = 0;

      for (const ids of this.relatedIdBatches(builder)) {
        const result: unknown = await this.createJoinRowsUpdateQuery(builder, ids);
        numUpdated = typeof result === 'number' ? (numUpdated as number) + result : result;
      }
    } else {
      numUpdated = await this.createJoinRowsUpdateQuery(builder, null);
    }

    if (this.hasNothingToUpdate) {
      this.numJoinRowsUpdated = typeof numUpdated === 'number' ? numUpdated : null;
    }
  }

  createJoinRowsUpdateQuery(
    builder: RelationQueryBuilder,
    relatedIds: unknown[][] | null,
    isFilteredByIds = false,
  ): RelationQueryBuilder {
    const joinTableUpdateQuery = this.relation
      .getJoinModelClass(builder.knex())!
      .query()
      .childQueryOf(builder)
      .patch(this.joinTablePatch);

    withWhereScope(joinTableUpdateQuery, () => {
      if (isFilteredByIds) {
        this.applyIdFilterForJoinTable(joinTableUpdateQuery);
      } else {
        this.applyModifyFilterForJoinTable(joinTableUpdateQuery);
      }
    });

    if (relatedIds !== null) {
      withWhereScope(joinTableUpdateQuery, () => {
        joinTableUpdateQuery.whereInComposite(
          this.relation.joinTableRelatedProp!.refs(joinTableUpdateQuery),
          relatedIds,
        );
      });
    }

    withWhereScope(joinTableUpdateQuery, () => {
      joinTableUpdateQuery.modify(this.relation.joinTableModify);
    });

    return joinTableUpdateQuery;
  }

  // The related rows are updated in batches of their ids, as databases limit
  // the number of values in one statement.
  queryBatches(builder: RelationQueryBuilder): Iterable<unknown> | null {
    return this.relatedIds === null ? null : this.relatedQueryBatches(builder);
  }

  *relatedQueryBatches(builder: RelationQueryBuilder): Generator<unknown[][]> {
    try {
      const batches = this.relatedIdBatches(builder);

      // Without ids, the statement still runs once, for the result of the
      // dialect, e.g. 0 or an empty array.
      for (const batch of batches.length > 0 ? batches : [[]]) {
        this.queryBatch = batch;
        yield batch;
      }
    } finally {
      this.queryBatch = null;
    }
  }

  relatedIdBatches(builder: RelationQueryBuilder): unknown[][][] {
    const idSize = this.relation.relatedModelClass.getIdRelationProperty().size;
    const patchSize = Object.keys(this.model.$toDatabaseJson(builder)).length;
    const maxValues =
      (this.constructor as typeof ManyToManyUpdateOperationBase).maxBatchValues ??
      maxBoundValues(builder.knex()) - patchSize;

    return chunk(this.relatedIds!, Math.max(1, Math.floor(maxValues / idSize)));
  }

  // `upsertGraph()` updates the join rows by the ids of the updated model,
  // after it. A patch of only join table extras returns the number of join
  // rows it updated.
  //
  // A patch of only join table extras is resolved without executing the
  // statement of the related rows, so its join rows are updated here. A query
  // resolved without updating anything, e.g. with `none()`, leaves the join
  // rows untouched too.
  async onAfter1(builder: RelationQueryBuilder, result: unknown) {
    if (!this.hasExtraProps || this.isResolvedWithoutUpdate(builder)) {
      return result;
    }

    if (this.skipRelationFilter) {
      // A related row that the patch updated passed the other conditions of the
      // query, and may not match them any more. Otherwise the join row is
      // filtered by them too.
      const isFilteredByIds = this.joinRowFilterSubquery === null || hasUpdatedRows(result);
      const numUpdated: unknown = await this.createJoinRowsUpdateQuery(
        builder,
        null,
        isFilteredByIds,
      );

      if (this.hasNothingToUpdate && typeof numUpdated === 'number') {
        return numUpdated;
      }
    } else if (this.hasNothingToUpdate && this.relatedIdsQuery !== null) {
      await this.updateJoinRowsOfRelatedIds(builder);
    }

    return this.numJoinRowsUpdated !== null ? this.numJoinRowsUpdated : result;
  }

  // Filters the join rows by the ids of the owner and the updated model.
  applyIdFilterForJoinTable(builder: RelationQueryBuilder): RelationQueryBuilder {
    return builder
      .whereInComposite(
        this.relation.joinTableOwnerProp.refs(builder),
        this.owner.getProps(this.relation),
      )
      .whereComposite(
        this.relation.joinTableRelatedProp!.refs(builder),
        this.relation.relatedProp.getProps(this.model),
      );
  }

  clone(): this {
    const clone = super.clone();

    clone.hasExtraProps = this.hasExtraProps;
    clone.joinTablePatch = this.joinTablePatch;
    clone.relatedIdsQuery = this.relatedIdsQuery;
    clone.relatedIds = this.relatedIds;
    clone.numJoinRowsUpdated = this.numJoinRowsUpdated;

    return clone;
  }
}

export { ManyToManyUpdateOperationBase };
