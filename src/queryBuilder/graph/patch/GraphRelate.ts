import { GraphOperation } from '../GraphOperation';
import { ModelGraphEdge } from '../../../model/graph/ModelGraphEdge';
import { GraphPatchAction } from './GraphPatchAction';
import { isPatchedFirst } from './GraphKeyPatch';
import type { GraphData, GraphNode, GraphRelation } from '../GraphData';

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

      // The graph may leave out the owner's key if it isn't the id. A key that
      // the owner's BelongsToOneRelation relates is written later, but known.
      relatedProp.forEach((i: number) => {
        relatedProp.setProp(
          node.obj,
          i,
          ownerProp.getProp(parentNode.obj, i) ??
            relatedKeyOf(parentNode, ownerProp.props[i]) ??
            ownerProp.getProp(currentParentNode.obj, i),
        );
      });
    }

    return [new GraphPatchAction(this.graphData, { nodes })];
  }
}

// The value that a BelongsToOneRelation of `node` relates for its foreign key
// `prop`, to an existing row, or `undefined`: `{ id: 10, owner: { id: 2 },
// siblings: [...] }` moves the siblings to owner 2, before `GraphPatch` writes
// pet 10's `ownerId` (dito 90869e85).
function relatedKeyOf(node: GraphNode, prop: string): unknown {
  for (const edge of node.edges) {
    const { relation, relatedNode } = edge;

    if (
      edge.type !== ModelGraphEdge.Type.Relation ||
      !relation.isObjectionBelongsToOneRelation ||
      !edge.isOwnerNode(node) ||
      (relatedNode.action !== 'relate' && relatedNode.action !== 'patch') ||
      relatedNode.isReference
    ) {
      continue;
    }

    const index = relation.ownerProp.props.indexOf(prop);
    const value = index === -1 ? undefined : relation.relatedProp.getProp(relatedNode.obj, index);

    if (value !== undefined) {
      return value;
    }
  }

  return undefined;
}

// Whether `node` has `#ref{}` values, which are resolved by the inserts, so a
// relate before them would write the `#ref{}` strings (dito #356).
function hasPropertyReferences(node: GraphNode): boolean {
  return node.refEdges.some(
    (edge) => edge.refType === ModelGraphEdge.ReferenceType.Property && edge.isOwnerNode(node),
  );
}

// `#ref` nodes wait for the inserts, as their ids may come from them, and so do
// rows with `#ref{}` values, which the inserts resolve. A relate into the slot
// of a HasOneRelation waits for the row in it to leave, as the foreign key may
// be unique: for `GraphDelete` to remove it, or for `GraphPatch` to move it to
// another owner. A relate to an owner whose key `GraphKeyPatch` changes waits
// for that patch.
function isRelatedFirst(node: GraphNode, graphData: GraphData): boolean {
  if (node.action !== 'relate' || node.isReference || hasPropertyReferences(node)) {
    return false;
  }

  // A row that another place inserts is related once it's inserted.
  if (!graphData.nodeDbExistence.doesNodeExistInDb(node)) {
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
      slotRowsOf(currentParentNode, relation).some((slotRow) => leavesSlot(slotRow, graphData))
    )
  );
}

// Whether the current row in a slot leaves it: deleted, unrelated, or related
// to another owner (dito 90869e85).
function leavesSlot(slotRow: GraphNode, graphData: GraphData): boolean {
  return slotRow.action !== 'keep' || graphData.keptNodeForRow(slotRow)?.action === 'relate';
}

// The current rows in the slot of `relation`, a HasOneRelation, of
// `currentParentNode`.
function slotRowsOf(currentParentNode: GraphNode, relation: GraphRelation): GraphNode[] {
  const rows: GraphNode[] = [];

  for (const edge of currentParentNode.edges) {
    if (edge.relation === relation && edge.isOwnerNode(currentParentNode)) {
      rows.push(edge.relatedNode);
    }
  }

  return rows;
}

export { GraphRelate, isRelatedFirst, slotRowsOf };
