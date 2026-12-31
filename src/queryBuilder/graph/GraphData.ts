import { groupBy } from '../../utils/objectUtils';
import { canHaveOtherSpellings, similarRowKey } from './storedIds';
import type { GraphNodeDbExistence } from './GraphNodeDbExistence';
import type { GraphOptions } from './GraphOptions';
import type { ModelClass } from '../QueryBuilderOperationSupport';
import type { Model } from '../operations/types';
import type { Relation } from '../../relations/Relation';

// What the graph operations use of the graph classes in model/graph/. An edge
// of a `ModelGraph` has a `relation` of `Relation | null`: it's null on the
// reference edges. The graph operations read it only on the relation edges, so
// they cast the graphs they create to `Graph`.

// A model instance.
type GraphModel = Model;

// The relation of an edge. The flags are defined by the relation subclasses.
type GraphRelation = Relation & {
  isObjectionHasManyRelation?: boolean;
  isObjectionBelongsToOneRelation?: boolean;
  isObjectionManyToManyRelation?: boolean;
};

interface GraphNode {
  modelClass: ModelClass;
  obj: GraphModel;
  edges: GraphEdge[];
  refEdges: GraphEdge[];
  userData: Record<string, unknown>;
  // See `GraphData.planActions()`.
  action: GraphNodeAction | null;
  hasId: boolean;
  uid: unknown;
  parentEdge: GraphEdge | null;
  readonly parentNode: GraphNode | null;
  readonly isReference: boolean;
  readonly isDbReference: boolean;
  readonly dbReference: unknown;
  readonly relationPathKey: string;
  readonly dataPath: unknown[];
  readonly dataPathKey: string;
  readonly idPathKey: string | null;
  readonly referencedNode: GraphNode | null;
  readonly descendantRelationNodes: GraphNode[];
  removeEdge(edge: GraphEdge): void;
}

interface GraphEdge {
  type: string;
  ownerNode: GraphNode;
  relatedNode: GraphNode;
  relation: GraphRelation;
  refType: string | null;
  // Set for property reference edges, null for the others.
  refMatch: string | null;
  refOwnerDataPath: PropertyKey[] | null;
  refRelatedDataPath: PropertyKey[] | null;
  getOtherNode(node: GraphNode): GraphNode;
  isOwnerNode(node: GraphNode): boolean;
  isRelatedNode(node: GraphNode): boolean;
}

interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  readonly rootObjects: GraphModel[];
  nodeForNode(node: GraphNode): GraphNode | null;
}

// For the nodes of the graph: 'insert', 'relate', 'patch' or 'ignore'. For the
// nodes of the current graph: 'delete', 'unrelate' or 'keep'.
type GraphNodeAction = 'insert' | 'relate' | 'patch' | 'ignore' | 'delete' | 'unrelate' | 'keep';

// What a model of the graph marked with `'#delete': true` or
// `'#unrelate': true` asks for its row at its place, see `takeOutMarkedNodes()`
// in `GraphUpsert`.
type RowMarker = 'delete' | 'unrelate';

const DELETE_MARKER = '#delete';
const UNRELATE_MARKER = '#unrelate';

// Whether a model of the graph is marked. The marked models stay in the
// objects of the graph until the end of `upsertGraph()`, as a nested
// `upsertGraph()` below a related model reads their markers.
function isMarkedModel(obj: unknown): boolean {
  const model = obj as Record<string, unknown> | null | undefined;
  return !!model && (model[DELETE_MARKER] === true || model[UNRELATE_MARKER] === true);
}

// A marked model, taken out of the graph, and its marker.
interface MarkedRow {
  node: GraphNode;
  marker: RowMarker;
}

interface GraphDataOptions {
  graph: Graph;
  currentGraph: Graph;
  graphOptions: GraphOptions;
  nodeDbExistence: GraphNodeDbExistence;
  markedRows?: Map<string, MarkedRow> | null;
}

class GraphData {
  declare graph: Graph;
  declare currentGraph: Graph;
  declare graphOptions: GraphOptions;
  declare nodeDbExistence: GraphNodeDbExistence;
  // The marked models by the id paths of their rows, or `null` when the graph
  // has none.
  declare markedRows: Map<string, MarkedRow> | null;
  // The nodes of `graph` before `upsertGraph()` removes the branches that need
  // no operations, or that a recursive `upsertGraph()` writes. References into
  // those branches are resolved with these.
  declare nodesBeforePruning: GraphNode[];
  // See `keptNodesForRow()` and `placedNodesForRow()`.
  declare _keptNodesByRowKey: Map<string, GraphNode[]> | null;
  declare _placedNodesByRowKey: Map<string, GraphNode[]> | null;
  // See `similarNodes()`.
  declare _nodesBySimilarKey: Map<string, GraphNode[]> | null;
  // Whether a row has several nodes in `_keptNodesByRowKey`.
  declare _hasRepeatedKeptRow: boolean;

  constructor({
    graph,
    currentGraph,
    graphOptions,
    nodeDbExistence,
    markedRows = null,
  }: GraphDataOptions) {
    this.graph = graph;
    // Pruning replaces `graph.nodes` with a new array, so this one stays whole.
    this.nodesBeforePruning = graph.nodes;
    this.currentGraph = currentGraph;
    this.graphOptions = graphOptions;
    this.nodeDbExistence = nodeDbExistence;
    this.markedRows = markedRows;
    this._keptNodesByRowKey = null;
    this._placedNodesByRowKey = null;
    this._nodesBySimilarKey = null;
    this._hasRepeatedKeptRow = false;
  }

  // Decides what to do with each node once, before the first write, since the
  // writes change the models that the rules of `GraphOptions` read: an insert
  // gives a model an id, which made it look like a model to relate (#214).
  // Only call this after pruning.
  planActions(): void {
    const { graph, currentGraph, graphOptions } = this;

    for (const node of graph.nodes) {
      const currentNode = currentGraph.nodeForNode(node);

      if (currentNode !== null && !node.isReference && !node.isDbReference) {
        // A node with a current node isn't inserted or related, but patched:
        // `shouldPatchOrUpdateIgnoreDisable()` is having one.
        node.action = 'patch';
      } else {
        node.action = graphOptions.shouldInsert(node, this)
          ? 'insert'
          : graphOptions.shouldRelate(node, this)
            ? 'relate'
            : currentNode !== null
              ? 'patch'
              : 'ignore';
      }
    }

    const { markedRows } = this;

    for (const currentNode of currentGraph.nodes) {
      // A marked row is deleted or unrelated as its marker says, whatever the
      // options say for the rest of the graph.
      const markedRow =
        markedRows === null || currentNode.idPathKey === null
          ? null
          : (markedRows.get(currentNode.idPathKey) ?? null);
      const marker = markedRow === null ? null : markedRow.marker;

      if (markedRow !== null) {
        graphOptions.checkMarkedRow(markedRow, currentNode, this);
      }

      currentNode.action = graphOptions.shouldDelete(currentNode, this, marker)
        ? 'delete'
        : graphOptions.shouldUnrelate(currentNode, this, marker)
          ? 'unrelate'
          : 'keep';
    }
  }

  // The node that keeps the row of `currentNode` in another place of the
  // graph, the last of `keptNodesForRow()`, or `null`.
  keptNodeForRow(currentNode: GraphNode): GraphNode | null {
    return this.keptNodesForRow(currentNode).at(-1) ?? null;
  }

  // The nodes that keep the row of `currentNode` in other places of the graph,
  // by relating or patching it there, or by upserting it below a related node.
  // Such a row must not be deleted where the graph leaves it out (#214). Only
  // call this after pruning.
  keptNodesForRow(currentNode: GraphNode): GraphNode[] {
    // It's called while the nodes of the current graph are planned, after
    // those of the graph: the nodes of the graph have their actions, and the
    // pruned ones don't.
    return (
      this._keptRows().get(getRowKey(currentNode)) ??
      this.graphOptions.outerGraphData?.placedNodesForRow(currentNode) ??
      NO_NODES
    );
  }

  // The nodes of the graph that keep their rows, by their row keys.
  _keptRows(): Map<string, GraphNode[]> {
    if (this._keptNodesByRowKey === null) {
      const [groups, isRepeated] = groupByRowKey(
        this.nodesBeforePruning,
        (node) => node.hasId && isKeptNode(node),
      );

      this._keptNodesByRowKey = groups;
      this._hasRepeatedKeptRow = isRepeated;
    }

    return this._keptNodesByRowKey;
  }

  // For the recursive `upsertGraph()` calls below related nodes, which run
  // after this graph's writes: the nodes that this graph, or a graph that it is
  // a recursive call of, places the row of `currentNode` with, by inserting,
  // relating or patching it, or by upserting it below a related node. Such a
  // row is kept like those of `keptNodesForRow()`: the recursive call only sees
  // its own graph, and deleted a row that this graph had just inserted or moved
  // there, e.g. a new pet that a moved pet's `siblings` leave out (dito
  // 90869e85).
  placedNodesForRow(currentNode: GraphNode): GraphNode[] | undefined {
    // Inserted nodes have their ids by now.
    this._placedNodesByRowKey ??= groupByRowKey(this.nodesBeforePruning, isPlacedNode)[0];

    return (
      this._placedNodesByRowKey.get(getRowKey(currentNode)) ??
      this.graphOptions.outerGraphData?.placedNodesForRow(currentNode)
    );
  }

  // For the recursive calls too: the nodes of this graph and of the graphs around
  // it whose ids can be those of `rows` in another spelling. A node that only
  // relates its row has the id as the graph wrote it, so `placedNodesForRow()`
  // didn't find it, and the recursive call deleted the row.
  similarNodes(rows: GraphModel[]): GraphNode[] {
    this._nodesBySimilarKey ??= groupBy(
      this.nodesBeforePruning.filter(canHaveOtherSpellings),
      (node) => similarRowKey(node.obj),
    );

    const nodesByKey = this._nodesBySimilarKey;
    const keys = nodesByKey.size === 0 ? NO_KEYS : new Set(rows.map(similarRowKey));
    const nodes = this.graphOptions.outerGraphData?.similarNodes(rows) ?? [];

    for (const key of keys) {
      nodes.push(...(nodesByKey.get(key) ?? NO_NODES));
    }

    return nodes;
  }

  // Lets `placedNodesForRow()` find `nodes`, those of `similarNodes()`, by the
  // ids that `takeStoredIds()` gave them.
  indexPlacedNodes(nodes: GraphNode[]): void {
    const placedNodes = this._placedNodesByRowKey;

    // Otherwise, they're grouped by their new ids later.
    if (placedNodes !== null) {
      for (const node of nodes.filter(isPlacedNode)) {
        const key = getRowKey(node);
        const group = placedNodes.get(key);

        if (group === undefined) {
          placedNodes.set(key, [node]);
        } else if (!group.includes(node)) {
          group.push(node);
        }
      }
    }

    this.graphOptions.outerGraphData?.indexPlacedNodes(nodes);
  }

  // The nodes that patch the row of `node`, `node` included if it patches it:
  // a row can be in several places of the graph. Only call this for a node
  // that patches its row, after `planActions()`.
  patchPlacesOfRow(node: GraphNode): GraphNode[] {
    return this.hasRowPatchedInPlaces()
      ? (this._keptRows()
          .get(getRowKey(node))
          ?.filter(
            (place) => place.action === 'patch' && !place.isReference && !place.isDbReference,
          ) ?? [node])
      : [node];
  }

  // The nodes that keep the row of `node`, by relating or patching it, `node`
  // included. Only call this after `planActions()`.
  keptPlacesOfRow(node: GraphNode): GraphNode[] {
    return this._keptRows().get(getRowKey(node)) ?? [node];
  }

  // Whether the graph may patch a row in more than one place: whether it keeps
  // a row in more than one place. The map of the kept rows is built for most
  // upserts anyway, so this test is free.
  hasRowPatchedInPlaces(): boolean {
    this._keptRows();
    return this._hasRepeatedKeptRow;
  }
}

// Whether the graph keeps the row of `node`, by relating or patching it, or by
// upserting it below a related node: nested upserts write the pruned branches
// below related nodes, and the pruned nodes have no action.
function isKeptNode(node: GraphNode): boolean {
  const action = node.action;

  return action !== null
    ? action === 'relate' || action === 'patch'
    : isUpsertedBelowRelatedNode(node);
}

function isUpsertedBelowRelatedNode(node: GraphNode): boolean {
  const parentNode = node.parentNode;

  if (!parentNode) {
    return false;
  }

  return parentNode.action !== null
    ? parentNode.action === 'relate'
    : isUpsertedBelowRelatedNode(parentNode);
}

// Whether the node writes its row, or keeps it.
function isPlacedNode(node: GraphNode): boolean {
  return (node.action === 'insert' || isKeptNode(node)) && node.obj.$hasId();
}

const NO_NODES: GraphNode[] = [];
const NO_KEYS: Iterable<string> = [];

// The nodes that pass `filter`, by their row keys, and whether a row has
// several of them.
function groupByRowKey(
  nodes: GraphNode[],
  filter: (node: GraphNode) => boolean,
): [Map<string, GraphNode[]>, boolean] {
  const groups = new Map<string, GraphNode[]>();
  let isRepeated = false;

  for (const node of nodes) {
    if (filter(node)) {
      const key = getRowKey(node);
      const group = groups.get(key);

      if (group) {
        group.push(node);
        isRepeated = true;
      } else {
        groups.set(key, [node]);
      }
    }
  }

  return [groups, isRepeated];
}

function getRowKey(node: GraphNode): string {
  return `${node.modelClass.getTableName()}:${node.obj.$idKey()}`;
}

export { GraphData, getRowKey, isMarkedModel, DELETE_MARKER, UNRELATE_MARKER };
export type {
  Graph,
  GraphEdge,
  GraphModel,
  GraphNode,
  GraphNodeAction,
  GraphRelation,
  MarkedRow,
  RowMarker,
};
