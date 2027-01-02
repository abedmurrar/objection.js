import { FindOperation } from '../queryBuilder/operations/FindOperation';
import { RangeOperation } from '../queryBuilder/operations/RangeOperation';
import { asArray } from '../utils/objectUtils';
import { deprecate } from '../utils/deprecate';
import { hasModelMarker } from '../utils/markers';
import { after } from '../utils/promiseUtils';
import { propKey, valueKey, valuesKey } from '../model/modelValues';
import { createModelsFromDatabaseRowsWithout } from '../model/modelDatabaseRows';
import { HookBits } from '../queryBuilder/operations/QueryBuilderOperation';
import { EagerOperation } from '../queryBuilder/operations/eager/EagerOperation';
import {
  dateFormOf,
  isDateText,
  isMoment,
  readEqualTexts,
  readStoredKeys,
  similarTexts,
} from './equalTexts';
import { isReplaceable, useReplacedKeys } from './replacedKeys';
import { modelClassOfRows } from '../queryBuilder/operations/modelClassOfRows';
import type { ReplacedKey } from './replacedKeys';
import type { Key, KeyColumns } from './equalTexts';
import type { QueryBuilderOperation } from '../queryBuilder/operations/QueryBuilderOperation';
import type {
  Relation,
  RelationModel,
  RelationOperationOptions,
  RelationQueryBuilder,
} from './Relation';
import type { RelationOwner } from './RelationOwner';
import type { RelationProperty } from './RelationProperty';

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
  // The join columns that the rows can have from another joined table.
  declare replacedKeys: ReplacedKey[];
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
    this.replacedKeys = [];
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

    if (this.alias !== null) {
      this.checkNameOfOwner(builder);
    }

    this.relation.findQuery(builder, this.owner);

    if (this.assignResultToOwner && this.owner.isModels) {
      this.selectMissingJoinColumns(builder);
    }
  }

  onAfter2(
    builder: RelationQueryBuilder,
    related: RelationModel[],
  ): RelationModel[] | PromiseLike<RelationModel[]> {
    if (this.owner.isModels && !this.assignResultToOwner) {
      // Assigning to the owners checks the owners that get nothing.
      for (const owner of this.owner.modelArray) {
        if (this.warnOnMissingOwnerProp(owner)) {
          break;
        }
      }
    }

    if (this.assignResultToOwner && this.owner.isModels) {
      if (this.replacedKeys.length !== 0) {
        this.readReplacedKeys(builder, related);
      }

      if (this.ownerKeysOfRows) {
        if (!this.assignAfterHooks) {
          return after(
            this.assignToOwners(builder, related, (rel) => this.ownerKeyOfRelated(rel)),
            () => related,
          );
        }
      } else if (this.assignAfterHooks) {
        // Read the owner keys now, before the join columns that were only
        // selected for them are omitted from the related models.
        for (const rel of related) {
          this.ownerKeyByRelated.set(rel, this.getOwnerKey(rel));
        }
      } else {
        return after(
          this.assignToOwners(builder, related, (rel) => this.getOwnerKey(rel)),
          () => related,
        );
      }
    }

    return related;
  }

  // Reads the owner keys of the related rows from the aliases of
  // `selectMissingJoinColumns()`, unless they came from the join table.
  readReplacedKeys(builder: RelationQueryBuilder, related: RelationModel[]): void {
    const restoreKeys = useReplacedKeys(modelClassOfRows(builder), related, this.replacedKeys);

    if (!this.ownerKeysOfRows) {
      for (const rel of related) {
        this.ownerKeyByRelated.set(rel, this.getOwnerKey(rel));
      }

      this.ownerKeysOfRows = true;
    }

    restoreKeys();
  }

  // An owner model without the join property gets nothing, silently (Vincit
  // #2280): the relation mapping names a column that the owner table doesn't
  // have, or the owners were fetched without it. A warning is logged once.
  // Returns true if the owner is missing it.
  warnOnMissingOwnerProp(owner: RelationModel): boolean {
    const { ownerProp } = this.relation;

    for (let c = 0, lc = ownerProp.size; c < lc; ++c) {
      if (ownerProp.getProp(owner, c) === undefined) {
        warnOrThrow(
          owner,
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

      const assigned = this.assignToOwners(builder, related, (rel) => {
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

      return after(assigned, () => result);
    }

    return result;
  }

  // Returns a promise when the database has to say which of the keys are equal,
  // see `similarTexts()` and `assignByDates()`.
  assignToOwners(
    builder: RelationQueryBuilder,
    related: RelationModel[],
    ownerKeyOf: (rel: RelationModel) => Key,
  ): void | Promise<void> {
    const relatedByOwnerKey = groupByKey(related, ownerKeyOf);

    if (relatedByOwnerKey.hasTextKeys) {
      const columns = this.ownerKeyColumns(builder);
      const ownerKeys = this.owner.modelArray.map((owner) => this.keyOfOwner(owner));
      const similar =
        columns === null ? [] : similarTexts([...relatedByOwnerKey.groups.keys(), ...ownerKeys]);

      if (similar.length !== 0) {
        return readEqualTexts(builder, columns!, similar).then((keyOf) => {
          const { groups } = groupByKey(related, (rel) => keyOf(ownerKeyOf(rel)));
          return this.assignGroups(builder, related, groups, keyOf);
        });
      }
    }

    return this.assignGroups(builder, related, relatedByOwnerKey.groups, null);
  }

  // The key of an owner, or null if one of its values is null or missing: the
  // text key of a related model can be 'null'.
  keyOfOwner(owner: RelationModel): Key | null {
    const { ownerProp } = this.relation;
    const key = ownerProp.propKey(owner);

    return typeof key === 'string' && !ownerProp.hasProps(owner) ? null : key;
  }

  assignGroups(
    builder: RelationQueryBuilder,
    allRelated: RelationModel[],
    relatedByOwnerKey: Map<Key, RelationModel[]>,
    keyOf: ((key: Key) => Key) | null,
  ): void | Promise<void> {
    const ownersWithOtherDates: RelationModel[] = [];
    let formOfRows: string | null = null;
    let checkOwnerProps = true;
    let foundOwner = false;

    for (const owner of this.owner.modelArray) {
      const key = this.keyOfOwner(owner);
      const related =
        key === null ? undefined : relatedByOwnerKey.get(keyOf === null ? key : keyOf(key));

      if (related !== undefined) {
        foundOwner = true;
      } else if (
        this.hasOtherDates(owner, key, (formOfRows ??= dateFormOfRows(relatedByOwnerKey)))
      ) {
        ownersWithOtherDates.push(owner);
      } else if (checkOwnerProps && this.warnOnMissingOwnerProp(owner)) {
        checkOwnerProps = false;
      }

      this.assignRelated(owner, related);
    }

    if (allRelated.length === 0) {
      return;
    }

    if (ownersWithOtherDates.length !== 0) {
      return this.assignByDates(builder, ownersWithOtherDates, relatedByOwnerKey, keyOf);
    }

    if (!foundOwner) {
      this.warnOnMissingRelatedProp(allRelated[0]);
    }
  }

  // Whether the owner has a date in its key that the rows have in another form.
  hasOtherDates(owner: RelationModel, key: Key | null, formOfRows: string): boolean {
    if (key === null) {
      return false;
    }

    const form = typeof key === 'string' ? dateFormOf(key) : '';

    if (form !== '') {
      return form !== formOfRows;
    }

    return (
      formOfRows !== '' &&
      this.relation.ownerProp.getProps(owner).some((value) => value instanceof Date)
    );
  }

  // The rows have a date of their key as a `Date`, and `owners` have it as a text,
  // like a model that was inserted with `day: '2026-01-02'`. Or the driver returns
  // dates as texts, as with `dateStrings` of MySQL, and the owners have `Date`s, or
  // write the text in another way. The database says which dates are the same. It
  // isn't needed for a moment and a `Date`.
  async assignByDates(
    builder: RelationQueryBuilder,
    owners: RelationModel[],
    relatedByOwnerKey: Map<Key, RelationModel[]>,
    keyOf: ((key: Key) => Key) | null,
  ): Promise<void> {
    const columns = this.ownerKeyColumns(builder);
    const rowsHaveTexts = dateFormOfRows(relatedByOwnerKey) !== '';
    const ids = owners.map((owner) =>
      this.relation.ownerProp
        .getProps(owner)
        .map((value) => (isMoment(value) ? new Date(value) : value)),
    );
    const readKeys =
      columns === null
        ? null
        : await readStoredKeys(
            builder,
            columns,
            ids.filter((id) =>
              id.some((value) => isDateText(value) || (rowsHaveTexts && value instanceof Date)),
            ),
          );

    owners.forEach((owner, i) => {
      const key = readKeys?.get(ids[i]) ?? valuesKey(ids[i]);
      this.assignRelated(owner, relatedByOwnerKey.get(keyOf === null ? key : keyOf(key)));
    });
  }

  assignRelated(owner: RelationModel, related: RelationModel[] | undefined): void {
    if (this.relation.isOneToOne()) {
      owner[this.relationProperty] = (related && related[0]) || null;
    } else {
      owner[this.relationProperty] = related || [];
    }
  }

  // The rows were found by the join property, but have it by another name: the
  // relation mapping has it in another case, which MySQL and SQLite accept, or
  // knex converts the names of the columns. No owner gets them.
  warnOnMissingRelatedProp(related: RelationModel): void {
    const { relatedProp } = this.relation;

    for (let c = 0, lc = relatedProp.size; c < lc; ++c) {
      if (relatedProp.getProp(related, c) === undefined) {
        warnOrThrow(
          related,
          `Fetching relation "${this.relation.name}" of ${this.relation.ownerModelClass.name}: ` +
            `the related rows have no "${relatedProp.propDescription(c)}", so no owner gets ` +
            'them. Check that the relation mapping names the column as the rows have it, also ' +
            'when knex converts the names, like knexSnakeCaseMappers() does.',
        );

        return;
      }
    }
  }

  // The columns that have the owner keys of the related rows, or null when one is
  // in a JSON column.
  ownerKeyColumns(builder: RelationQueryBuilder): KeyColumns | null {
    const { relatedModelClass, relatedProp } = this.relation;
    return columnsOf(relatedProp, builder.tableNameFor(relatedModelClass));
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
    const intOpt = builder.$$fields.context.options;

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

    if (
      !isRowObject(row) ||
      this.replacedKeys.length !== 0 ||
      builder.$$fields.context.options.keepImplicitJoinProps
    ) {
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
    const addedSelects: unknown[] = [];

    if (relatedProp.isSelectedByDefault(builder)) {
      return;
    }

    for (let c = 0, lc = relatedProp.size; c < lc; ++c) {
      const fullCol = relatedProp.ref(builder, c).fullColumn(builder);
      const prop = relatedProp.props[c];
      const col = relatedProp.cols[c];

      const isSelected = builder.hasSelectionAs(fullCol, col);

      // The owners of a many-to-many relation come from its join table, whose
      // join would make every one of its queries look for a replaced key.
      if (!(isSelected && this.relation.joinTable) && isReplaceable(builder, relatedProp, c)) {
        const alias = `objectiontmprelated${c}`;
        this.replacedKeys.push({ prop, col, alias });
        addedSelects.push(relatedProp.ref(builder, c).as(alias));
      } else if (!isSelected && addedSelects.indexOf(fullCol) === -1) {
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

  // A subquery with the name of the query around it can't read the columns of that query:
  // `boss.id = boss.bossId` compares a row with itself, and the subquery found the same
  // rows for every owner.
  checkNameOfOwner(builder: RelationQueryBuilder): void {
    const name = builder.tableRef();

    if (this.owner.isReference && this.owner.reference[0].tableName === name) {
      const call = `relatedQuery('${this.relation.name}')`;

      throw new Error(
        `${call} and the query that it's used in are both named '${name}', so it can't read the columns of that query. ` +
          `Give it another name with alias(), like ${call}.alias('${name}2').`,
      );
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
    clone.replacedKeys = this.replacedKeys.slice();
    clone.alias = this.alias;
    clone.assignAfterHooks = this.assignAfterHooks;
    clone.eager = this.eager;
    clone.ownerKeyByRelated = this.ownerKeyByRelated;

    return clone;
  }
}

interface GroupedModels {
  groups: Map<Key, RelationModel[]>;
  hasTextKeys: boolean;
}

// In the order of `related`.
function groupByKey(related: RelationModel[], keyOf: (rel: RelationModel) => Key): GroupedModels {
  const groups = new Map<Key, RelationModel[]>();
  let hasTextKeys = false;

  for (const rel of related) {
    const key = keyOf(rel);
    const group = groups.get(key);

    if (group) {
      group.push(rel);
    } else {
      groups.set(key, [rel]);
      hasTextKeys ||= typeof key === 'string';
    }
  }

  return { groups, hasTextKeys };
}

// A model without its join property gives a warning, once. The rows of `castTo(Object)`
// have the names of the columns, so they never have the property when the class maps
// the names: that's an error.
function warnOrThrow(model: RelationModel, message: string): void {
  if (!hasModelMarker(model)) {
    throw new Error(
      `${message} The rows of castTo(Object) have the columns, not the properties of the class.`,
    );
  }

  deprecate(message);
}

// How the rows write the dates of their keys, see `dateFormOf()`. It's empty when
// they have `Date`s.
function dateFormOfRows(groups: Map<Key, RelationModel[]>): string {
  const [key] = groups.keys();
  return typeof key === 'string' ? dateFormOf(key) : '';
}

function columnsOf(prop: RelationProperty, table: string): KeyColumns | null {
  return prop.cols.every((_, c) => prop.isColumn(c)) ? { table, columns: prop.cols } : null;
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

export { RelationFindOperation, columnsOf };
