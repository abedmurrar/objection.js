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

interface GraphDataOptions {
  graph: Graph;
  currentGraph: Graph;
  graphOptions: GraphOptions;
  nodeDbExistence: GraphNodeDbExistence;
}

class GraphData {
  declare graph: Graph;
  declare currentGraph: Graph;
  declare graphOptions: GraphOptions;
  declare nodeDbExistence: GraphNodeDbExistence;
  // The nodes of `graph` before `upsertGraph()` removes the branches that need
  // no operations, or that a recursive `upsertGraph()` writes. References into
  // those branches are resolved with these.
  declare nodesBeforePruning: GraphNode[];
  // See `keptNodeForRow()` and `placedNodeForRow()`.
  declare _keptNodesByRowKey: Map<string, GraphNode> | null;
  declare _placedNodesByRowKey: Map<string, GraphNode> | null;
  // See `patchPlacesOfRow()`.
  declare _patchPlacesByRowKey: Map<string, GraphNode[]> | null;
  declare _hasRowPatchedInPlaces: boolean;

  constructor({ graph, currentGraph, graphOptions, nodeDbExistence }: GraphDataOptions) {
    this.graph = graph;
    // Pruning replaces `graph.nodes` with a new array, so this one stays whole.
    this.nodesBeforePruning = graph.nodes;
    this.currentGraph = currentGraph;
    this.graphOptions = graphOptions;
    this.nodeDbExistence = nodeDbExistence;
    this._keptNodesByRowKey = null;
    this._placedNodesByRowKey = null;
    this._patchPlacesByRowKey = null;
    this._hasRowPatchedInPlaces = false;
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

    for (const currentNode of currentGraph.nodes) {
      currentNode.action = graphOptions.shouldDelete(currentNode, this)
        ? 'delete'
        : graphOptions.shouldUnrelate(currentNode, this)
          ? 'unrelate'
          : 'keep';
    }
  }

  // The node that keeps the row of `currentNode` in another place of the
  // graph, by relating or patching it there, or by upserting it below a related
  // node, or `null`. Such a row must not be deleted where the graph leaves it
  // out (#214). Only call this after pruning.
  keptNodeForRow(currentNode: GraphNode): GraphNode | null {
    if (this._keptNodesByRowKey === null) {
      const keptNodes = new Map<string, GraphNode>();

      // It's called while the nodes of the current graph are planned, after
      // those of the graph: the nodes of the graph have their actions, and the
      // pruned ones don't.
      for (const node of this.nodesBeforePruning) {
        if (node.hasId && isKeptNode(node)) {
          keptNodes.set(getRowKey(node), node);
        }
      }

      this._keptNodesByRowKey = keptNodes;
    }

    return (
      this._keptNodesByRowKey.get(getRowKey(currentNode)) ||
      this.graphOptions.outerGraphData?.placedNodeForRow(currentNode) ||
      null
    );
  }

  // For the recursive `upsertGraph()` calls below related nodes, which run
  // after this graph's writes: the node that this graph, or a graph that it is
  // a recursive call of, places the row of `currentNode` with, by inserting,
  // relating or patching it, or by upserting it below a related node. Such a
  // row is kept like those of `keptNodeForRow()`: the recursive call only sees
  // its own graph, and deleted a row that this graph had just inserted or moved
  // there, e.g. a new pet that a moved pet's `siblings` leave out (dito
  // 90869e85).
  placedNodeForRow(currentNode: GraphNode): GraphNode | null {
    if (this._placedNodesByRowKey === null) {
      const placedNodes = new Map<string, GraphNode>();

      for (const node of this.nodesBeforePruning) {
        // Inserted nodes have their ids by now.
        if ((node.action === 'insert' || isKeptNode(node)) && node.obj.$hasId()) {
          placedNodes.set(getRowKey(node), node);
        }
      }

      this._placedNodesByRowKey = placedNodes;
    }

    return (
      this._placedNodesByRowKey.get(getRowKey(currentNode)) ||
      this.graphOptions.outerGraphData?.placedNodeForRow(currentNode) ||
      null
    );
  }

  // The nodes that patch the row of `node`, `node` included if it patches it:
  // a row can be in several places of the graph. Only call this for a node
  // that patches its row, after `planActions()`.
  patchPlacesOfRow(node: GraphNode): GraphNode[] {
    return this.hasRowPatchedInPlaces()
      ? (this._patchPlacesByRowKey!.get(getRowKey(node)) ?? [])
      : [node];
  }

  // Whether the graph patches a row in more than one place.
  hasRowPatchedInPlaces(): boolean {
    if (this._patchPlacesByRowKey === null) {
      const places = new Map<string, GraphNode[]>();
      let isRepeated = false;

      for (const place of this.graph.nodes) {
        if (place.action === 'patch' && !place.isReference && !place.isDbReference) {
          const key = getRowKey(place);
          const rowPlaces = places.get(key);

          if (rowPlaces) {
            rowPlaces.push(place);
            isRepeated = true;
          } else {
            places.set(key, [place]);
          }
        }
      }

      this._patchPlacesByRowKey = places;
      this._hasRowPatchedInPlaces = isRepeated;
    }

    return this._hasRowPatchedInPlaces;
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

function getRowKey(node: GraphNode): string {
  return `${node.modelClass.getTableName()}:${node.obj.$idKey()}`;
}

export { GraphData, getRowKey };
export type { Graph, GraphEdge, GraphModel, GraphNode, GraphNodeAction, GraphRelation };
