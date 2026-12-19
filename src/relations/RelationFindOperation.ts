import { FindOperation } from '../queryBuilder/operations/FindOperation';
import { RangeOperation } from '../queryBuilder/operations/RangeOperation';
import { asArray } from '../utils/objectUtils';
import { deprecate } from '../utils/deprecate';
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
  // (or undefined) for one-to-one relations.
  onAfter3(builder: RelationQueryBuilder, related: any) {
    const isOneToOne = this.relation.isOneToOne();
    const intOpt = builder.internalOptions();

    if (!intOpt.keepImplicitJoinProps) {
      this.omitImplicitJoinProps(related);
    }

    // A context `runAfter()` can have returned anything, so `related` isn't
    // always an array here.
    if (!this.alwaysReturnArray && isOneToOne && Array.isArray(related) && related.length <= 1) {
      related = related[0] || undefined;
    }

    return super.onAfter3(builder, related);
  }

  selectMissingJoinColumns(builder: RelationQueryBuilder): void {
    const relatedProp = this.relation.relatedProp;
    const addedSelects: string[] = [];

    for (let c = 0, lc = relatedProp.size; c < lc; ++c) {
      const fullCol = relatedProp.ref(builder, c).fullColumn(builder);
      const prop = relatedProp.props[c];
      const col = relatedProp.cols[c];

      if (!builder.hasSelectionAs(fullCol, col) && addedSelects.indexOf(fullCol) === -1) {
        this.omitProps.push(prop);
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
    clone.alias = this.alias;
    clone.assignAfterHooks = this.assignAfterHooks;
    clone.eager = this.eager;
    clone.ownerKeyByRelated = this.ownerKeyByRelated;

    return clone;
  }
}

export { RelationFindOperation };
