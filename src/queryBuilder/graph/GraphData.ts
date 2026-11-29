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
  readonly referencedNode: GraphNode | null;
  readonly referencingNodes: GraphNode[];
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
  // See `keptNodeForRow()`.
  declare _keptNodesByRowKey: Map<string, GraphNode> | null;
  // What the graph does with each node of `graph` and `currentGraph`, see
  // `planActions()`.
  declare actions: Map<GraphNode, GraphNodeAction>;

  constructor({ graph, currentGraph, graphOptions, nodeDbExistence }: GraphDataOptions) {
    this.graph = graph;
    // Pruning replaces `graph.nodes` with a new array, so this one stays whole.
    this.nodesBeforePruning = graph.nodes;
    this.currentGraph = currentGraph;
    this.graphOptions = graphOptions;
    this.nodeDbExistence = nodeDbExistence;
    this._keptNodesByRowKey = null;
    this.actions = new Map();
  }

  // Decides what to do with each node once, before the first write, since the
  // writes change the models that the rules of `GraphOptions` read: an insert
  // gives a model an id, which made it look like a model to relate (#214).
  // Only call this after pruning.
  planActions(): void {
    const { graph, currentGraph, graphOptions } = this;
    const actions = new Map<GraphNode, GraphNodeAction>();

    for (const node of graph.nodes) {
      actions.set(
        node,
        graphOptions.shouldInsert(node, this)
          ? 'insert'
          : graphOptions.shouldRelate(node, this)
            ? 'relate'
            : graphOptions.shouldPatchOrUpdateIgnoreDisable(node, this)
              ? 'patch'
              : 'ignore',
      );
    }

    for (const currentNode of currentGraph.nodes) {
      actions.set(
        currentNode,
        graphOptions.shouldDelete(currentNode, this)
          ? 'delete'
          : graphOptions.shouldUnrelate(currentNode, this)
            ? 'unrelate'
            : 'keep',
      );
    }

    this.actions = actions;
  }

  // The node that keeps the row of `currentNode` in another place of the
  // graph, by relating or patching it there, or by upserting it below a related
  // node, or `null`. Such a row must not be deleted where the graph leaves it
  // out (#214). Only call this after pruning.
  keptNodeForRow(currentNode: GraphNode): GraphNode | null {
    if (this._keptNodesByRowKey === null) {
      const keptNodes = new Map<string, GraphNode>();
      const nodes = new Set(this.graph.nodes);

      // Nested upserts write the pruned branches below related nodes.
      const isUpsertedBelowRelatedNode = (node: GraphNode): boolean => {
        const parentNode = node.parentNode;

        if (!parentNode) {
          return false;
        }

        return nodes.has(parentNode)
          ? this.graphOptions.shouldRelate(parentNode, this)
          : isUpsertedBelowRelatedNode(parentNode);
      };

      for (const node of this.nodesBeforePruning) {
        if (
          node.obj.$hasId() &&
          (nodes.has(node)
            ? this.graphOptions.shouldPatchOrUpdateIgnoreDisable(node, this)
            : isUpsertedBelowRelatedNode(node))
        ) {
          keptNodes.set(getRowKey(node), node);
        }
      }

      this._keptNodesByRowKey = keptNodes;
    }

    return this._keptNodesByRowKey.get(getRowKey(currentNode)) || null;
  }
}

function getRowKey(node: GraphNode): string {
  return `${node.modelClass.getTableName()}:${node.obj.$idKey()}`;
}

export { GraphData };
export type { Graph, GraphEdge, GraphModel, GraphNode, GraphNodeAction, GraphRelation };
