import { uniqBy } from '../../utils/objectUtils';
import { Selection } from '../operations/select/Selection';
import type { SelectOperation } from '../operations/select/SelectOperation';
import { createModifier } from '../../utils/createModifier';
import { map as mapPromise } from '../../utils/promiseUtils';
import { ValidationErrorType } from '../../model/ValidationError';
import { readDatabaseRows } from '../../model/modelJsonAttributes';
import type { RelationExpression } from '../RelationExpression';
import type { JoinOperationOfCall } from '../operations/eager/EagerOperation';
import type { JoinCondition, JoinTableExtra, Relation } from '../../relations/Relation';
import type { GraphOptions, Model, ModelClass, Modifiers, QueryBuilder } from '../operations/types';

import { TableTree } from './TableTree';
import { JoinResultParser } from './JoinResultParser';
import { ID_LENGTH_LIMIT } from './utils';
import { tableOfColumns } from '../withNames';
import type { TableNode } from './TableNode';

// A row of the joined query: a value for each column alias.
type FlatRow = Record<string, unknown>;

// A model created from the joined rows. Its relation properties are set here.
type JoinModel = Model;

// `ManyToManyRelation` sets `isObjectionManyToManyRelation` on its prototype.
type JoinRelation = Relation & { readonly isObjectionManyToManyRelation?: boolean };

// The options of `RelationJoiner`, the `withGraphJoined()` options.
interface JoinOptions {
  joinOperation: string;
  minimize: boolean;
  separator: string;
  aliases: Record<string, string>;
}

// What the modifiers of a joined relation call that a join can't do.
interface SkippedCalls {
  path: string;
  methods: string[];
}

// The query of each table node that has the selects of the user.
type UserSelectQueries = Map<TableNode, QueryBuilder>;

// The extra columns of a many-to-many join table that the modifiers of a joined
// relation select, by the query with the user's selects.
const selectedExtrasOf = new WeakMap<QueryBuilder, JoinTableExtra[]>();

/**
 * Given a relation expression, builds a query using joins to fetch it.
 */
class RelationJoiner {
  declare rootModelClass: ModelClass;
  declare expression: RelationExpression | null;
  declare modifiers: Modifiers | null;
  declare options: JoinOptions;
  declare tableTree: TableTree | null;
  declare internalSelections: Selection[] | null;
  declare joinOperations: JoinOperationOfCall[];
  // The callbacks of the `on` option of `joinRelated()` by the alias of the
  // table whose join they add conditions to.
  declare joinConditions: Map<string, JoinCondition[]> | null;
  declare skippedCalls: SkippedCalls[];

  constructor({ modelClass }: { modelClass: ModelClass }) {
    this.rootModelClass = modelClass;

    // The relation expression to join.
    this.expression = null;

    // Explicit modifiers for the relation expression.
    this.modifiers = null;

    this.options = defaultOptions();
    this.tableTree = null;
    this.internalSelections = null;
    this.joinOperations = [];
    this.joinConditions = null;
    this.skippedCalls = [];
  }

  setExpression(expression: RelationExpression): this {
    if (!this.expression) {
      this.expression = expression;
    }

    return this;
  }

  setModifiers(modifiers: Modifiers): this {
    if (!this.modifiers) {
      this.modifiers = modifiers;
    }

    return this;
  }

  setOptions(options: Partial<JoinOptions> & GraphOptions): this {
    this.options = Object.assign(this.options, options);
    return this;
  }

  setJoinOperations(joinOperations: JoinOperationOfCall[]): this {
    this.joinOperations = joinOperations;
    return this;
  }

  setJoinConditions(joinConditions: Map<string, JoinCondition[]>): this {
    this.joinConditions = joinConditions;
    return this;
  }

  // The `joinOperation` of the last `withGraphJoined()` call whose relations
  // contain the relation of `tableNode`, or else the one of the options.
  _getJoinOperation(tableNode: TableNode): string {
    const path = pathOf(tableNode);

    for (let i = this.joinOperations.length - 1; i >= 0; --i) {
      const { expression, joinOperation } = this.joinOperations[i];

      if (containsPath(expression, path)) {
        return joinOperation;
      }
    }

    return this.options.joinOperation;
  }

  /**
   * Fetches the column information needed for building the select clauses.
   *
   * This must be called before calling `build(builder, true)`. `build(builder, false)`
   * can be called without this since it doesn't build selects.
   */
  fetchColumnInfo(builder: QueryBuilder): PromiseLike<unknown[]> {
    const tableTree = this._getTableTree(builder);
    const allModelClasses = new Set(tableTree.nodes.map((node) => node.modelClass));

    return mapPromise(
      Array.from(allModelClasses),
      (modelClass: ModelClass) => modelClass.fetchTableMetadata({ parentBuilder: builder }),
      {
        concurrency: this.rootModelClass.getConcurrency(builder.$$fields.knex()),
      },
    );
  }

  // The modifiers of a relation run on its subquery, which isn't executed on its
  // own: the relations that they load and the callbacks that they add do nothing.
  _addSkippedCalls(tableNode: TableNode, modifierQuery: QueryBuilder): void {
    const methods = ['runBefore', 'runAfter'].filter((name) => modifierQuery.has(name));

    if (modifierQuery.hasWithGraph()) {
      methods.unshift('withGraphFetched');
    }

    if (methods.length !== 0) {
      this.skippedCalls.push({ path: pathOf(tableNode).join('.'), methods });
    }
  }

  build(builder: QueryBuilder, buildSelects = true): void {
    this.skippedCalls = [];
    const rootTableNode = this._getTableTree(builder).rootNode;
    const userSelectQueries: UserSelectQueries = new Map([[rootTableNode, builder]]);

    for (const tableNode of rootTableNode.childNodes) {
      this._buildJoinsForNode({ builder, tableNode, userSelectQueries });
    }

    if (buildSelects) {
      this._buildSelects({ builder, tableNode: rootTableNode, userSelectQueries });
    }
  }

  parseResult(builder: QueryBuilder, flatRows: unknown): unknown {
    const parser = JoinResultParser.create({
      tableTree: this._getTableTree(builder),
      omitColumnAliases: this.internalSelections!.map((it) => it.alias),
    });

    return readDatabaseRows(builder.$$fields.knex(), parseRows, parser, flatRows);
  }

  _getTableTree(builder: QueryBuilder): TableTree {
    if (!this.tableTree) {
      // Create the table tree lazily.
      this.tableTree = TableTree.create({
        rootModelClass: this.rootModelClass,
        rootTableAlias: builder.tableRef(),
        expression: this.expression!,
        options: this.options,
      });
    }

    return this.tableTree;
  }

  _buildJoinsForNode({
    builder,
    tableNode,
    userSelectQueries,
  }: {
    builder: QueryBuilder;
    tableNode: TableNode;
    userSelectQueries: UserSelectQueries;
  }): void {
    const subqueryToJoin = createSubqueryToJoin({
      builder,
      tableNode,
      modifiers: this.modifiers,
    });

    const userSelectQuery = subqueryToJoin.clone();

    // relation.join applies the relation modifier that can
    // also contain selects.
    userSelectQuery.modify(tableNode.relation!.modify);

    // Save the query that contains the user specified selects
    // for later use.
    userSelectQueries.set(tableNode, userSelectQuery);

    if (tableNode.expression.node.$modify.length !== 0 || tableNode.relation!.modify) {
      this._addSkippedCalls(tableNode, userSelectQuery);
    }

    // A modifier can select the extra columns of a many-to-many join table, as
    // with `withGraphFetched()`. The join table is joined outside the subquery,
    // so the main query selects them from it.
    const selectedExtras = takeSelectedExtras(tableNode, [subqueryToJoin, userSelectQuery]);

    if (selectedExtras.length > 0) {
      selectedExtrasOf.set(userSelectQuery, selectedExtras);
    }

    if (selectsOnlyAliasesKeepingSelectAll(findJoinSelections(userSelectQuery))) {
      // The main query selects all the columns of the joined subquery, so the
      // subquery needs to select them too.
      subqueryToJoin.select(`${subqueryToJoin.tableRef()}.*`);
    }

    tableNode.relation!.join(builder, {
      joinOperation: this._getJoinOperation(tableNode),

      ownerTable: tableNode.parentNode!.alias,
      relatedTableAlias: tableNode.alias,
      joinTableAlias: tableNode.getJoinTableAlias(builder),

      relatedJoinSelectQuery: ensureIdAndRelationPropsAreSelected({
        builder: subqueryToJoin,
        tableNode,
      }),

      joinConditions: this.joinConditions?.get(tableNode.alias),
    });

    for (const childNode of tableNode.childNodes) {
      this._buildJoinsForNode({ builder, tableNode: childNode, userSelectQueries });
    }
  }

  _buildSelects({
    builder,
    tableNode,
    userSelectQueries,
  }: {
    builder: QueryBuilder;
    tableNode: TableNode;
    userSelectQueries: UserSelectQueries;
  }): void {
    const { selections, internalSelections } = getSelectionsForNode({
      builder,
      tableNode,
      userSelectQueries,
    });

    for (const selection of selections) {
      // The selections that are added here all have an alias.
      checkAliasLength(tableNode.modelClass, selection.name!);
    }

    // Save the selections that were added internally (not by the user)
    // so that we can later remove the corresponding properties when
    // parsing the result.
    this.internalSelections = internalSelections;

    builder.select(selectionsToStrings(selections));
  }
}

// The names of the relations from the root to `tableNode`.
function pathOf(tableNode: TableNode): string[] {
  const path: string[] = [];

  for (let node = tableNode; node.parentNode; node = node.parentNode) {
    path.unshift(node.relationProperty!);
  }

  return path;
}

function defaultOptions(): JoinOptions {
  return {
    joinOperation: 'leftJoin',
    minimize: false,
    separator: ':',
    aliases: {},
  };
}

function createSubqueryToJoin({
  builder,
  tableNode,
  modifiers,
}: {
  builder: QueryBuilder;
  tableNode: TableNode;
  modifiers: Modifiers | null;
}): QueryBuilder {
  const { relation, expression, modelClass } = tableNode;
  const modifierQuery = modelClass.query().childQueryOf(builder, { fork: true });

  for (const modifierName of expression.node.$modify) {
    const modifier = createModifier({
      modifier: modifierName,
      modelClass,
      modifiers,
    });

    try {
      modifier(modifierQuery);
    } catch (err) {
      if (err instanceof modelClass.ModifierNotFoundError) {
        throw modelClass.createValidationError({
          type: ValidationErrorType.RelationExpression,
          message: `could not find modifier "${modifierName}" for relation "${relation!.name}"`,
        });
      } else {
        throw err;
      }
    }
  }

  return modifierQuery;
}

function ensureIdAndRelationPropsAreSelected({
  builder,
  tableNode,
}: {
  builder: QueryBuilder;
  tableNode: TableNode;
}): QueryBuilder {
  const tableRef = builder.tableRef();

  const cols = [
    ...builder.modelClass().getIdColumnArray(),
    ...tableNode.relation!.relatedProp.cols,
    ...tableNode.childNodes.reduce<string[]>(
      (cols, childNode) => [...cols, ...childNode.relation!.ownerProp.cols],
      [],
    ),
  ];

  const hasSelectionAs = createHasSelectionAs(builder);
  const selectStrings = uniqBy(cols)
    .filter((col: string) => !hasSelectionAs(col))
    .map((col: string) => `${tableRef}.${col}`);

  return builder.select(selectStrings);
}

function getSelectionsForNode({
  builder,
  tableNode,
  userSelectQueries,
}: {
  builder: QueryBuilder;
  tableNode: TableNode;
  userSelectQueries: UserSelectQueries;
}): { selections: Selection[]; internalSelections: Selection[] } {
  // Every node has a query: `build()` and `_buildJoinsForNode()` add them.
  const userSelectQuery = userSelectQueries.get(tableNode)!;
  // Only the joined subqueries select aggregates by their aliases. The root
  // query keeps treating the columns passed to them as selected.
  const isJoined = tableNode.parentNode !== null;
  const userSelections = isJoined
    ? findJoinSelections(userSelectQuery)
    : userSelectQuery.findAllSelections();
  const userSelectedAllColumns = isSelectAllSelectionSet(userSelections);
  const hasUserSelectionAs = isJoined
    ? createHasSelectionAs(userSelectQuery)
    : (column: string) => userSelectQuery.hasSelectionAs(column, column);

  let selections: Selection[] = [];
  let internalSelections: Selection[] = [];

  if (tableNode.parentNode) {
    selections = mapUserSelectionsFromSubqueryToMainQuery({ userSelections, tableNode });

    if (userSelectedAllColumns && tableNode.relation!.isObjectionManyToManyRelation) {
      const extraSelections = getJoinTableExtraSelectionsForNode({
        builder,
        tableNode,
        extras: tableNode.relation!.joinTableExtras,
      });
      selections = selections.concat(extraSelections);
    } else if (selectedExtrasOf.has(userSelectQuery)) {
      const extraSelections = getJoinTableExtraSelectionsForNode({
        builder,
        tableNode,
        extras: selectedExtrasOf.get(userSelectQuery)!,
      });
      selections = selections.concat(extraSelections);
    }
  }

  if (userSelectedAllColumns) {
    const allColumnSelections = getAllColumnSelectionsForNode({ builder, tableNode });
    selections = allColumnSelections.concat(selections);
  } else {
    const idSelections = getIdSelectionsForNode({ tableNode });

    for (const idSelection of idSelections) {
      // The id selections have a column.
      if (!hasUserSelectionAs(idSelection.column!)) {
        selections.push(idSelection);
        internalSelections.push(idSelection);
      }
    }
  }

  for (const childNode of tableNode.childNodes) {
    const childResult = getSelectionsForNode({ builder, tableNode: childNode, userSelectQueries });

    selections = selections.concat(childResult.selections);
    internalSelections = internalSelections.concat(childResult.internalSelections);
  }

  return {
    selections,
    internalSelections,
  };
}

function mapUserSelectionsFromSubqueryToMainQuery({
  userSelections,
  tableNode,
}: {
  userSelections: Selection[];
  tableNode: TableNode;
}): Selection[] {
  return userSelections.filter(isNotSelectAll).map((selection) => {
    // A user selection that isn't `*` has a name.
    return new Selection(
      tableNode.alias,
      selection.name,
      tableNode.getColumnAliasForColumn(selection.name!),
    );
  });
}

function getJoinTableExtraSelectionsForNode({
  builder,
  tableNode,
  extras,
}: {
  builder: QueryBuilder;
  tableNode: TableNode;
  extras: JoinTableExtra[];
}): Selection[] {
  return extras.map((extra) => {
    // A many to many relation, which has a join table.
    return new Selection(
      tableNode.getJoinTableAlias(builder)!,
      extra.joinTableCol,
      tableNode.getColumnAliasForColumn(extra.aliasCol),
    );
  });
}

// Removes the extra columns of a many-to-many join table from the `select()`s of
// `queries`, and returns them. Selected as `col` or `joinTable.col`, by the name
// of the column or of its property.
function takeSelectedExtras(tableNode: TableNode, queries: QueryBuilder[]): JoinTableExtra[] {
  const relation = tableNode.relation!;

  if (!relation.isObjectionManyToManyRelation || relation.joinTableExtras.length === 0) {
    return [];
  }

  const taken = new Set<JoinTableExtra>();

  for (const query of queries) {
    const keptArgs: unknown[][] = [];
    let changed = false;

    query.forEachOperation(isColumnSelectOperation, (op) => {
      const args = (op as SelectOperation).args ?? [];
      const kept = args.filter((arg) => {
        const extra = extraOfSelection(relation, arg);

        if (extra) {
          taken.add(extra);
        }

        return !extra;
      });

      changed ||= kept.length !== args.length;
      keptArgs.push(kept);
    });

    if (changed) {
      query.clear(isColumnSelectOperation);

      for (const args of keptArgs) {
        if (args.length > 0) {
          query.select(args);
        }
      }
    }
  }

  return relation.joinTableExtras.filter((extra) => taken.has(extra));
}

function isColumnSelectOperation(op: unknown): boolean {
  return isSelectOperation(op) && COLUMN_SELECTS.test((op as SelectOperation).name as string);
}

const COLUMN_SELECTS = /^(select|columns|column)$/;

function extraOfSelection(relation: JoinRelation, arg: unknown): JoinTableExtra | null {
  if (typeof arg !== 'string') {
    return null;
  }

  const selection = Selection.create(arg);

  if (!selection || !selection.column) {
    return null;
  }

  if (selection.table !== null && selection.table !== relation.joinTable) {
    return null;
  }

  return (
    relation.joinTableExtras.find(
      (extra) => extra.joinTableCol === selection.column || extra.aliasCol === selection.column,
    ) ?? null
  );
}

function getAllColumnSelectionsForNode({
  builder,
  tableNode,
}: {
  builder: QueryBuilder;
  tableNode: TableNode;
}): Selection[] {
  const table = tableOfColumns(builder, tableNode.modelClass);
  const tableMeta = tableNode.modelClass.tableMetadata({ table });

  if (!tableMeta) {
    throw new Error(
      `table metadata has not been fetched for table '${table}'. Are you trying to call toKnexQuery() for a withGraphJoined query? To make sure the table metadata is fetched see the objection.initialize function.`,
    );
  }

  return tableMeta.columns.map((columnName) => {
    return new Selection(
      tableNode.alias,
      columnName,
      tableNode.getColumnAliasForColumn(columnName),
    );
  });
}

function getIdSelectionsForNode({ tableNode }: { tableNode: TableNode }): Selection[] {
  return tableNode.modelClass.getIdColumnArray().map((columnName) => {
    return new Selection(
      tableNode.alias,
      columnName,
      tableNode.getColumnAliasForColumn(columnName),
    );
  });
}

function selectionsToStrings(selections: Selection[]): string[] {
  return selections.map((selection) => {
    const selectStr = `${selection.table}.${selection.column}`;
    return `${selectStr} as ${selection.alias}`;
  });
}

function isSelectAll(selection: Selection): boolean {
  return selection.column === '*';
}

function isNotSelectAll(selection: Selection): boolean {
  return selection.column !== '*';
}

// The selections that don't keep all columns selected decide it: a modifier that
// only selects aliased subqueries or raw SQL still selects all columns.
function isSelectAllSelectionSet(selections: Selection[]): boolean {
  selections = selections.filter((it) => !it.keepsSelectAll);
  return selections.length === 0 || selections.some(isSelectAll);
}

function selectsOnlyAliasesKeepingSelectAll(selections: Selection[]): boolean {
  return selections.length > 0 && selections.every((it) => it.keepsSelectAll);
}

// Like `builder.findAllSelections()`, but aggregates select their aliases
// instead of the columns they're passed (#2219). Aggregates without an alias
// are left out, as the name of their column differs between databases.
function findJoinSelections(builder: QueryBuilder): Selection[] {
  let selections: Selection[] = [];

  builder.forEachOperation(true, (op) => {
    if (isSelectOperation(op)) {
      selections = selections.concat(op.aggregateSelections || op.selections);
    }
  });

  return selections;
}

// `(column) => builder.hasSelectionAs(column, column)`, but ignoring the columns
// passed to aggregates, as they don't select them.
function createHasSelectionAs(builder: QueryBuilder): (column: string) => boolean {
  if (builder.has(isAggregateOperation)) {
    const selectionQuery = builder.clone().clear(isAggregateOperation);
    // Explicit, as a query with only aggregates doesn't select all columns.
    return (column) => selectionQuery.hasSelectionAs(column, column, true);
  } else {
    return (column) => builder.hasSelectionAs(column, column);
  }
}

// Only `SelectOperation`s have `aggregateSelections`. Checked without the
// class, which this module can't import: the modules import each other.
function isSelectOperation(op: unknown): op is SelectOperation {
  return (op as Partial<SelectOperation>).aggregateSelections !== undefined;
}

function isAggregateOperation(op: unknown): boolean {
  return isSelectOperation(op) && op.aggregateSelections !== null;
}

function checkAliasLength(modelClass: ModelClass, alias: string): void {
  if (alias.length > ID_LENGTH_LIMIT) {
    throw modelClass.createValidationError({
      type: ValidationErrorType.RelationExpression,
      message:
        `identifier ${alias} is over ${ID_LENGTH_LIMIT} characters long and would be truncated by the database engine. ` +
        'Pass `{ minimize: true }` as the options of `withGraphJoined()` to use short aliases.',
    });
  }
}

// Whether `expression` has the relations of `path`, like `['pets', 'toys']`.
function containsPath(expression: RelationExpression, path: string[]): boolean {
  let current: RelationExpression | null = expression;

  for (const name of path) {
    current = current.childExpression(name);

    if (current === null) {
      return false;
    }
  }

  return true;
}

function parseRows(parser: JoinResultParser, flatRows: unknown): unknown {
  return parser.parse(flatRows);
}

export { RelationJoiner, type FlatRow, type JoinModel, type JoinOptions, type JoinRelation };
