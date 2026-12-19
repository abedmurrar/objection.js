import { GraphOperation } from '../GraphOperation';
import { GraphPatchAction } from './GraphPatchAction';
import { ModelGraphEdge } from '../../../model/graph/ModelGraphEdge';
import { jsonEquals } from '../../../utils/objectUtils';
import type { GraphData, GraphNode } from '../GraphData';

// Patches the rows whose keys the graph changes before the other writes that
// read those keys: the rows that a HasManyRelation or HasOneRelation inserts or
// relates by the key, the join rows of a ManyToManyRelation, the owners of a
// BelongsToOneRelation, and the `#ref{}` values that copy the key. They ran
// after those writes, which wrote the new key while the row still had the old
// one, so a foreign key failed (dito #428, #491).
//
// It runs after `GraphDelete`, which finds the rows that a relation leaves out
// by the current key of their owner. A patch that reads a row the graph
// inserts, or changes a key that reads another row, still waits in
// `GraphPatch`. The whole patch of the row moves, so its update hooks run once.
//
// ditojs/objection fixes the same in 5f9bdc4e and dedb4582 by Jürg Lehni, in
// graph code that differs from this fork's.
class GraphKeyPatch extends GraphOperation {
  createActions(): GraphPatchAction[] {
    const nodes = this.graph.nodes.filter((node) => isPatchedFirst(node, this.graphData));
    return nodes.length > 0 ? [new GraphPatchAction(this.graphData, { nodes })] : [];
  }
}

// Runs for every node of the graph, in `GraphRelate`, `GraphPatch` and here,
// so the cheap tests come first, and the props are tested as the edges are
// read, without collecting them.
function isPatchedFirst(node: GraphNode, graphData: GraphData): boolean {
  if (node.action !== 'patch' || node.isReference || node.edges.length === 0) {
    return false;
  }

  const currentNode = graphData.currentGraph.nodeForNode(node);

  if (!currentNode) {
    return false;
  }

  const idProps = node.modelClass.getIdPropertyArray();
  // Whether it changes a prop that other writes read. A change of a prop that
  // reads another row makes it wait, so that returns false at once.
  let changesReadByOthers = false;

  for (const edge of node.edges) {
    const isOwner = edge.isOwnerNode(node);

    if (edge.type === ModelGraphEdge.Type.Reference) {
      if (isOwner) {
        // Its own `#ref` values may come from inserts.
        return false;
      }

      if (
        !changesReadByOthers &&
        edge.refType === ModelGraphEdge.ReferenceType.Property &&
        edge.refRelatedDataPath
      ) {
        changesReadByOthers = changesProp(
          node,
          currentNode,
          idProps,
          String(edge.refRelatedDataPath[0]),
        );
      }

      continue;
    }

    const { relation } = edge;

    if (isOwner) {
      if (relation.isObjectionBelongsToOneRelation) {
        if (edge.relatedNode.action === 'insert' || edge.relatedNode.isReference) {
          return false;
        }

        if (changesProps(node, currentNode, idProps, relation.ownerProp.props)) {
          return false;
        }
      } else if (!changesReadByOthers) {
        changesReadByOthers = changesProps(node, currentNode, idProps, relation.ownerProp.props);
      }
    } else if (relation.isObjectionHasManyRelation) {
      if (changesProps(node, currentNode, idProps, relation.relatedProp.props)) {
        return false;
      }
    } else if (!changesReadByOthers) {
      changesReadByOthers = changesProps(node, currentNode, idProps, relation.relatedProp.props);
    }
  }

  if (!changesReadByOthers) {
    return false;
  }

  const { graphOptions } = graphData;
  return graphOptions.shouldPatch(node) || graphOptions.shouldUpdate(node);
}

function changesProps(
  node: GraphNode,
  currentNode: GraphNode,
  idProps: string[],
  props: string[],
): boolean {
  for (let i = 0, l = props.length; i < l; ++i) {
    if (changesProp(node, currentNode, idProps, props[i])) {
      return true;
    }
  }

  return false;
}

function changesProp(
  node: GraphNode,
  currentNode: GraphNode,
  idProps: string[],
  prop: string,
): boolean {
  return (
    !idProps.includes(prop) &&
    node.obj[prop] !== undefined &&
    !jsonEquals(node.obj[prop], currentNode.obj[prop])
  );
}

export { GraphKeyPatch, isPatchedFirst };
