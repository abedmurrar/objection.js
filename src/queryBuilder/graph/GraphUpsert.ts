import { ModelGraph } from '../../model/graph/ModelGraph';
import { ModelGraphEdge } from '../../model/graph/ModelGraphEdge';
import { createNotModelError } from '../../model/graph/ModelGraphBuilder';
import { GraphFetcher } from '../graph/GraphFetcher';
import { GraphInsert, findLateInserts } from './insert/GraphInsert';
import type { GraphOperation } from './GraphOperation';
import { GraphPatch } from './patch/GraphPatch';
import { GraphDelete } from './delete/GraphDelete';
import { GraphKeyPatch } from './patch/GraphKeyPatch';
import { describeId } from './describeId';
import { relatedKeyOf } from './relatedKey';
import { areDifferentKeys } from '../../relations/equalTexts';
import { unrelateKeyIndexes } from '../../relations/unrelateKeys';
import { GraphRelate } from './patch/GraphRelate';
import { GraphRecursiveUpsert } from './recursiveUpsert/GraphRecursiveUpsert';
import { GraphOptions } from './GraphOptions';
import { ValidationErrorType } from '../../model/ValidationError';
import { RelationExpression } from '../RelationExpression';
import { GraphNodeDbExistence } from './GraphNodeDbExistence';
import { takeStoredIds } from './storedIds';
import { GraphData, DELETE_MARKER, UNRELATE_MARKER } from './GraphData';
import { uniqBy, asArray, isObject, groupBy } from '../../utils/objectUtils';
import type { Graph, GraphEdge, GraphModel, GraphNode, MarkedRow, RowMarker } from './GraphData';
import type { GraphOptionsInput } from './GraphOptions';
import type { QueryBuilder } from '../QueryBuilder';
import type { RelationProperty } from '../../relations/RelationProperty';
import type { ModelClass } from '../QueryBuilderOperationSupport';

class GraphUpsert {
  declare objects: GraphModel[];
  declare isArray: boolean;
  declare upsertOpt: GraphOptionsInput;
  declare insertOnly: boolean;

  constructor({
    rootModelClass,
    objects,
    upsertOptions,
    insertOnly = false,
  }: {
    rootModelClass: ModelClass;
    objects: unknown;
    upsertOptions: GraphOptionsInput;
    insertOnly?: boolean;
  }) {
    checkCanBeConvertedToModels(rootModelClass, objects);

    this.objects = rootModelClass.ensureModelArray(objects, GraphUpsert.modelOptions);
    this.isArray = Array.isArray(objects);
    this.upsertOpt = upsertOptions;
    this.insertOnly = insertOnly;
  }

  static get modelOptions(): { skipValidation: boolean } {
    return { skipValidation: true };
  }

  async run(builder: QueryBuilder): Promise<GraphModel | GraphModel[]> {
    const modelClass = builder.modelClass();
    const graphOptions = new GraphOptions(this.upsertOpt, this.insertOnly);
    checkStrictRelationPaths(graphOptions, modelClass);

    const references = graphOptions.allowRefs() ? 'all' : 'known';
    const graph = ModelGraph.create(modelClass, this.objects, references) as Graph;
    const markedNodes = takeOutMarkedNodes(graph, graphOptions);
    assignDbRefsAsRelateProps(graph);

    const graphData = await createGraphData(builder, graphOptions, graph, markedNodes);

    // The checks look at the whole graph, so they run before it's pruned.
    checkForErrors(graphData, builder);
    pruneGraphs(graphData);
    graphData.planActions();
    checkForKeyConflicts(graphData, builder);
    checkForUnrelates(graphData);
    checkStrictGraph(graphData);
    shareRowKeys(graphData);

    await executeOperations(graphData, builder);

    if (markedNodes !== null) {
      removeMarkedModels(markedNodes);
    }

    return this.isArray ? this.objects : this.objects[0];
  }
}

// A model marked with `'#delete': true` deletes its row at its place, and one
// marked with `'#unrelate': true` unrelates it, whatever the options say for
// the rest of the graph, like a pet in `{ id: 1, pets: [{ id: 5, '#delete':
// true }] }` with `noDelete: true`. The marked models leave the graph, with
// their branches, before the current graph is fetched: the graph then leaves
// their rows out, and `GraphData.planActions()` gives the rows the actions of
// their markers. A marked model whose row isn't at its place does nothing, so
// a marker deletes only a row that the relation holds. Returns the marked nodes,
// or `null`, the usual case, when no model is marked.
function takeOutMarkedNodes(graph: Graph, graphOptions: GraphOptions): GraphNode[] | null {
  let nodes: GraphNode[] | null = null;

  for (const node of graph.nodes) {
    if (rowMarkerOf(node) !== null) {
      (nodes ??= []).push(node);
    }
  }

  if (nodes === null) {
    return null;
  }

  const nodesToRemove = new Set<GraphNode>();

  for (const node of nodes) {
    checkMarkedNode(node, rowMarkerOf(node)!, graphOptions);
    nodesToRemove.add(node);

    for (const descendantNode of node.descendantRelationNodes) {
      nodesToRemove.add(descendantNode);
    }
  }

  for (const node of nodesToRemove) {
    for (const edge of node.refEdges) {
      if (edge.isRelatedNode(node) && !nodesToRemove.has(edge.ownerNode)) {
        throw node.modelClass.createValidationError({
          type: ValidationErrorType.InvalidGraph,
          message: `could not resolve reference ${node.uid} at ${dataPathOf(edge.ownerNode)}: the model with that #id is marked #delete or #unrelate, or is below a marked model`,
        });
      }
    }
  }

  removeNodesFromGraph(nodesToRemove, graph);
  return nodes;
}

// The rows that the marked models mark, by their id paths. The ids must be those
// of `takeStoredIds()`.
function markedRowsOf(markedNodes: GraphNode[]): Map<string, MarkedRow> {
  const rows = new Map<string, MarkedRow>();

  for (const node of markedNodes) {
    const marker = rowMarkerOf(node)!;
    // A model below a new model has no id path, and no row at its place.
    const idPathKey = node.idPathKey;
    const other = idPathKey === null ? undefined : rows.get(idPathKey);

    if (other && other.marker !== marker) {
      throw node.modelClass.createValidationError({
        type: ValidationErrorType.InvalidGraph,
        message: `the model at ${dataPathOf(node)} is marked #${marker}, and the model at ${dataPathOf(other.node)} marks the same row #${other.marker}`,
      });
    }

    if (idPathKey !== null && !other) {
      rows.set(idPathKey, { node, marker });
    }
  }

  return rows;
}

// The marker of a model: `'delete'`, `'unrelate'` or `null`. A marker that's
// `false` is taken off the model, so that it isn't written as a column.
function rowMarkerOf(node: GraphNode): RowMarker | null {
  const obj = node.obj;
  const shouldDelete = obj[DELETE_MARKER];
  const shouldUnrelate = obj[UNRELATE_MARKER];

  if (shouldDelete === undefined && shouldUnrelate === undefined) {
    return null;
  }

  for (const [marker, value] of [
    [DELETE_MARKER, shouldDelete],
    [UNRELATE_MARKER, shouldUnrelate],
  ] as const) {
    if (value === false) {
      delete obj[marker];
    } else if (value !== undefined && value !== true) {
      throw node.modelClass.createValidationError({
        type: ValidationErrorType.InvalidGraph,
        message: `${marker} of the model at ${dataPathOf(node)} must be true or false`,
      });
    }
  }

  if (shouldDelete === true && shouldUnrelate === true) {
    throw node.modelClass.createValidationError({
      type: ValidationErrorType.InvalidGraph,
      message: `the model at ${dataPathOf(node)} is marked both #delete and #unrelate`,
    });
  }

  return shouldDelete === true ? 'delete' : shouldUnrelate === true ? 'unrelate' : null;
}

function checkMarkedNode(node: GraphNode, marker: RowMarker, graphOptions: GraphOptions): void {
  let reason: string | null = null;

  if (graphOptions.isInsertOnly()) {
    reason = 'insertGraph() only inserts and relates. Use upsertGraph() instead';
  } else if (!node.parentNode) {
    reason = `upsertGraph() doesn't ${marker} root models`;
  } else if (node.isReference || node.isDbReference || node.uid !== undefined) {
    reason = 'a marked model can have no #id, #ref or #dbRef';
  } else if (!node.hasId) {
    reason = 'a marked model needs its id, which finds its row';
  }

  if (reason !== null) {
    throw node.modelClass.createValidationError({
      type: ValidationErrorType.InvalidGraph,
      message: `the model at ${dataPathOf(node)} is marked #${marker}: ${reason}`,
    });
  }
}

// The marked models leave the result, as their rows left their places: a
// relation that held one is an array without it, or null.
function removeMarkedModels(nodes: GraphNode[]): void {
  for (const node of nodes) {
    const parentObj = node.parentNode!.obj;
    const relationName = node.parentEdge!.relation.name;
    const related = parentObj[relationName];

    if (Array.isArray(related)) {
      const index = related.indexOf(node.obj);

      if (index !== -1) {
        related.splice(index, 1);
      }
    } else if (related === node.obj) {
      parentObj[relationName] = null;
    }
  }
}

function checkCanBeConvertedToModels(modelClass: ModelClass, objects: unknown): void {
  asArray(objects).forEach((obj: unknown) => {
    if (!isObject(obj)) {
      throw createNotModelError(modelClass, obj);
    }
  });
}

function assignDbRefsAsRelateProps(graph: Graph): void {
  for (const node of graph.nodes) {
    if (!node.parentEdge || !node.parentEdge.relation || !node.isDbReference) {
      continue;
    }

    node.parentEdge.relation.setRelateProp(node.obj, asArray(node.dbReference));
  }
}

async function createGraphData(
  builder: QueryBuilder,
  graphOptions: GraphOptions,
  graph: Graph,
  markedNodes: GraphNode[] | null,
): Promise<GraphData> {
  const currentGraph = await fetchCurrentGraph(builder, graphOptions, graph);
  const rows = currentGraph.nodes.map((node) => node.obj);
  const outerNodes = graphOptions.outerGraphData?.similarNodes(rows) ?? [];

  await takeStoredIds(
    builder,
    markedNodes === null && outerNodes.length === 0
      ? graph.nodes
      : [...graph.nodes, ...(markedNodes ?? []), ...outerNodes],
    rows,
  );
  graphOptions.outerGraphData?.indexPlacedNodes(outerNodes);

  const nodeDbExistence = await GraphNodeDbExistence.create({
    builder,
    graph,
    graphOptions,
    currentGraph,
  });

  return new GraphData({
    graph,
    currentGraph,
    graphOptions,
    nodeDbExistence,
    markedRows: markedNodes === null ? null : markedRowsOf(markedNodes),
  });
}

function fetchCurrentGraph(
  builder: QueryBuilder,
  graphOptions: GraphOptions,
  graph: Graph,
): Promise<Graph> {
  if (graphOptions.isInsertOnly()) {
    return Promise.resolve(ModelGraph.createEmpty() as Graph);
  } else {
    return GraphFetcher.fetchCurrentGraph({ builder, graph, graphOptions });
  }
}

// Remove branches from the graph that require no operations. For example
// we never want to do anything for descendant nodes of a node that is
// deleted or unrelated. We never delete recursively.
function pruneGraphs(graphData: GraphData): void {
  pruneRelatedBranches(graphData);
  pruneSkippedBranches(graphData);

  if (!graphData.graphOptions.isInsertOnly()) {
    pruneDeletedBranches(graphData);
  }
}

function pruneRelatedBranches(graphData: GraphData): void {
  const relateNodes = graphData.graph.nodes.filter((node) => {
    return (
      !graphData.currentGraph.nodeForNode(node) &&
      !graphData.graphOptions.shouldInsertIgnoreDisable(node, graphData)
    );
  });

  const roots = findRoots(relateNodes);
  checkForReferencesIntoRelatedBranches(roots, graphData.graph);
  removeBranchesFromGraph(roots, graphData.graph);
}

// The branches below related nodes are written by a recursive `upsertGraph()`,
// after the rest of the graph. A reference from the rest of the graph into one
// of them can't be resolved: what it refers to doesn't exist yet when the node
// that refers to it is written. References between two such branches work.
function checkForReferencesIntoRelatedBranches(branchRoots: GraphNode[], graph: Graph): void {
  if (
    !branchRoots.length ||
    !graph.edges.some((edge) => edge.type === ModelGraphEdge.Type.Reference)
  ) {
    return;
  }

  const branches = branchRoots.map((root) => ({ root, nodes: root.descendantRelationNodes }));
  const branchNodes = new Set(branches.flatMap((branch) => branch.nodes));

  for (const { root, nodes } of branches) {
    for (const node of nodes) {
      for (const edge of node.refEdges) {
        if (edge.isRelatedNode(node) && !branchNodes.has(edge.ownerNode)) {
          throw node.modelClass.createValidationError({
            type: ValidationErrorType.InvalidGraph,
            message: `could not resolve reference ${node.uid} at ${edge.ownerNode.dataPath.join('.') || 'the root'}: the model with that #id is in the graph of a related model (${root.dataPath.join('.')}), which upsertGraph() writes after the rest of the graph. Only the graphs of other related models can refer to it.`,
          });
        }
      }
    }
  }
}

// Nothing is written below nodes that `noInsert` skips, as their descendants
// would be orphans (#215). Branches that references from outside point into
// are kept, since the references need their models.
function pruneSkippedBranches(graphData: GraphData): void {
  const { graph, graphOptions } = graphData;

  const skippedNodes = graph.nodes.filter((node) => {
    return (
      graphOptions.shouldInsertIgnoreDisable(node, graphData) &&
      !graphOptions.shouldInsert(node, graphData) &&
      !isReferencedFromOutside(node.descendantRelationNodes)
    );
  });

  removeBranchesFromGraph(findRoots(skippedNodes), graph);
}

function isReferencedFromOutside(nodes: GraphNode[]): boolean {
  const nodeSet = new Set(nodes);

  return nodes.some((node) =>
    node.refEdges.some((edge) => edge.isRelatedNode(node) && !nodeSet.has(edge.ownerNode)),
  );
}

function pruneDeletedBranches(graphData: GraphData): void {
  const { graph, currentGraph } = graphData;

  const deleteNodes = currentGraph.nodes.filter((currentNode) => !graph.nodeForNode(currentNode));
  const roots = findRoots(deleteNodes);

  // Don't delete relations the graph doesn't even mention. So if no place of
  // the parent row has the relation, it's not supposed to be deleted. A row
  // may have several places, like `[{ id: 1, pets: [] }, { id: 1, name: 'a' }]`,
  // and `nodeForNode()` only finds one of them (dito 90869e85).
  let nodesByIdPathKey: Map<string | null, GraphNode[]> | null = null;

  const rootsNotInRelation = roots.filter((deleteRoot) => {
    if (!deleteRoot.parentNode) {
      return false;
    }

    const { relation } = deleteRoot.parentEdge!;
    const parentNode = graph.nodeForNode(deleteRoot.parentNode);

    if (!parentNode) {
      return false;
    }

    if (parentNode.obj[relation.name] !== undefined) {
      return false;
    }

    nodesByIdPathKey ??= groupBy(graph.nodes, (node: GraphNode) => node.idPathKey);
    const parentNodes = nodesByIdPathKey.get(parentNode.idPathKey) ?? [];

    return parentNodes.every((node) => node.obj[relation.name] === undefined);
  });

  removeBranchesFromGraph(roots, currentGraph);
  removeNodesFromGraph(new Set(rootsNotInRelation), currentGraph);
}

function findRoots(nodes: GraphNode[]): GraphNode[] {
  const nodeSet = new Set(nodes);

  return uniqBy(
    nodes.filter((node) => {
      let parentNode = node.parentNode;

      while (parentNode) {
        if (nodeSet.has(parentNode)) {
          return false;
        }

        parentNode = parentNode.parentNode;
      }

      return true;
    }),
  );
}

function removeBranchesFromGraph(branchRoots: GraphNode[], graph: Graph): void {
  const nodesToRemove = new Set(
    branchRoots.reduce<GraphNode[]>(
      (nodesToRemove, node) => [...nodesToRemove, ...node.descendantRelationNodes],
      [],
    ),
  );

  removeNodesFromGraph(nodesToRemove, graph);
}

function removeNodesFromGraph(nodesToRemove: Set<GraphNode>, graph: Graph): Graph {
  const edgesToRemove = new Set<GraphEdge>();

  for (const node of nodesToRemove) {
    for (const edge of node.edges) {
      const otherNode = edge.getOtherNode(node);

      if (!nodesToRemove.has(otherNode)) {
        otherNode.removeEdge(edge);
        edgesToRemove.add(edge);
      }
    }
  }

  graph.nodes = graph.nodes.filter((node) => !nodesToRemove.has(node));
  graph.edges = graph.edges.filter((edge) => !edgesToRemove.has(edge));

  return graph;
}

function checkForErrors(graphData: GraphData, builder: QueryBuilder): void {
  checkForNotFoundErrors(graphData, builder);
  checkForUnallowedRelationErrors(graphData, builder);
  checkForUnallowedReferenceErrors(graphData, builder);

  if (graphData.graphOptions.isInsertOnly()) {
    checkForHasManyRelateErrors(graphData);
    checkForInsertBelowRelateErrors(graphData, builder);
  }
}

// `upsertGraph` upserts the branches below related models recursively, but
// `insertGraph` prunes them, which would drop the new models there (dito
// #217). 4.x logged a warning. Models with ids below related models count as
// fetched models with their relations loaded, and are left alone.
function checkForInsertBelowRelateErrors(graphData: GraphData, builder: QueryBuilder): void {
  const { graph, graphOptions } = graphData;
  // Runs for every `insertGraph()`, so the cheap tests come first: a node
  // without child nodes has nothing below it, and only the `relate` option,
  // `#ref` and `#dbRef` relate a node.
  const mayRelate = !!graphOptions.options.relate;

  for (const node of graph.nodes) {
    if (
      node.edges.length > (node.parentEdge ? 1 : 0) &&
      (mayRelate || node.isReference || node.isDbReference) &&
      graphOptions.shouldRelate(node, graphData)
    ) {
      const newNode = node.descendantRelationNodes.find(
        (descendantNode) =>
          !descendantNode.hasId && graphOptions.shouldInsert(descendantNode, graphData),
      );

      if (newNode) {
        throw builder.modelClass().createValidationError({
          type: ValidationErrorType.InvalidGraph,
          message:
            `insertGraph() can't insert the new model at '${newNode.dataPathKey.substring(1)}' ` +
            'below a related model. Insert it with a separate query or use upsertGraph() instead.',
        });
      }
    }
  }
}

// In strict mode, the models that the graph doesn't write throw, instead of
// being ignored, like a new model that `noInsert` turns off. Runs after
// `planActions()`, before the first write.
function checkStrictGraph(graphData: GraphData): void {
  const { graph, graphOptions } = graphData;

  if (!graphOptions.isStrict()) {
    return;
  }

  const node = graph.nodes.find((node) => node.action === 'ignore');

  if (node) {
    throw node.modelClass.createValidationError({
      type: ValidationErrorType.InvalidGraph,
      message: `the model at ${dataPathOf(node)} isn't written in strict mode: ${graphOptions.ignoredBecause(node, graphData)}`,
    });
  }
}

// In strict mode, the relation paths of the options must name relations of
// the models: a misspelled path matches no model, so it changes nothing.
function checkStrictRelationPaths(graphOptions: GraphOptions, modelClass: ModelClass): void {
  if (!graphOptions.isStrict()) {
    return;
  }

  for (const [optionName, paths] of graphOptions.relationPathOptions()) {
    for (const path of paths) {
      // The empty path names the root models, like `insertMissing: ['']`.
      if (path === '') {
        continue;
      }

      let pathModelClass = modelClass;

      for (const name of path.split('.')) {
        const relation = pathModelClass.getRelationUnsafe(name);

        if (!relation) {
          throw modelClass.createValidationError({
            type: ValidationErrorType.InvalidGraph,
            message: `${pathModelClass.name} has no relation "${name}" in "${path}" of the ${optionName} option`,
          });
        }

        pathModelClass = relation.relatedModelClass;
      }
    }
  }
}

function dataPathOf(node: GraphNode): string {
  return node.dataPath.join('.') || 'the root';
}

function checkForNotFoundErrors(graphData: GraphData, builder: QueryBuilder): void {
  const { graphOptions, currentGraph, graph } = graphData;
  // The branches below related nodes are upserted and checked by nested
  // `upsertGraph` calls, against the current graphs of the related nodes
  // (dito #220). Only found once a node is missing.
  let nestedNodes: Set<GraphNode> | null = null;

  for (const node of graph.nodes) {
    if (
      node.obj.$hasId() &&
      !graphOptions.shouldInsertIgnoreDisable(node, graphData) &&
      !graphOptions.shouldRelateIgnoreDisable(node, graphData) &&
      !currentGraph.nodeForNode(node)
    ) {
      nestedNodes ??= new Set(
        graph.nodes
          .filter((node) => graphOptions.shouldRelate(node, graphData))
          .flatMap((node) => node.descendantRelationNodes),
      );

      if (nestedNodes.has(node)) {
        continue;
      }

      if (!node.parentNode) {
        throw node.modelClass.createNotFoundError(builder.context(), {
          message: `root model (id=${describeId(node.obj.$id())}) does not exist. If you want to insert it with an id, use the insertMissing option`,
          dataPath: node.dataPath,
        });
      } else if (
        graphOptions.hasRelateOption(node) &&
        !node.parentEdge!.relation.isObjectionHasManyRelation &&
        !node.parentEdge!.relation.hasRelateProp(node.obj)
      ) {
        // A relation by a key other than the id relates a model by that key.
        const { relation } = node.parentEdge!;

        throw node.modelClass.createNotFoundError(builder.context(), {
          message: `model (id=${describeId(node.obj.$id())}) can't be related to model (id=${describeId(node.parentNode.obj.$id())}) by its id: relation "${relation.name}" relates ${node.modelClass.name} by ${relation.relatedProp.props.map((prop) => `"${prop}"`).join(', ')}, which the model doesn't have. Give it to relate the model.`,
          dataPath: node.dataPath,
        });
      } else {
        throw node.modelClass.createNotFoundError(builder.context(), {
          message: `model (id=${describeId(node.obj.$id())}) is not a child of model (id=${describeId(node.parentNode.obj.$id())}). If you want to relate it, use the relate option. If you want to insert it with an id, use the insertMissing option`,
          dataPath: node.dataPath,
        });
      }
    }
  }
}

// A row can't be related by a key that has another value for a column of the row's
// own id, like the `tenantId` that both start with. The id of an existing row is
// never written: the rest of the key was written alone, which related the row to a
// row of its own tenant, or the row that has the other id was looked for. A new row
// got the value of the key, so it was inserted for the tenant of the related row.
// The same goes for a join row whose two keys share such a column.
function checkForKeyConflicts(graphData: GraphData, builder: QueryBuilder): void {
  for (const node of graphData.graph.nodes) {
    const { parentEdge, parentNode } = node;

    if (parentEdge === null || parentNode === null || node.action === 'ignore') {
      continue;
    }

    const { relation } = parentEdge;
    let conflict: string | null = null;

    if (relation.isObjectionManyToManyRelation) {
      if (node.action !== 'patch' && relation.joinTableSharedKeys.length > 0) {
        conflict = relation.sharedKeyConflict(
          relation.ownerProp.props.map((_, i) => keyValueOf(parentNode, relation.ownerProp, i)),
          rowOf(node),
        );
      }
    } else if (relation.isObjectionBelongsToOneRelation) {
      conflict = idConflict(parentNode, relation.ownerProp, node, relation.relatedProp);
    } else if (relation.isObjectionHasManyRelation && node.action === 'relate') {
      // A new row gets the key of its parent, like in `insert()`.
      conflict = idConflict(node, relation.relatedProp, parentNode, relation.ownerProp);
    }

    if (conflict !== null) {
      throw builder.modelClass().createValidationError({
        type: ValidationErrorType.InvalidGraph,
        message: `model (id=${describeId(rowOf(node).$id())}) can't be related to model (id=${describeId(rowOf(parentNode).$id())}) by the relation "${relation.name}": ${conflict}`,
      });
    }
  }
}

// `unrelate()` throws when all of the key is part of the id of the row that has it,
// as there is nothing to set to null. So does a graph, before its first write.
function checkForUnrelates(graphData: GraphData): void {
  for (const { action, parentEdge } of graphData.currentGraph.nodes) {
    if (action === 'unrelate') {
      const { relation } = parentEdge!;

      if (relation.isObjectionBelongsToOneRelation) {
        unrelateKeyIndexes(relation, relation.ownerProp, relation.ownerModelClass);
      } else if (relation.isObjectionHasManyRelation) {
        unrelateKeyIndexes(relation, relation.relatedProp, relation.relatedModelClass);
      }
    }
  }
}

// Why the row of `keyNode` can't have the key `keyProp` to the row of `otherNode`.
function idConflict(
  keyNode: GraphNode,
  keyProp: RelationProperty,
  otherNode: GraphNode,
  otherProp: RelationProperty,
): string | null {
  const idProps = keyNode.modelClass.getIdPropertyArray();

  for (let i = 0; i < keyProp.size; ++i) {
    if (!idProps.includes(keyProp.props[i])) {
      continue;
    }

    const value = keyValueOf(keyNode, keyProp, i);
    const otherValue = keyValueOf(otherNode, otherProp, i);

    if (areDifferentKeys(value, otherValue)) {
      return `"${keyProp.props[i]}" is part of the id of a ${keyNode.modelClass.name}, and would change from ${value} to ${otherValue}`;
    }
  }

  return null;
}

// A `#ref` gets the values of the row it refers to when it's written.
function rowOf(node: GraphNode): GraphNode['obj'] {
  return node.isReference ? node.referencedNode!.obj : node.obj;
}

// The value that the row of `node` has for a column of `prop` once it's written. A
// new row gets the key to its owner, whatever the graph gives for it: a new movie
// below a studio has the tenant of the studio. Without a value, a new row gets the one
// of its related row in a belongs-to-one relation.
function keyValueOf(node: GraphNode, prop: RelationProperty, index: number): unknown {
  const row = node.isReference ? node.referencedNode! : node;
  const { parentEdge, parentNode } = row;
  const indexIn = (key: RelationProperty) =>
    key.props.findIndex((name, i) => name === prop.props[index] && key.isColumn(i));

  if (row.action !== 'insert' || !prop.isColumn(index)) {
    return prop.getProp(row.obj, index);
  }

  if (parentEdge?.relation.isObjectionHasManyRelation) {
    const i = indexIn(parentEdge.relation.relatedProp);

    if (i !== -1) {
      return keyValueOf(parentNode!, parentEdge.relation.ownerProp, i);
    }
  }

  const value = prop.getProp(row.obj, index);

  if (value === undefined) {
    for (const edge of row.edges) {
      if (
        edge.type === ModelGraphEdge.Type.Relation &&
        edge.isOwnerNode(row) &&
        edge.relation.isObjectionBelongsToOneRelation
      ) {
        const { relation, relatedNode } = edge;
        const i = indexIn(relation.ownerProp);

        if (i !== -1) {
          // The row of a `#ref` can depend on this one, which is an error later.
          return relatedNode.isReference
            ? relation.relatedProp.getProp(rowOf(relatedNode), i)
            : keyValueOf(relatedNode, relation.relatedProp, i);
        }
      }
    }
  }

  return value;
}

function checkForUnallowedRelationErrors(graphData: GraphData, builder: QueryBuilder): void {
  const { graph } = graphData;
  const allowedExpression = builder.allowedGraphExpression();

  if (allowedExpression) {
    const rootsObjs = graph.nodes.filter((node) => !node.parentEdge).map((node) => node.obj);
    const expression = RelationExpression.fromModelGraph(rootsObjs);

    if (!allowedExpression.isSubExpression(expression)) {
      throw builder.modelClass().createValidationError({
        type: ValidationErrorType.UnallowedRelation,
        message: 'trying to upsert an unallowed relation',
      });
    }
  }
}

function checkForUnallowedReferenceErrors(graphData: GraphData, builder: QueryBuilder): void {
  const { graph, graphOptions } = graphData;

  if (graphOptions.allowRefs()) {
    return;
  }

  if (graph.edges.some((edge) => edge.type === ModelGraphEdge.Type.Reference)) {
    throw builder.modelClass().createValidationError({
      type: ValidationErrorType.InvalidGraph,
      message:
        '#ref references are not allowed in a graph by default. see the allowRefs insert/upsert graph option',
    });
  }
}

function checkForHasManyRelateErrors(graphData: GraphData): void {
  const { graph, graphOptions } = graphData;

  for (const node of graph.nodes) {
    if (
      graphOptions.shouldRelate(node, graphData) &&
      node.parentEdge!.relation.isObjectionHasManyRelation
    ) {
      throw new Error(
        'You cannot relate HasManyRelation or HasOneRelation using insertGraph, because those require update operations. Consider using upsertGraph instead.',
      );
    }
  }
}

// Relates the rows that move to existing owners, deletes the rows that aren't
// rows of BelongsToOneRelations, patches the rows whose keys other writes read,
// inserts, patches the other rows, deletes the rows of
// BelongsToOneRelations that the patches stopped referencing, then upserts
// recursively, one action at a time (#212, #214). The actions of every
// operation are created before the first one runs, so an error in creating
// them, e.g. for a cycle, writes nothing.
// The places of a row give their related rows the same keys: the value that a
// place which writes the key gives, by patching the row or by relating it to an
// owner of a HasManyRelation, else the stored one. A place under
// `noUpdate` writes none of its own columns, so with
// `{ id: 1, code: 'zz', badges: [{ name: 'nb' }] }` the new badge gets the code
// that person 1 has, not `'zz'`. A place that leaves the key out, like
// `{ id: 3, badges: [{ name: 'nb' }] }` next to `{ id: 3, code: 'x' }`, gives
// its badges `'x'`. Ids are never written, so they're skipped at once.
function shareRowKeys(graphData: GraphData): void {
  const { graphOptions } = graphData;

  // Only `noUpdate` leaves places unwritten, and only a row in several places
  // has other places to read from.
  if (
    graphOptions.isInsertOnly() ||
    (!graphOptions.options.noUpdate && !graphData.hasRowPatchedInPlaces())
  ) {
    return;
  }

  for (const node of graphData.graph.nodes) {
    if (node.isReference) {
      continue;
    }

    const idProps = node.modelClass.getIdPropertyArray();
    let currentNode: GraphNode | null | undefined;
    let written = false;

    for (const edge of node.edges) {
      const prop = edge.type === ModelGraphEdge.Type.Relation ? readKeyOf(edge, node) : null;

      if (!prop || prop.props.every((name) => idProps.includes(name))) {
        continue;
      }

      if (currentNode === undefined) {
        currentNode = graphData.currentGraph.nodeForNode(node);
        written = !!currentNode && isWritten(graphData, node);
      }

      if (!currentNode) {
        break;
      }

      const storedNode = currentNode;

      prop.forEach((i: number) => {
        const value = prop.getProp(node.obj, i);

        if ((written && value !== undefined) || idProps.includes(prop.props[i])) {
          return;
        }

        const writtenValue = writtenValueOf(graphData, node, prop, i);

        if (writtenValue !== undefined) {
          prop.setProp(node.obj, i, writtenValue);
        } else if (!written && value !== undefined) {
          prop.setProp(node.obj, i, prop.getProp(storedNode.obj, i));
        }
      });
    }
  }
}

function isWritten(graphData: GraphData, node: GraphNode): boolean {
  return graphData.graphOptions.shouldPatch(node) || graphData.graphOptions.shouldUpdate(node);
}

// The value of the key that another place of the row of `node` writes: by
// patching it, by relating the row to an owner of a HasManyRelation or a
// HasOneRelation, which writes the owner's key to the row's foreign key, or by
// relating the row's BelongsToOneRelation, which writes the related key, also
// under `noUpdate`.
function writtenValueOf(
  graphData: GraphData,
  node: GraphNode,
  prop: RelationProperty,
  i: number,
): unknown {
  for (const place of graphData.keptPlacesOfRow(node)) {
    if (place === node || place.isReference || place.isDbReference) {
      continue;
    }

    const value =
      place.action === 'relate'
        ? relatedValueOf(graphData, place, prop.props[i])
        : place.action === 'patch'
          ? ((isWritten(graphData, place) ? prop.getProp(place.obj, i) : undefined) ??
            relatedKeyOf(place, prop.props[i]))
          : undefined;

    if (value !== undefined) {
      return value;
    }
  }

  return undefined;
}

// The value that relating `place` to its parent writes to its prop `name`, if
// the relation is a HasManyRelation or a HasOneRelation whose foreign key has
// it, and the parent's key is known before the writes: with pets that relate
// to persons by `ownerId`, `{ id: 2, pets: [{ id: 1 }] }` writes 2 to pet 1's
// `ownerId`, which the `siblings` of pet 1 read in its other places.
function relatedValueOf(graphData: GraphData, place: GraphNode, name: string): unknown {
  const relation = place.parentEdge?.relation;
  const parentNode = place.parentNode;

  if (!relation?.isObjectionHasManyRelation || !parentNode || parentNode.isReference) {
    return undefined;
  }

  const index = relation.relatedProp.props.indexOf(name);

  if (index === -1) {
    return undefined;
  }

  const value = relation.ownerProp.getProp(parentNode.obj, index);

  if (value !== undefined || parentNode.action === 'insert') {
    return value;
  }

  const currentParentNode = graphData.currentGraph.nodeForNode(parentNode);
  return currentParentNode ? relation.ownerProp.getProp(currentParentNode.obj, index) : undefined;
}

// The key of `node` that the related rows of `edge` read: not the foreign keys
// that `node` holds, which it writes also under `noUpdate`.
function readKeyOf(edge: GraphEdge, node: GraphNode): RelationProperty | null {
  const { relation } = edge;

  if (edge.isOwnerNode(node)) {
    return relation.isObjectionBelongsToOneRelation ? null : relation.ownerProp;
  } else {
    return relation.isObjectionBelongsToOneRelation || relation.joinTable
      ? relation.relatedProp
      : null;
  }
}

// The writes from the inserts on, with the inserts that wait for the moves of
// `GraphPatch` or `GraphRecursiveUpsert` after them, and the relates that wait
// for these inserts, see `findLateInserts()`.
function writesFromInserts(graphData: GraphData): GraphOperation[] {
  const { lateNodes, afterNestedUpserts, hasLateRelates } = findLateInserts(graphData);
  const rest = [
    new GraphDelete(graphData, { belongsToOne: true }),
    new GraphRecursiveUpsert(graphData),
  ];

  if (lateNodes.size === 0) {
    return [new GraphInsert(graphData), new GraphPatch(graphData), ...rest];
  }

  const patch = new GraphPatch(graphData, { lateNodes });
  const late: GraphOperation[] = [new GraphInsert(graphData, { lateNodes, late: true })];

  if (hasLateRelates) {
    late.push(new GraphPatch(graphData, { lateNodes, late: true }));
  }

  return afterNestedUpserts
    ? [new GraphInsert(graphData, { lateNodes }), patch, ...rest, ...late]
    : [new GraphInsert(graphData, { lateNodes }), patch, ...late, ...rest];
}

async function executeOperations(graphData: GraphData, builder: QueryBuilder): Promise<void> {
  const operations = graphData.graphOptions.isInsertOnly()
    ? [new GraphInsert(graphData)]
    : [
        new GraphRelate(graphData),
        new GraphDelete(graphData, { belongsToOne: false }),
        new GraphKeyPatch(graphData),
        ...writesFromInserts(graphData),
      ];

  const operationActions = operations.map((operation) => operation.createActions());

  for (const actions of operationActions) {
    for (const action of actions) {
      await action.run(builder);
    }
  }
}

export { GraphUpsert };
