import { ModelGraphEdge } from '../../model/graph/ModelGraphEdge';
import { ValidationErrorType } from '../../model/ValidationError';
import { getRowKey } from './GraphData';
import type { GraphData, GraphNode, MarkedRow, RowMarker } from './GraphData';
import type { RelationProperty } from '../../relations/RelationProperty';

// The options of insertGraph and upsertGraph: booleans or arrays of relation paths.
type GraphOptionsInput = Record<string, unknown>;

const NO_RELATE = 'noRelate';
const NO_UNRELATE = 'noUnrelate';
const NO_INSERT = 'noInsert';
const NO_UPDATE = 'noUpdate';
const NO_DELETE = 'noDelete';

const UPDATE = 'update';
const RELATE = 'relate';
const UNRELATE = 'unrelate';
const INSERT_MISSING = 'insertMissing';
const FETCH_STRATEGY = 'fetchStrategy';
const ALLOW_REFS = 'allowRefs';
const INSERT_BATCH_SIZE = 'insertBatchSize';
const UPDATE_BATCH_SIZE = 'updateBatchSize';
const STRICT = 'strict';

const FetchStrategy = {
  OnlyIdentifiers: 'OnlyIdentifiers',
  Everything: 'Everything',
  OnlyNeeded: 'OnlyNeeded',
};

// The options that are `true` for every relation, or the paths of the relations.
const PATH_OPTIONS = [
  RELATE,
  UNRELATE,
  INSERT_MISSING,
  UPDATE,
  NO_INSERT,
  NO_UPDATE,
  NO_DELETE,
  NO_RELATE,
  NO_UNRELATE,
] as const;

// `insertGraph()` never updates or removes existing rows, and inserts the
// models that have ids.
const INSERT_ONLY_OPTIONS = {
  [NO_UPDATE]: true,
  [NO_DELETE]: true,
  [NO_UNRELATE]: true,
  [INSERT_MISSING]: true,
};

// The options that each method takes, for `checkStrictOptions()`.
// `insertGraph()` sets the options about existing rows itself.
// `UpsertGraphOptionName` is read from it, which tests/ts-drift compares with
// the typings.
const UPSERT_OPTION_NAMES = [
  ...PATH_OPTIONS,
  FETCH_STRATEGY,
  ALLOW_REFS,
  INSERT_BATCH_SIZE,
  UPDATE_BATCH_SIZE,
  STRICT,
] as const;
const INSERT_OPTION_NAMES: readonly UpsertGraphOptionName[] = [
  RELATE,
  NO_RELATE,
  NO_INSERT,
  ALLOW_REFS,
  INSERT_BATCH_SIZE,
  STRICT,
];

// In strict mode, the default since 5.0, an option that the method doesn't
// take throws, instead of being ignored: a misspelled `relat: true` would write
// a different graph. Options set to `undefined` count as not set.
function checkStrictOptions(options: GraphOptionsInput, insertOnly: boolean): void {
  if (options[STRICT] === false) {
    return;
  }

  const [method, names]: [string, readonly string[]] = insertOnly
    ? ['insertGraph', INSERT_OPTION_NAMES]
    : ['upsertGraph', UPSERT_OPTION_NAMES];

  for (const [name, value] of Object.entries(options)) {
    if (value !== undefined && !names.includes(name)) {
      throw new Error(
        `"${name}" is not an option of ${method}() in strict mode. Valid options are: ${names.join(', ')}.`,
      );
    }
  }
}

function assertOptionValues(options: GraphOptionsInput): void {
  for (const optionName of PATH_OPTIONS) {
    const option = options[optionName];

    if (option !== undefined && typeof option !== 'boolean' && !Array.isArray(option)) {
      throw new Error(
        `expected ${optionName} option value "${option}" to be an instance of boolean or array of strings`,
      );
    }
  }

  for (const optionName of [INSERT_BATCH_SIZE, UPDATE_BATCH_SIZE]) {
    const batchSize = options[optionName];

    if (
      batchSize !== undefined &&
      !(Number.isSafeInteger(batchSize) && (batchSize as number) > 0)
    ) {
      throw new Error(
        `expected ${optionName} option value "${batchSize}" to be a positive integer`,
      );
    }
  }
}

class GraphOptions {
  declare options: GraphOptionsInput;
  // Only `insertGraph()` sets it: it never fetches, updates or removes existing rows.
  declare insertOnly: boolean;
  // The graph of the `upsertGraph()` call whose recursive call this one is,
  // see `GraphData.placedNodesForRow()`.
  declare outerGraphData: GraphData | null;

  constructor(options: GraphOptionsInput | GraphOptions, insertOnly = false) {
    if (options instanceof GraphOptions) {
      this.options = options.options;
      this.insertOnly = options.insertOnly;
      this.outerGraphData = options.outerGraphData;
    } else {
      checkStrictOptions(options, insertOnly);
      // The planned actions don't read every option for every node, so their
      // values are checked here.
      assertOptionValues(options);
      this.options = insertOnly ? { ...options, ...INSERT_ONLY_OPTIONS } : options;
      this.insertOnly = insertOnly;
      this.outerGraphData = null;
    }
  }

  isFetchStrategy(strategy: string): boolean {
    if (!(FetchStrategy as Record<string, string>)[strategy]) {
      throw new Error(`unknown strategy "${strategy}"`);
    }

    if (!this.options[FETCH_STRATEGY]) {
      return strategy === FetchStrategy.OnlyNeeded;
    } else {
      return this.options[FETCH_STRATEGY] === strategy;
    }
  }

  // Whether the graph throws for the models it doesn't write, instead of
  // ignoring them, see `checkStrictGraph()`.
  isStrict(): boolean {
    // The default since 5.0: only `strict: false` turns it off.
    return this.options[STRICT] !== false;
  }

  // The options that list relation paths, with their paths.
  relationPathOptions(): [string, string[]][] {
    const pathOptions: [string, string[]][] = [];

    for (const optionName of PATH_OPTIONS) {
      const option = this.options[optionName];

      if (Array.isArray(option)) {
        pathOptions.push([optionName, option]);
      }
    }

    return pathOptions;
  }

  // Why the graph doesn't write `node`, whose action is `'ignore'`: the option
  // that turns off its insert or relate.
  ignoredBecause(node: GraphNode, graphData: GraphData): string {
    if (this._hasOption(node, NO_INSERT) && this.shouldInsertIgnoreDisable(node, graphData)) {
      return 'noInsert turns off its insert';
    } else if (
      this._hasOption(node, NO_RELATE) &&
      this.shouldRelateIgnoreDisable(node, graphData)
    ) {
      return 'noRelate turns off its relate';
    } else {
      return 'the options neither insert, relate nor patch it';
    }
  }

  // An `upsertGraph()` with noUpdate, noDelete, noUnrelate and insertMissing
  // is still an upsert: it must find the existing rows.
  isInsertOnly(): boolean {
    return this.insertOnly;
  }

  // Like `shouldRelate` but ignores settings that explicitly disable relate operations.
  shouldRelateIgnoreDisable(node: GraphNode, graphData: GraphData): boolean {
    if (node.isReference || node.isDbReference) {
      return true;
    }

    return (
      this._hasOption(node, RELATE) &&
      !getCurrentNode(node, graphData) &&
      !!node.parentEdge &&
      !!node.parentEdge.relation &&
      hasRelateProp(node) &&
      (graphData.nodeDbExistence.doesNodeExistInDb(node) || isInsertedByOtherPlace(node, graphData))
    );
  }

  // Whether the options ask to relate the node, whether or not it can be.
  hasRelateOption(node: GraphNode): boolean {
    return this._hasOption(node, RELATE);
  }

  shouldRelate(node: GraphNode, graphData: GraphData): boolean {
    return !this._hasOption(node, NO_RELATE) && this.shouldRelateIgnoreDisable(node, graphData);
  }

  // Like `shouldInsert` but ignores settings that explicitly disable insert operations.
  shouldInsertIgnoreDisable(node: GraphNode, graphData: GraphData): boolean {
    return (
      !getCurrentNode(node, graphData) &&
      !this.shouldRelateIgnoreDisable(node, graphData) &&
      (!node.hasId || this.shouldInsertMissing(node))
    );
  }

  shouldInsert(node: GraphNode, graphData: GraphData): boolean {
    return !this._hasOption(node, NO_INSERT) && this.shouldInsertIgnoreDisable(node, graphData);
  }

  shouldInsertMissing(node: GraphNode): boolean {
    return this._hasOption(node, INSERT_MISSING);
  }

  // Like `shouldPatch() || shouldUpdate()` but ignores settings that explicitly disable
  // update or patch operations.
  shouldPatchOrUpdateIgnoreDisable(node: GraphNode, graphData: GraphData): boolean {
    if (this.shouldRelate(node, graphData)) {
      // We should update all nodes that are going to be related. Note that
      // we don't actually update anything unless there is something to update
      // so this is just a preliminary test.
      return true;
    }

    return !!getCurrentNode(node, graphData);
  }

  // Whether a node that the graph relates or patches is written with `patch()`
  // or `update()`. With `noUpdate`, it's neither, and only the foreign keys of
  // its BelongsToOneRelations are patched.
  shouldPatch(node: GraphNode): boolean {
    return !this._hasOption(node, NO_UPDATE) && !this._hasOption(node, UPDATE);
  }

  shouldUpdate(node: GraphNode): boolean {
    return !this._hasOption(node, NO_UPDATE) && this._hasOption(node, UPDATE);
  }

  // Like `shouldUnrelate` but ignores settings that explicitly disable unrelate operations.
  shouldUnrelateIgnoreDisable(currentNode: GraphNode): boolean {
    return this._hasOption(currentNode, UNRELATE);
  }

  // `marker` is the marker of the row at this place, see
  // `GraphData.planActions()`: it replaces the options.
  shouldUnrelate(
    currentNode: GraphNode,
    graphData: GraphData,
    marker: RowMarker | null = null,
  ): boolean {
    return (
      !getNode(currentNode, graphData.graph) &&
      !hasIgnoredOtherModel(currentNode, graphData) &&
      !this._hasRowOption(currentNode, NO_UNRELATE, marker) &&
      (this._hasRowOption(currentNode, UNRELATE, marker)
        ? // The row of a HasOneRelation is still unrelated, which frees its
          // slot when the foreign key is unique.
          !isKeptInPlace(currentNode, graphData) &&
          (!isMovedByRelate(currentNode, graphData) ||
            currentNode.parentEdge!.relation.isOneToOne())
        : // The unrelate replaces a delete, so `noDelete` disables it too.
          !this._hasRowOption(currentNode, NO_DELETE, marker) &&
          shouldUnrelateKeptRow(currentNode, graphData))
    );
  }

  shouldDelete(
    currentNode: GraphNode,
    graphData: GraphData,
    marker: RowMarker | null = null,
  ): boolean {
    return (
      !getNode(currentNode, graphData.graph) &&
      !hasIgnoredOtherModel(currentNode, graphData) &&
      !this._hasRowOption(currentNode, NO_DELETE, marker) &&
      !this._hasRowOption(currentNode, UNRELATE, marker) &&
      // Rows that the graph keeps in another place must not be deleted (#214).
      !graphData.keptNodeForRow(currentNode)
    );
  }

  // A marked row must not be kept by the graph where its marker deletes or
  // unrelates it: in the same place, like `[{ id: 5, '#delete': true },
  // { id: 5 }]`, or, for `#delete`, in any other place. A row that another
  // place moves to another owner can be unrelated here: that's a move.
  checkMarkedRow(markedRow: MarkedRow, currentNode: GraphNode, graphData: GraphData): void {
    const { node, marker } = markedRow;
    const keptNode =
      getNode(currentNode, graphData.graph) ??
      (marker === 'delete'
        ? graphData.keptNodeForRow(currentNode)
        : isKeptInPlace(currentNode, graphData)
          ? graphData.keptNodeForRow(currentNode)
          : null);

    if (keptNode !== null) {
      throw node.modelClass.createValidationError({
        type: ValidationErrorType.InvalidGraph,
        message: `the model at ${node.dataPath.join('.')} is marked #${marker}, but the graph keeps its row at ${keptNode.dataPath.join('.') || 'the root'}`,
      });
    }
  }

  shouldInsertOrRelate(node: GraphNode, graphData: GraphData): boolean {
    return this.shouldInsert(node, graphData) || this.shouldRelate(node, graphData);
  }

  // The graph ignores models that it neither inserts, relates nor patches, like
  // models skipped by `noInsert` or `noRelate`. Only called before the first
  // write, see `GraphData.planActions()`.
  shouldIgnore(node: GraphNode, graphData: GraphData): boolean {
    return (
      !this.shouldInsertOrRelate(node, graphData) &&
      !this.shouldPatchOrUpdateIgnoreDisable(node, graphData)
    );
  }

  shouldDeleteOrUnrelate(currentNode: GraphNode, graphData: GraphData): boolean {
    return this.shouldDelete(currentNode, graphData) || this.shouldUnrelate(currentNode, graphData);
  }

  // How many rows of a table one insert statement of the graph writes, or
  // `undefined` for the default of the database, see `GraphAction`.
  insertBatchSize(): number | undefined {
    return this.options[INSERT_BATCH_SIZE] as number | undefined;
  }

  // How many rows of a table one update statement of the graph writes, see
  // `GraphPatchAction`. 1 by default: a batch updates the rows in the order of
  // the database, which can break a unique key that the graph's order keeps.
  updateBatchSize(): number {
    return (this.options[UPDATE_BATCH_SIZE] as number | undefined) ?? 1;
  }

  allowRefs(): boolean {
    return !!this.options[ALLOW_REFS];
  }

  rebasedOptions(newRoot: GraphNode, outerGraphData: GraphData): GraphOptions {
    const newOpt: GraphOptionsInput = {};
    const newRootRelationPath = newRoot.relationPathKey;

    for (const name of Object.keys(this.options)) {
      const value = this.options[name];

      if (Array.isArray(value)) {
        newOpt[name] = value
          .filter((it: string) => it.startsWith(newRootRelationPath))
          .map((it: string) => it.slice(newRootRelationPath.length + 1))
          .filter((it: string) => !!it);
      } else {
        newOpt[name] = value;
      }
    }

    // The options were checked when the graph's own options were made.
    const options = new GraphOptions(this);
    options.options = newOpt;
    options.outerGraphData = outerGraphData;
    return options;
  }

  // Like `_hasOption()` for the delete and unrelate options of a current node,
  // which its marker replaces: `#unrelate` is the `unrelate` option, and
  // `#delete` none of them.
  _hasRowOption(node: GraphNode, optionName: string, marker: RowMarker | null): boolean {
    return marker === null
      ? this._hasOption(node, optionName)
      : optionName === UNRELATE && marker === 'unrelate';
  }

  _hasOption(node: GraphNode, optionName: string): boolean {
    const option = this.options[optionName];

    if (Array.isArray(option)) {
      return option.indexOf(node.relationPathKey) !== -1;
    } else if (typeof option === 'boolean') {
      return option;
    } else if (option === undefined) {
      return false;
    } else {
      throw new Error(
        `expected ${optionName} option value "${option}" to be an instance of boolean or array of strings`,
      );
    }
  }
}

// For `HasMany` and `HasOne` relations, the relate prop is the id of the
// related model. Use the id state of the input graph, since the parent's
// insert copies the foreign key into the related model, which can complete
// a composite id that contains it and would turn an insert into a relate (#2544).
function hasRelateProp(node: GraphNode): boolean {
  const relation = node.parentEdge!.relation;

  if (relation.isObjectionHasManyRelation) {
    return node.hasId;
  } else {
    return relation.hasRelateProp(node.obj);
  }
}

function getCurrentNode(
  node: GraphNode | null | undefined,
  graphData: GraphData | null | undefined,
): GraphNode | null {
  if (!graphData || !node) {
    return null;
  }

  return graphData.currentGraph.nodeForNode(node);
}

// A row that the graph keeps in another place is unrelated here instead of
// being deleted, unless the graph moves it there by a relate.
function shouldUnrelateKeptRow(currentNode: GraphNode, graphData: GraphData): boolean {
  return (
    !!graphData.keptNodeForRow(currentNode) &&
    !isKeptInPlace(currentNode, graphData) &&
    !isMovedByRelate(currentNode, graphData)
  );
}

// Whether two relation properties are the same columns of the same table,
// with the same json paths: the expressions name the table, the column and
// the path, like `pet.data:ownerId`.
function isSameKey(a: RelationProperty, b: RelationProperty): boolean {
  if (a.size !== b.size) {
    return false;
  }

  for (let i = 0; i < a.size; ++i) {
    if (a.propDescription(i) !== b.propDescription(i)) {
      return false;
    }
  }

  return true;
}

// Whether another place of the graph keeps the row of `currentNode` where it
// is: through the same relation of the same owner row. A recursive
// `upsertGraph()` below a related node sees the places of the outer graph
// this way, e.g. a person's liked pets in a place that the moved person's
// own place leaves out (dito 90869e85).
// Whether another place of the graph inserts the row of `node`, which isn't in
// the database: one with `insertMissing`, the first of them if `node` has it
// too. The row exists once that place is inserted, so `node` relates it, like
// pet 20 in `{ pets: [{ id: 20 }], likedPets: [{ id: 20, name: 'X' }] }` with
// `insertMissing: ['likedPets']` (dito 90869e85).
function isInsertedByOtherPlace(node: GraphNode, graphData: GraphData): boolean {
  const { nodes } = graphData.graph;
  let insertingNodes = insertingNodesOf.get(nodes);

  if (insertingNodes === undefined) {
    insertingNodes = firstInsertingNodes(nodes, graphData.graphOptions);
    insertingNodesOf.set(nodes, insertingNodes);
  }

  const first = insertingNodes.get(getRowKey(node));
  return first !== undefined && first !== node;
}

// The first node with `insertMissing` of each row, for the nodes of a graph. A request can
// have thousands of them, so they aren't compared with each other.
const insertingNodesOf = new WeakMap<GraphNode[], Map<string, GraphNode>>();

function firstInsertingNodes(
  nodes: GraphNode[],
  graphOptions: GraphOptions,
): Map<string, GraphNode> {
  const firstNodes = new Map<string, GraphNode>();

  for (const node of nodes) {
    if (
      !node.isReference &&
      !node.isDbReference &&
      node.hasId &&
      graphOptions.shouldInsertMissing(node)
    ) {
      const key = getRowKey(node);

      if (!firstNodes.has(key)) {
        firstNodes.set(key, node);
      }
    }
  }

  return firstNodes;
}

function isKeptInPlace(currentNode: GraphNode, graphData: GraphData): boolean {
  const parentNode = currentNode.parentNode;

  if (!parentNode) {
    return false;
  }

  const relation = currentNode.parentEdge!.relation;
  const parentRowKey = getRowKey(parentNode);

  return graphData.keptNodesForRow(currentNode).some((keptNode) => {
    const keptParentNode = keptNode.parentNode;

    if (
      keptParentNode &&
      keptNode.parentEdge?.relation === relation &&
      getRowKey(keptParentNode) === parentRowKey
    ) {
      return true;
    }

    // The row may name the owner itself, through a BelongsToOneRelation on
    // the same key, like a person whose `parent` is the person whose
    // `children` leave it out: `{ id: 2, parent: { id: 1, children: [] } }`.
    return (
      !!relation.isObjectionHasManyRelation &&
      keptNode.edges.some(
        (edge) =>
          edge.type === ModelGraphEdge.Type.Relation &&
          edge.relation.isObjectionBelongsToOneRelation &&
          edge.isOwnerNode(keptNode) &&
          isSameKey(edge.relation.ownerProp, relation.relatedProp) &&
          getRowKey(edge.relatedNode) === parentRowKey,
      )
    );
  });
}

// Whether the graph moves the has-many row of `currentNode` to another owner
// through the same foreign key, e.g. by relating it through the same relation,
// or by placing it through another relation on the same columns, like a pet's
// `siblings` and its owner's `pets`. That place writes the foreign key, so the
// row isn't unrelated first, also with the `unrelate` option: the key may not
// be nullable (dito 90869e85).
function isMovedByRelate(currentNode: GraphNode, graphData: GraphData): boolean {
  const relation = currentNode.parentEdge?.relation;

  if (!relation?.isObjectionHasManyRelation) {
    return false;
  }

  return graphData.keptNodesForRow(currentNode).some((keptNode) => {
    const keptRelation = keptNode.parentEdge?.relation;

    return (
      !!keptRelation &&
      (keptRelation === relation ||
        (!!keptRelation.isObjectionHasManyRelation &&
          isSameKey(keptRelation.relatedProp, relation.relatedProp)))
    );
  });
}

// An ignored model that isn't the current model of a BelongsToOneRelation
// doesn't replace it, so we keep the current one instead of removing it as
// missing (#261).
function hasIgnoredOtherModel(currentNode: GraphNode, graphData: GraphData): boolean {
  const relation = currentNode.parentEdge?.relation;
  const parentNode = getNode(currentNode.parentNode, graphData.graph);

  return (
    !!relation?.isObjectionBelongsToOneRelation &&
    !!parentNode &&
    parentNode.edges.some(
      (edge) =>
        edge.relation === relation &&
        edge.isOwnerNode(parentNode) &&
        graphData.graphOptions.shouldIgnore(edge.relatedNode, graphData),
    )
  );
}

function getNode(
  currentNode: GraphNode | null | undefined,
  graph: GraphData['graph'] | null | undefined,
): GraphNode | null {
  if (!graph || !currentNode) {
    return null;
  }

  return graph.nodeForNode(currentNode);
}

export { GraphOptions, FetchStrategy, isMovedByRelate };
// The names of the options that `upsertGraph()` reads. The typings drift check
// compares them with `UpsertGraphOptions`.
type UpsertGraphOptionName = (typeof UPSERT_OPTION_NAMES)[number];

export type { GraphOptionsInput, UpsertGraphOptionName };
