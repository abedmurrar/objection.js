import { RelationFindOperation, columnsOf } from '../../RelationFindOperation';
import { getTempColumn } from '../../../utils/tmpColumnUtils';
import { propKey, valueKey } from '../../../model/modelValues';
import { createModelsFromDatabaseRowsWithout } from '../../../model/modelDatabaseRows';
import { HookBits } from '../../../queryBuilder/operations/QueryBuilderOperation';
import type { QueryBuilderOperation } from '../../../queryBuilder/operations/QueryBuilderOperation';
import type { RelationModel, RelationOperationOptions, RelationQueryBuilder } from '../../Relation';
import type { KeyColumns } from '../../equalTexts';
import type { ManyToManyRelation } from '../ManyToManyRelation';

class ManyToManyFindOperation extends RelationFindOperation {
  declare relation: ManyToManyRelation;
  declare ownerJoinColumnAlias: string[];

  constructor(name: string, opt: RelationOperationOptions<ManyToManyRelation>) {
    super(name, opt);

    this.ownerJoinColumnAlias = new Array<string>(this.relation.joinTableOwnerProp.size);

    for (let i = 0, l = this.ownerJoinColumnAlias.length; i < l; ++i) {
      this.ownerJoinColumnAlias[i] = getTempColumn(i);
    }
  }

  onBuild(builder: RelationQueryBuilder): void {
    if (!builder.isFind()) {
      // A write on the find query of `asFindQuery()`, like the patch of a soft
      // delete. The write joins the join table and filters by the owners in its
      // own subquery, where a second join would be ambiguous.
      return;
    }

    const relatedModelClass = this.relation.relatedModelClass;

    this.maybeApplyAlias(builder);
    this.relation.findQuery(builder, this.owner);

    if (!builder.hasSelects()) {
      const table = builder.tableRefFor(relatedModelClass);

      // If the user hasn't specified a select clause, select the related model's columns.
      // If we don't do this we also get the join table's columns.
      builder.select(`${table}.*`);

      // Also select all extra columns.
      for (const extra of this.relation.joinTableExtras) {
        const joinTable = builder.tableRefFor(this.relation.joinTable);
        builder.select(`${joinTable}.${extra.joinTableCol} as ${extra.aliasCol}`);
      }
    }

    if (this.assignResultToOwner && this.owner.isModels) {
      this.selectMissingJoinColumns(builder);
    }
  }

  // The owner keys of the related rows are in the selected join columns.
  getOwnerKey(related: RelationModel): string | number {
    return ownerKeyOf(related, this.ownerJoinColumnAlias);
  }

  ownerKeyColumns(builder: RelationQueryBuilder): KeyColumns | null {
    const { joinTable, joinTableOwnerProp } = this.relation;
    return columnsOf(joinTableOwnerProp, builder.tableNameFor(joinTable));
  }

  // The owner keys aren't read from a property of the related models.
  warnOnMissingRelatedProp(): void {}

  // Creates the found models from their rows here, without the join columns
  // that were selected only for their owner keys, which are read from the
  // rows. Deleting the columns from the models in `onAfter3()` turned every
  // model into a dictionary, whose properties are read several times slower.
  // A model class without a row writer, e.g. with its own
  // `$parseDatabaseJson()`, is left to the query, which creates its models
  // with the columns and deletes them later, and so is a query that keeps
  // them, with the internal option `keepImplicitJoinProps`, and one with
  // another operation that reads the rows, like the `withGraphJoined()` of a
  // modifier, whose rows aren't the models' yet.
  onRawResult(builder: RelationQueryBuilder, rows: unknown): unknown {
    if (
      !this.assignResultToOwner ||
      !this.owner.isModels ||
      !Array.isArray(rows) ||
      rows.length === 0 ||
      builder.$$fields.context.options.keepImplicitJoinProps ||
      builder.findOperation(
        (op: QueryBuilderOperation) => op !== this && (op.hookMask() & HookBits.onRawResult) !== 0,
      ) !== null
    ) {
      return rows;
    }

    const aliases = this.ownerJoinColumnAlias;
    const keys = new Array<string | number | undefined>(rows.length);

    for (let i = 0, l = rows.length; i < l; ++i) {
      const row = rows[i];
      keys[i] = isRowObject(row) ? ownerKeyOf(row, aliases) : undefined;
    }

    if (
      !createModelsFromDatabaseRowsWithout(
        builder.resultModelClass(),
        rows,
        new Set(aliases),
        builder,
      )
    ) {
      return rows;
    }

    for (let i = 0, l = rows.length; i < l; ++i) {
      const key = keys[i];

      if (key !== undefined) {
        this.ownerKeyByRelated.set(rows[i], key);
      }
    }

    this.ownerKeysOfRows = true;
    return rows;
  }

  clone(): this {
    const clone = super.clone();
    clone.ownerJoinColumnAlias = this.ownerJoinColumnAlias.slice();
    return clone;
  }

  selectMissingJoinColumns(builder: RelationQueryBuilder): void {
    const { relatedModelClass, joinTableOwnerProp } = this.relation;

    // We must select the owner join columns so that we know for which owner model the related
    // models belong to after the requests.
    joinTableOwnerProp.forEach((i) => {
      const joinTableOwnerRef = joinTableOwnerProp.ref(builder, i);
      const propName = relatedModelClass.columnNameToPropertyName(this.ownerJoinColumnAlias[i]);

      builder.select(joinTableOwnerRef.as(this.ownerJoinColumnAlias[i]));
      // Mark them to be omitted later.
      this.omitProps.push(propName);
    });

    super.selectMissingJoinColumns(builder);
  }
}

// The key of the owner of a row or model by the join columns `aliases`.
function ownerKeyOf(obj: object, aliases: string[]): string | number {
  return aliases.length === 1
    ? valueKey((obj as Record<string, unknown>)[aliases[0]])
    : propKey(obj as RelationModel, aliases);
}

function isRowObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export { ManyToManyFindOperation };
