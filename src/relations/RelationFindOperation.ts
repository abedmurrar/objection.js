import { FindOperation } from '../queryBuilder/operations/FindOperation';
import { RangeOperation } from '../queryBuilder/operations/RangeOperation';
import { asArray } from '../utils/objectUtils';
import { deprecate } from '../utils/deprecate';
import { after } from '../utils/promiseUtils';
import { propKey, valueKey } from '../model/modelValues';
import { createModelsFromDatabaseRowsWithout } from '../model/modelDatabaseRows';
import { HookBits } from '../queryBuilder/operations/QueryBuilderOperation';
import { EagerOperation } from '../queryBuilder/operations/eager/EagerOperation';
import type { QueryBuilderOperation } from '../queryBuilder/operations/QueryBuilderOperation';
import type {
  Relation,
  RelationModel,
  RelationOperationOptions,
  RelationQueryBuilder,
} from './Relation';
import type { RelationOwner } from './RelationOwner';

class RelationFindOperation extends FindOperation {
  declare relation: Relation;
  declare owner: RelationOwner;
  declare alwaysReturnArray: boolean;
  declare assignResultToOwner: boolean;
  declare relationProperty: string;
  declare omitProps: string[];
  // The indexes of `relation.relatedProp` whose columns `selectMissingJoinColumns()`
  // selected only to find the owners of the rows, see `onRawResult()`.
  declare omitJoinIndexes: number[];
  declare alias: string | null;
  // Set by `withGraphFetched()` for related model classes with
  // `useAfterFindInGraphs`: the related models are assigned to the owners by
  // `assignResult()`, after the hooks of the query.
  declare assignAfterHooks: boolean;
  // Set by `withGraphFetched()` for the queries of the relations it loads.
  declare eager: boolean;
  // Shared with the clones that execute the query.
  declare ownerKeyByRelated: Map<RelationModel, string | number>;
  // Whether `ownerKeyByRelated` has the keys of the found models already,
  // read from their rows, see `ManyToManyFindOperation.onRawResult()`.
  declare ownerKeysOfRows: boolean;

  constructor(name: string, opt: RelationOperationOptions) {
    super(name, opt);

    this.relation = opt.relation;
    this.owner = opt.owner;
    this.alwaysReturnArray = false;
    this.assignResultToOwner = true;
    this.relationProperty = this.relation.name;
    this.omitProps = [];
    this.omitJoinIndexes = [];
    this.alias = null;
    this.assignAfterHooks = false;
    this.eager = false;
    this.ownerKeyByRelated = new Map();
    this.ownerKeysOfRows = false;
  }

  // The alias of a static `relatedQuery()` subquery is set when the operation
  // is added, before the `onBuild()` hooks of the query, so that they see it in
  // `tableRefFor()`. A later `alias()` call replaces it.
  onAdd(builder: RelationQueryBuilder, args: unknown[]): boolean {
    this.maybeApplyAlias(builder);
    return super.onAdd(builder, args);
  }

  onBuild(builder: RelationQueryBuilder): void {
    this.maybeApplyAlias(builder);
    this.relation.findQuery(builder, this.owner);

    if (this.assignResultToOwner && this.owner.isModels) {
      this.selectMissingJoinColumns(builder);
    }
  }

  onAfter2(_: RelationQueryBuilder, related: RelationModel[]): RelationModel[] {
    if (this.owner.isModels && !this.assignResultToOwner) {
      // Assigning to the owners checks the owners that get nothing.
      for (const owner of this.owner.modelArray) {
        if (this.warnOnMissingOwnerProp(owner)) {
          break;
        }
      }
    }

    if (this.assignResultToOwner && this.owner.isModels) {
      if (this.ownerKeysOfRows) {
        if (!this.assignAfterHooks) {
          this.assignToOwners(related, (rel) => this.ownerKeyOfRelated(rel));
        }
      } else if (this.assignAfterHooks) {
        // Read the owner keys now, before the join columns that were only
        // selected for them are omitted from the related models.
        for (const rel of related) {
          this.ownerKeyByRelated.set(rel, this.getOwnerKey(rel));
        }
      } else {
        this.assignToOwners(related, (rel) => this.getOwnerKey(rel));
      }
    }

    return related;
  }

  // An owner model without the join property gets nothing, silently (Vincit
  // #2280): the relation mapping names a column that the owner table doesn't
  // have, or the owners were fetched without it. A warning is logged once.
  // Returns true if the owner is missing it.
  warnOnMissingOwnerProp(owner: RelationModel): boolean {
    const { ownerProp } = this.relation;

    for (let c = 0, lc = ownerProp.size; c < lc; ++c) {
      if (ownerProp.getProp(owner, c) === undefined) {
        deprecate(
          `Fetching relation "${this.relation.name}" of ${this.relation.ownerModelClass.name}: ` +
            `some owner models are missing the join property "${ownerProp.propDescription(c)}", ` +
            'so nothing is fetched for them. Check that the relation mapping names a column of ' +
            'the owner table, and that the owner models were fetched with it.',
        );

        return true;
      }
    }

    return false;
  }

  // Assigns what the query returns to the owners, after the `afterFind()` hooks
  // and `runAfter()` callbacks of the query, which may filter or reorder the
  // related models. Used with `useAfterFindInGraphs`.
  assignResult(builder: RelationQueryBuilder, result: unknown): unknown {
    if (this.assignAfterHooks && this.assignResultToOwner && this.owner.isModels) {
      // `range()` and `page()` wrap the models in `{ results, total }`.
      const models = builder.has(RangeOperation)
        ? (result as { results: RelationModel[] }).results
        : (result as RelationModel | RelationModel[] | null | undefined);
      const related = asArray(models).filter((rel) => rel !== null && rel !== undefined);

      this.assignToOwners(related, (rel) => {
        const key = this.ownerKeyByRelated.get(rel);

        if (key === undefined) {
          throw new Error(
            `Unable to assign the result to relation "${this.relation.name}" of ` +
              `${this.relation.ownerModelClass.name}: afterFind() and runAfter() can only ` +
              'return the related models that the query found, filtered or reordered.',
          );
        }

        return key;
      });
    }

    return result;
  }

  assignToOwners(
    related: RelationModel[],
    ownerKeyOf: (rel: RelationModel) => string | number,
  ): void {
    const isOneToOne = this.relation.isOneToOne();
    const relatedByOwnerKey = new Map<string | number, RelationModel[]>();

    for (const rel of related) {
      const key = ownerKeyOf(rel);
      const arr = relatedByOwnerKey.get(key);

      if (arr) {
        arr.push(rel);
      } else {
        relatedByOwnerKey.set(key, [rel]);
      }
    }

    let checkOwnerProps = true;

    for (const owner of this.owner.modelArray) {
      const related = relatedByOwnerKey.get(this.relation.ownerProp.propKey(owner));

      if (related === undefined && checkOwnerProps && this.warnOnMissingOwnerProp(owner)) {
        checkOwnerProps = false;
      }

      if (isOneToOne) {
        owner[this.relationProperty] = (related && related[0]) || null;
      } else {
        owner[this.relationProperty] = related || [];
      }
    }
  }

  // The key that was read from the row of `related`, or else `getOwnerKey()`,
  // e.g. for a model that a hook added.
  ownerKeyOfRelated(related: RelationModel): string | number {
    return this.ownerKeyByRelated.get(related) ?? this.getOwnerKey(related);
  }

  // The key of the owner that a related model belongs to.
  getOwnerKey(related: RelationModel): string | number {
    return this.relation.relatedProp.propKey(related);
  }

  // `related` is the array of the found models. It becomes a single model
  // (or undefined) for one-to-one relations, after the hooks: a static
  // `afterFind()` gets an array, and can return a filtered one.
  onAfter3(builder: RelationQueryBuilder, related: any) {
    const intOpt = builder.internalOptions();

    if (!intOpt.keepImplicitJoinProps) {
      this.omitImplicitJoinProps(related);
    }

    const result = super.onAfter3(builder, related);
    return this.alwaysReturnArray || !this.relation.isOneToOne() ? result : after(result, asOne);
  }

  // Creates the found models from their rows here, without the join columns
  // that `selectMissingJoinColumns()` selected only to find their owners, and
  // keeps the owner keys that the rows give. Deleting the columns from the
  // models in `onAfter3()` turned every model into a dictionary, whose
  // properties are read several times slower. No hook sees the difference:
  // `afterFind()` runs after the delete. The columns are deleted later, as
  // before, when something reads them in between:
  // - a relation that the query loads with `withGraphFetched()` by them;
  // - a `runAfter` of the context, which runs before the delete (the
  //   `runAfter()` method runs after it);
  // - another operation that reads the rows, like `withGraphJoined()`;
  // - a model class without a row writer, e.g. with its own
  //   `$parseDatabaseJson()`;
  // - a query that keeps them, with the internal option `keepImplicitJoinProps`.
  // `ManyToManyFindOperation` does this for the columns of its join table.
  onRawResult(builder: RelationQueryBuilder, rows: unknown): unknown {
    if (
      this.omitJoinIndexes.length === 0 ||
      !this.assignResultToOwner ||
      !this.owner.isModels ||
      !Array.isArray(rows) ||
      rows.length === 0 ||
      !this.readsOwnerKeysFromRows(builder, rows[0])
    ) {
      return rows;
    }

    const relatedProp = this.relation.relatedProp;
    const cols = relatedProp.cols;
    const keys = new Array<string | number | undefined>(rows.length);

    for (let i = 0, l = rows.length; i < l; ++i) {
      const row = rows[i];
      keys[i] = isRowObject(row) ? rowKey(row as Record<string, unknown>, cols) : undefined;
    }

    const skip = new Set<string>();

    for (const index of this.omitJoinIndexes) {
      skip.add(cols[index]);
    }

    if (!createModelsFromDatabaseRowsWithout(builder.resultModelClass(), rows, skip, builder)) {
      return rows;
    }

    for (let i = 0, l = rows.length; i < l; ++i) {
      const key = keys[i];

      if (key !== undefined) {
        this.ownerKeyByRelated.set(rows[i], key);
      }
    }

    // The models never had these properties, so `onAfter3()` doesn't delete them.
    const omitted = new Set(this.omitJoinIndexes.map((index) => relatedProp.props[index]));
    this.omitProps = this.omitProps.filter((prop) => !omitted.has(prop));
    this.ownerKeysOfRows = true;

    return rows;
  }

  // Whether `onRawResult()` can read the owner keys from the rows, of which
  // `row` is the first, and create the models without the join columns.
  readsOwnerKeysFromRows(builder: RelationQueryBuilder, row: unknown): boolean {
    const { relatedProp, relatedModelClass } = this.relation;

    if (!isRowObject(row) || builder.internalOptions().keepImplicitJoinProps) {
      return false;
    }

    const jsonAttributes = relatedModelClass.getJsonAttributes();

    for (let c = 0, lc = relatedProp.size; c < lc; ++c) {
      // A property in a JSON column, or a JSON column, which the models parse,
      // has another key in the row.
      if (
        !relatedProp.isColumn(c) ||
        jsonAttributes.includes(relatedProp.props[c]) ||
        !Object.hasOwn(row, relatedProp.cols[c])
      ) {
        return false;
      }
    }

    // A `runAfter` of the context: a function or an array of them, as
    // `runHooks()` of the query reads it.
    const runAfter: unknown = builder.context().runAfter;

    if (typeof runAfter === 'function' || (Array.isArray(runAfter) && runAfter.length !== 0)) {
      return false;
    }

    const omitted = this.omitJoinIndexes.map((index) => relatedProp.props[index]);

    return (
      builder.findOperation(
        (op: QueryBuilderOperation) =>
          op !== this &&
          ((op.hookMask() & HookBits.onRawResult) !== 0 || readsOwnerPropsOfRelations(op, omitted)),
      ) === null
    );
  }

  selectMissingJoinColumns(builder: RelationQueryBuilder): void {
    const relatedProp = this.relation.relatedProp;
    const addedSelects: string[] = [];

    if (relatedProp.isSelectedByDefault(builder)) {
      return;
    }

    for (let c = 0, lc = relatedProp.size; c < lc; ++c) {
      const fullCol = relatedProp.ref(builder, c).fullColumn(builder);
      const prop = relatedProp.props[c];
      const col = relatedProp.cols[c];

      if (!builder.hasSelectionAs(fullCol, col) && addedSelects.indexOf(fullCol) === -1) {
        this.omitProps.push(prop);
        this.omitJoinIndexes.push(c);
        addedSelects.push(fullCol);
      }
    }

    if (addedSelects.length) {
      builder.select(addedSelects);
    }
  }

  maybeApplyAlias(builder: RelationQueryBuilder): void {
    if (!builder.alias() && this.alias) {
      builder.alias(this.alias);
    }
  }

  // Removes the join columns that `selectMissingJoinColumns()` added from the
  // found models, which is one model or none when a context `runAfter()`
  // returned one.
  omitImplicitJoinProps(related: RelationModel[] | RelationModel | undefined): void {
    if (!this.omitProps.length || !related) {
      return;
    }

    const relatedModelClass = this.relation.relatedModelClass;

    for (const model of asArray(related)) {
      for (const prop of this.omitProps) {
        relatedModelClass.omitImpl(model, prop);
      }
    }
  }

  clone(): this {
    const clone = super.clone();

    clone.alwaysReturnArray = this.alwaysReturnArray;
    clone.assignResultToOwner = this.assignResultToOwner;
    clone.relationProperty = this.relationProperty;
    clone.omitProps = this.omitProps.slice();
    clone.omitJoinIndexes = this.omitJoinIndexes.slice();
    clone.alias = this.alias;
    clone.assignAfterHooks = this.assignAfterHooks;
    clone.eager = this.eager;
    clone.ownerKeyByRelated = this.ownerKeyByRelated;

    return clone;
  }
}

// The model of a one-to-one relation. A hook can have returned anything, and
// several owners can have several models.
function asOne(related: unknown): unknown {
  return Array.isArray(related) && related.length <= 1 ? related[0] || undefined : related;
}

// The key of the owner of a row by its join columns `cols`, like
// `RelationProperty.propKey()` of a model.
function rowKey(row: Record<string, unknown>, cols: string[]): string | number {
  return cols.length === 1 ? valueKey(row[cols[0]]) : propKey(row as RelationModel, cols);
}

function isRowObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Whether `op` loads relations of the found models by one of `props`, like
// the `withGraphFetched()` of a modifier, which reads them after the rows.
// Another eager operation, which doesn't list its relations, counts as one.
function readsOwnerPropsOfRelations(op: QueryBuilderOperation, props: string[]): boolean {
  if (!(op instanceof EagerOperation)) {
    return false;
  }

  // `WhereInEagerOperation` lists them in `onBuild()`.
  const relationsToFetch = (op as { relationsToFetch?: { relation: Relation }[] }).relationsToFetch;

  if (relationsToFetch === undefined) {
    return true;
  }

  return relationsToFetch.some(({ relation }) =>
    relation.ownerProp.props.some((prop) => props.includes(prop)),
  );
}

export { RelationFindOperation };
