import { GraphOperation } from '../GraphOperation';
import { GraphDeleteAction } from './GraphDeleteAction';
import type { GraphData, GraphNode } from '../GraphData';

class GraphDelete extends GraphOperation {
  // The owner of a BelongsToOneRelation row references it until `GraphPatch`
  // points the owner to a new row or to null. These rows are deleted
  // afterwards by `GraphDereferencedBelongsToOneDelete`, all others before.
  get deletesDereferencedRows(): boolean {
    return false;
  }

  createActions(): GraphDeleteAction[] {
    return [
      new GraphDeleteAction(this.graphData, {
        nodes: this.currentGraph.nodes.filter(
          (currentNode) =>
            this.graphOptions.shouldDeleteOrUnrelate(currentNode, this.graphData) &&
            isDereferencedBelongsToOneNode(currentNode, this.graphData) ===
              this.deletesDereferencedRows,
        ),
        areReferenced: !this.deletesDereferencedRows,
      }),
    ];
  }
}

// Deletes the BelongsToOneRelation rows that the graph replaces or removes
// below owners in the graph, after `GraphPatch` has pointed the owners to the
// new rows or to null. Deleting them first deleted the owners too with
// `ON DELETE CASCADE`, and failed with other foreign keys (#212).
class GraphDereferencedBelongsToOneDelete extends GraphDelete {
  get deletesDereferencedRows(): boolean {
    return true;
  }
}

// The graph replaces or removes the BelongsToOneRelation rows that it deletes
// below owners in the graph, and `GraphPatch` points the owners to the new rows
// or to null first, like `unrelate()`.
function isDereferencedBelongsToOneNode(currentNode: GraphNode, graphData: GraphData): boolean {
  const relation = currentNode.parentEdge?.relation;
  const parentNode = currentNode.parentNode;

  return (
    !!relation?.isObjectionBelongsToOneRelation &&
    !!parentNode &&
    !!graphData.graph.nodeForNode(parentNode)
  );
}

export { GraphDelete, GraphDereferencedBelongsToOneDelete };
