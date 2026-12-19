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

function isPatchedFirst(node: GraphNode, graphData: GraphData): boolean {
  const { graphOptions } = graphData;

  if (
    node.action !== 'patch' ||
    node.isReference ||
    !(graphOptions.shouldPatch(node) || graphOptions.shouldUpdate(node))
  ) {
    return false;
  }

  const currentNode = graphData.currentGraph.nodeForNode(node);

  if (!currentNode) {
    return false;
  }

  const idProps = node.modelClass.getIdPropertyArray();
  const changes = (prop: string): boolean =>
    !idProps.includes(prop) &&
    node.obj[prop] !== undefined &&
    !jsonEquals(node.obj[prop], currentNode.obj[prop]);

  // The props of this row that other writes read, and the props of this row
  // that read other rows.
  const readByOthers: string[] = [];
  const readFromOthers: string[] = [];

  for (const edge of node.edges) {
    const isOwner = edge.isOwnerNode(node);

    if (edge.type === ModelGraphEdge.Type.Reference) {
      if (isOwner) {
        // Its own `#ref` values may come from inserts.
        return false;
      }

      if (edge.refType === ModelGraphEdge.ReferenceType.Property && edge.refRelatedDataPath) {
        readByOthers.push(String(edge.refRelatedDataPath[0]));
      }

      continue;
    }

    const { relation } = edge;

    if (isOwner) {
      if (relation.isObjectionBelongsToOneRelation) {
        if (edge.relatedNode.action === 'insert' || edge.relatedNode.isReference) {
          return false;
        }

        readFromOthers.push(...relation.ownerProp.props);
      } else {
        readByOthers.push(...relation.ownerProp.props);
      }
    } else if (relation.isObjectionHasManyRelation) {
      readFromOthers.push(...relation.relatedProp.props);
    } else {
      readByOthers.push(...relation.relatedProp.props);
    }
  }

  return readByOthers.some(changes) && !readFromOthers.some(changes);
}

export { GraphKeyPatch, isPatchedFirst };
