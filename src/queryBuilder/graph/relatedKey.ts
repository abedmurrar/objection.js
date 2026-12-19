import { ModelGraphEdge } from '../../model/graph/ModelGraphEdge';
import type { GraphNode } from './GraphData';

// The value that a BelongsToOneRelation of `node` relates for its foreign key
// `prop`, to an existing row, or `undefined`. `GraphPatch` writes it to
// `node.obj` only when it patches the row, so the related rows that read the
// key before, through a relation that `prop` is the key of, read it here:
// `{ id: 10, owner: { id: 2 }, siblings: [...] }` gives the siblings owner 2,
// those it relates (dito 90869e85) and those it keeps.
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

export { relatedKeyOf };
