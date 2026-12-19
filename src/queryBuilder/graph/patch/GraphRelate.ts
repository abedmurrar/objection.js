import { GraphOperation } from '../GraphOperation';
import { ModelGraphEdge } from '../../../model/graph/ModelGraphEdge';
import { GraphPatchAction } from './GraphPatchAction';
import { isPatchedFirst } from './GraphKeyPatch';
import type { GraphData, GraphNode } from '../GraphData';

// Relates the rows that move to existing owners of HasManyRelations and
// HasOneRelations before `GraphDelete` runs, as they may still sit below rows
// that it deletes, e.g. with `ON DELETE CASCADE` (#214).
class GraphRelate extends GraphOperation {
  createActions(): GraphPatchAction[] {
    const nodes = this.graph.nodes.filter((node) => isRelatedFirst(node, this.graphData));

    for (const node of nodes) {
      const relation = node.parentEdge!.relation;
      const { ownerProp, relatedProp } = relation;
      const parentNode = node.parentNode!;
      const currentParentNode = this.currentGraph.nodeForNode(parentNode)!;

      // The graph may leave out the owner's key if it isn't the id.
      relatedProp.forEach((i: number) => {
        relatedProp.setProp(
          node.obj,
          i,
          ownerProp.getProp(parentNode.obj, i) ?? ownerProp.getProp(currentParentNode.obj, i),
        );
      });
    }

    return [new GraphPatchAction(this.graphData, { nodes })];
  }
}

// Whether `node` has `#ref{}` values, which are resolved by the inserts, so a
// relate before them would write the `#ref{}` strings (dito #356).
function hasPropertyReferences(node: GraphNode): boolean {
  return node.refEdges.some(
    (edge) => edge.refType === ModelGraphEdge.ReferenceType.Property && edge.isOwnerNode(node),
  );
}

// `#ref` nodes wait for the inserts, as their ids may come from them, and so do
// rows with `#ref{}` values, which the inserts resolve. A relate
// into the slot of a HasOneRelation waits for `GraphDelete` to remove the row
// in it, as the foreign key may be unique. A relate to an owner whose key
// `GraphKeyPatch` changes waits for that patch.
function isRelatedFirst(node: GraphNode, graphData: GraphData): boolean {
  if (node.action !== 'relate' || node.isReference || hasPropertyReferences(node)) {
    return false;
  }

  const relation = node.parentEdge?.relation;
  const parentNode = node.parentNode;

  if (
    !relation?.isObjectionHasManyRelation ||
    !parentNode ||
    isPatchedFirst(parentNode, graphData)
  ) {
    return false;
  }

  const currentParentNode = graphData.currentGraph.nodeForNode(parentNode);

  return (
    !!currentParentNode &&
    !(
      relation.isOneToOne() &&
      currentParentNode.edges.some(
        (edge) =>
          edge.relation === relation &&
          edge.isOwnerNode(currentParentNode) &&
          edge.relatedNode.action !== 'keep',
      )
    )
  );
}

export { GraphRelate, isRelatedFirst };
