import { withWhereScope } from '../whereScopes';
import { canFetchWithReturning } from './fetchWithReturning';
import { DelegateOperation } from './DelegateOperation';
import { FindByIdOperation } from './FindByIdOperation';
import { UpdateOperation } from './UpdateOperation';
import type { QueryBuilderOperation } from './QueryBuilderOperation';
import type { Model, OperationOptions, QueryBuilder } from './types';

class UpdateAndFetchOperation extends DelegateOperation {
  declare delegate: UpdateOperation;
  declare id: unknown;
  declare skipIdWhere: boolean;
  // Shared with the clones that each execution runs.
  declare state: { isMerged: boolean };
  // A query with the selects of the query, for the fetch, or `null` if it has
  // none. Set in each execution.
  declare selects: QueryBuilder | null;
  // Whether the update returns the row with `returning *`, instead of a find
  // query after it reading it, see `canFetchWithReturning()`. Set in each
  // execution.
  declare returnsRow: boolean;

  constructor(name: string | null, opt: OperationOptions) {
    super(name, opt);

    if (!this.delegate.is(UpdateOperation)) {
      throw new Error('Invalid delegate');
    }

    this.id = null;
    this.skipIdWhere = false;
    this.state = { isMerged: false };
    this.selects = null;
    this.returnsRow = false;
  }

  get model(): Model {
    return this.delegate.model;
  }

  onAdd(builder: QueryBuilder, args: unknown[]): boolean {
    this.id = args[0];
    return this.delegate.onAdd(builder, args.slice(1));
  }

  onBefore1(builder: QueryBuilder, result: unknown): unknown {
    // A second run would write back the row that the first one merged into
    // the patch.
    if (this.state.isMerged) {
      throw new Error(
        `Unable to execute ${this.name}() twice, as the fetched row was merged into ` +
          'its patch. Create a new query for each run.',
      );
    }

    return super.onBefore1(builder, result);
  }

  // The fetch selects what the query selects (#1938). The selects are taken
  // before the query is built, as the `onBuild()` hooks of the context that
  // add selects run for the fetch too.
  onBefore3(builder: QueryBuilder, result: unknown): unknown {
    const selector = builder.constructor.SelectSelector;
    this.selects = builder.has(selector)
      ? builder.emptyInstance().copyFrom(builder, selector)
      : null;

    // The update finds out here whether it has nothing to update.
    const ret = super.onBefore3(builder, result);

    // The selects of the query would need their own `returning`.
    this.returnsRow =
      this.selects === null && !this.delegate.hasNothingToUpdate && canFetchWithReturning(builder);

    return ret;
  }

  onBuild(builder: QueryBuilder): void {
    if (!this.skipIdWhere) {
      builder.findById(this.id);
    }

    if (this.returnsRow) {
      builder.returning('*');
    }

    super.onBuild(builder);
  }

  async onAfter2(builder: QueryBuilder, numUpdated: unknown): Promise<unknown> {
    // The updated rows, as models. Not when a hook resolved the query with
    // something else.
    if (this.returnsRow && Array.isArray(numUpdated)) {
      return this.mergeReturnedRow(builder, numUpdated as Model[]);
    }

    const hasNothingToUpdate = this.delegate.hasNothingToUpdate;

    if (numUpdated == 0 && !hasNothingToUpdate) {
      // If nothing was updated, we should fetch nothing.
      await super.onAfter2(builder, numUpdated);
      return undefined;
    }

    // An empty patch writes nothing, so the row is fetched if it matches the
    // filters of the query, and it's returned unchanged (dito #518). It
    // returned `undefined`. The find query leaves out the value that the
    // query was resolved with, the 0 of the empty patch, and its `runAfter()`.
    // Otherwise the model has the values of the patch too, merged with the
    // fetched row.
    const selects = this.selects;
    const fetchQuery: QueryBuilder = hasNothingToUpdate
      ? builder.toFindQuery().clear('runAfter').clearResolve().clearWithGraphFetched().first()
      : builder
          .emptyInstance()
          .childQueryOf(builder)
          .modify((builder) => {
            if (selects) {
              builder.copyFrom(selects, builder.constructor.SelectSelector);
            }

            if (!this.skipIdWhere) {
              builder.findById(this.id);
            }
          });
    const fetched = await fetchQuery.castTo(builder.resultModelClass());

    if (fetched) {
      this.model.$set(fetched);
      this.state.isMerged = true;
    }

    await super.onAfter2(builder, numUpdated);
    return fetched ? this.model : undefined;
  }

  async mergeReturnedRow(builder: QueryBuilder, rows: Model[]): Promise<unknown> {
    const returned = rows.length !== 0 ? rows[0] : undefined;

    if (returned) {
      this.model.$set(returned);
      this.state.isMerged = true;
    }

    // The `afterUpdate` hooks get the number of updated rows, as without
    // `returning`.
    await super.onAfter2(builder, rows.length);
    return returned ? this.model : undefined;
  }

  // The find operation of the delegate keeps its filters, e.g. the ones that
  // many-to-many patches move into a subquery when the query is built (dito
  // 7dce6831). It found the row by its id among all rows.
  toFindOperation(builder: QueryBuilder): QueryBuilderOperation {
    const delegate = (this.delegate as QueryBuilderOperation).toFindOperation(builder);

    if (delegate) {
      return new FindByIdDelegateOperation('find', { delegate, id: this.id });
    } else {
      return new FindByIdOperation('findById', { id: this.id });
    }
  }

  clone(): this {
    const clone = super.clone();

    clone.id = this.id;
    clone.skipIdWhere = this.skipIdWhere;
    clone.state = this.state;

    return clone;
  }
}

// The find operation of a delegate that also finds the row by its id, in its
// own where scope, as `UpdateAndFetchOperation` updates it. It isn't named
// `findById`, which would put the delegate's filters in the user's scope.
class FindByIdDelegateOperation extends DelegateOperation {
  onBuild(builder: QueryBuilder): void {
    super.onBuild(builder);
    // Not `findById()`, which would make the find query return one row.
    withWhereScope(builder, () => builder.whereComposite(builder.fullIdColumn(), this.opt.id));
  }

  hasOnBuild(): boolean {
    return true;
  }
}

export { UpdateAndFetchOperation };
