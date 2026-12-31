import { withWhereScope } from '../whereScopes';
import { canFetchWithReturning } from './fetchWithReturning';
import { DelegateOperation } from './DelegateOperation';
import { FindByIdOperation } from './FindByIdOperation';
import { UpdateOperation } from './UpdateOperation';
import { renewModels } from './writeInput';
import { isQueryProp } from '../../model/modelQueryProps';
import { asArray } from '../../utils/objectUtils';
import type { Relation } from '../../relations/Relation';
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

  // The relation whose rows the query updates, if any.
  get relation(): Relation | undefined {
    return (this.delegate as { relation?: Relation }).relation;
  }

  onAdd(builder: QueryBuilder, args: unknown[]): boolean {
    this.id = args[0];
    return this.delegate.onAdd(builder, args.slice(1));
  }

  onBefore1(builder: QueryBuilder, result: unknown): unknown {
    const { model } = this;
    renewModels(this.delegate, builder);

    // A second run with a model that the user gave would write back the row
    // that the first one merged into it. Other patches are made again.
    if (this.state.isMerged && this.model === model) {
      throw new Error(
        `Unable to execute ${this.name}() twice, as the fetched row was merged into ` +
          'its patch. Create a new query for each run.',
      );
    }

    return result;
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

    // The selects of the query would need their own `returning`, and the extras of
    // a many-to-many relation are in the join table.
    this.returnsRow =
      this.selects === null &&
      !this.delegate.hasNothingToUpdate &&
      !this.relation?.joinTableExtras.length &&
      canFetchWithReturning(builder);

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
    const fetched = hasNothingToUpdate
      ? await builder
          .toFindQuery()
          .clear('runAfter')
          .clearResolve()
          .clearWithGraphFetched()
          .first()
          .castTo(builder.resultModelClass())
      : await this.fetchUpdatedRow(builder);

    if (fetched) {
      this.model.$set(fetched);
      this.state.isMerged = true;
    }

    await super.onAfter2(builder, numUpdated);
    return fetched ? this.model : undefined;
  }

  // Reads the row where the update left it: the patch may have changed its id, or
  // have moved it out of the relation.
  async fetchUpdatedRow(builder: QueryBuilder): Promise<unknown> {
    const { selects, relation } = this;
    const id = this.idAfterUpdate(builder);

    const fetch = (query: QueryBuilder, findsById: boolean): QueryBuilder => {
      query.childQueryOf(builder);

      if (selects) {
        query.copyFrom(selects, builder.constructor.SelectSelector);
      }

      if (findsById) {
        query.findById(id);
      }

      return query.castTo(builder.resultModelClass());
    };

    // The find query of an instance finds the row by the id of the instance.
    if (!this.skipIdWhere || id === this.id) {
      const fetched = await fetch(builder.emptyInstance(), !this.skipIdWhere);

      // The selects of a relation with a join table can have its columns.
      if (fetched || !relation || (selects && relation.joinTable)) {
        return fetched;
      }
    }

    return fetch(builder.constructor.forClass(builder.$$fields.modelClass), true);
  }

  // `this.id` if the patch doesn't change it. A value like `raw('id + 1')` can't
  // be read back by.
  idAfterUpdate(builder: QueryBuilder): unknown {
    const ids = asArray(this.id);
    const newIds = builder
      .modelClass()
      .getIdPropertyArray()
      .map((prop, i) => {
        const value = this.model[prop] as unknown;
        return value == null || isQueryProp(value) ? ids[i] : value;
      });

    if (newIds.every((it, i) => it === ids[i])) {
      return this.id;
    }

    return newIds.length === 1 ? newIds[0] : newIds;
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
