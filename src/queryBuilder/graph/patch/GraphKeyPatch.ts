import { GraphOperation } from '../GraphOperation';
import { GraphPatchAction } from './GraphPatchAction';
import { ModelGraphEdge } from '../../../model/graph/ModelGraphEdge';
import { get, jsonEquals, set } from '../../../utils/objectUtils';
import type { GraphData, GraphEdge, GraphNode } from '../GraphData';

// Patches the rows whose keys the graph changes before the other writes that
// read those keys: the rows that a HasManyRelation or HasOneRelation inserts or
// relates by the key, the join rows of a ManyToManyRelation, the owners of a
// BelongsToOneRelation, also when the row is related to them (see
// `isKeyOfOwner()`), and the `#ref{}` values that copy the key. They ran
// after those writes, which wrote the new key while the row still had the old
// one, so a foreign key failed (dito #428, #491).
//
// It runs after `GraphDelete`, which finds the rows that a relation leaves out
// by the current key of their owner. A patch that reads a row the graph
// inserts, or changes a key that reads another row, still waits in
// `GraphPatch`. The whole patch of the row moves, so its update hooks run once.
// Its `#ref{}` values are resolved here when they're known before any write,
// see `isKnownPropertyReference()`.
//
// ditojs/objection fixes the same in 5f9bdc4e and dedb4582 by Jürg Lehni, in
// graph code that differs from this fork's.
class GraphKeyPatch extends GraphOperation {
  createActions(): GraphPatchAction[] {
    const nodes = this.graph.nodes.filter((node) => isPatchedFirst(node, this.graphData));

    for (const node of nodes) {
      resolveKnownPropertyReferences(node);
    }

    return nodes.length > 0 ? [new GraphPatchAction(this.graphData, { nodes })] : [];
  }
}

// Runs for every node of the graph, in `GraphRelate`, `GraphPatch` and here,
// so the cheap tests come first, and the props are tested as the edges are
// read, without collecting them.
function isPatchedFirst(node: GraphNode, graphData: GraphData): boolean {
  if (node.action === 'relate') {
    return isKeyOfOwner(node, graphData);
  }

  if (
    node.action !== 'patch' ||
    node.isReference ||
    (node.edges.length === 0 && !graphData.hasRowPatchedInPlaces())
  ) {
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
        // Its own `#ref{}` values may come from inserts.
        if (!isKnownPropertyReference(edge, graphData)) {
          return false;
        }

        continue;
      }

      if (edge.refType === ModelGraphEdge.ReferenceType.Object) {
        // A `#ref` model is another place of the row, and the writes of its
        // relations read the row's keys too (dito #491).
        const read = readsOfPlace(edge.ownerNode, node, currentNode, idProps, changesReadByOthers);

        if (read === WAITS) {
          return false;
        }

        changesReadByOthers ||= read === READS;
      } else if (!changesReadByOthers && edge.refRelatedDataPath) {
        changesReadByOthers = changesProp(
          node,
          currentNode,
          idProps,
          String(edge.refRelatedDataPath[0]),
        );
      }

      continue;
    }

    const read = readsOfRelationEdge(edge, node, node, currentNode, idProps, changesReadByOthers);

    if (read === WAITS) {
      return false;
    }

    changesReadByOthers ||= read === READS;
  }

  if (!changesReadByOthers) {
    // The other places of the row read its keys too, like the badges of
    // `{ id: 3, badges: [{ name: 'nb' }] }` next to `{ id: 3, code: 'x' }`.
    const places = graphData.hasRowPatchedInPlaces() ? graphData.patchPlacesOfRow(node) : [];

    for (const place of places) {
      const read = place === node ? NONE : readsOfPlace(place, node, currentNode, idProps, false);

      if (read === WAITS) {
        return false;
      } else if (read === READS) {
        changesReadByOthers = true;
        break;
      }
    }

    if (!changesReadByOthers) {
      return false;
    }
  }

  const { graphOptions } = graphData;
  return graphOptions.shouldPatch(node) || graphOptions.shouldUpdate(node);
}

// Whether `node`, related to the owner of a BelongsToOneRelation, gives the key
// that the owner's write reads, like the person of
// `{ name: 'nb', person: { id: 3, code: 'x' } }` when badges relate to persons
// by `code`: the insert of the badge writes `'x'`, which the person must have
// by then. The patch of a related row runs in `GraphPatch`, after the insert,
// or at the same time as the patch of an owner. A related row has no current
// row to compare with, but the graph gives the key, so writing it first writes
// the same. It doesn't go first if its own patch reads a row that's written
// later: an inserted or `#ref` owner of its own, or a `#ref{}` value.
function isKeyOfOwner(node: GraphNode, graphData: GraphData): boolean {
  const relation = node.parentEdge?.relation;
  const ownerNode = node.parentNode;

  if (
    !relation?.isObjectionBelongsToOneRelation ||
    !ownerNode ||
    node.isReference ||
    node.isDbReference ||
    !(
      ownerNode.action === 'insert' ||
      (ownerNode.action === 'patch' && !isPatchedFirst(ownerNode, graphData))
    ) ||
    !graphData.nodeDbExistence.doesNodeExistInDb(node)
  ) {
    return false;
  }

  const idProps = node.modelClass.getIdPropertyArray();

  if (
    !relation.relatedProp.props.some(
      (prop) => !idProps.includes(prop) && node.obj[prop] !== undefined,
    )
  ) {
    return false;
  }

  for (const edge of node.edges) {
    if (edge === node.parentEdge || !edge.isOwnerNode(node)) {
      continue;
    }

    if (
      edge.type === ModelGraphEdge.Type.Reference ||
      (edge.relation.isObjectionBelongsToOneRelation &&
        (edge.relatedNode.action === 'insert' || edge.relatedNode.isReference))
    ) {
      return false;
    }
  }

  const { graphOptions } = graphData;
  return graphOptions.shouldPatch(node) || graphOptions.shouldUpdate(node);
}

const NONE = 0;
const READS = 1;
const WAITS = 2;

// What the writes of `place`, another place of the row of `node` like one of
// its `#ref` models, mean for the patch of `node`: the relations of `place`
// and the `#ref{}` values that copy its props read the row's keys, see
// `readsOfRelationEdge()`.
function readsOfPlace(
  place: GraphNode,
  node: GraphNode,
  currentNode: GraphNode,
  idProps: string[],
  knownReads: boolean,
): number {
  let reads = knownReads;

  for (const edge of place.edges) {
    if (edge.type === ModelGraphEdge.Type.Reference) {
      if (
        !reads &&
        edge.refType === ModelGraphEdge.ReferenceType.Property &&
        !edge.isOwnerNode(place) &&
        edge.refRelatedDataPath
      ) {
        reads = changesProp(node, currentNode, idProps, String(edge.refRelatedDataPath[0]));
      }
    } else {
      const read = readsOfRelationEdge(edge, place, node, currentNode, idProps, reads);

      if (read === WAITS) {
        return WAITS;
      }

      reads ||= read === READS;
    }
  }

  return reads && !knownReads ? READS : NONE;
}

// What a relation edge of `placeNode`, `node` or another place of its row,
// means for the patch of `node`: `WAITS` if the patch changes a key that reads
// another row, which may be written first, `READS` if other writes read a key
// that it changes, `NONE` otherwise. `READS` is only tested for while
// `knownReads` is false, as it runs for every node.
function readsOfRelationEdge(
  edge: GraphEdge,
  placeNode: GraphNode,
  node: GraphNode,
  currentNode: GraphNode,
  idProps: string[],
  knownReads: boolean,
): number {
  const { relation } = edge;

  if (edge.isOwnerNode(placeNode)) {
    if (relation.isObjectionBelongsToOneRelation) {
      if (edge.relatedNode.action === 'insert' || edge.relatedNode.isReference) {
        return WAITS;
      }

      return changesProps(node, currentNode, idProps, relation.ownerProp.props) ? WAITS : NONE;
    }

    return !knownReads && changesProps(node, currentNode, idProps, relation.ownerProp.props)
      ? READS
      : NONE;
  }

  if (relation.isObjectionHasManyRelation) {
    return changesProps(node, currentNode, idProps, relation.relatedProp.props) ? WAITS : NONE;
  }

  return !knownReads && changesProps(node, currentNode, idProps, relation.relatedProp.props)
    ? READS
    : NONE;
}

// Whether the `#ref{}` of `edge`, owned by the node that it's written into,
// reads a value that the graph gives before any write: a prop of an existing
// model that isn't a `#ref` model, given in the graph and not filled in from
// another model, by a relation or by a `#ref{}` of its own (dito #491).
function isKnownPropertyReference(edge: GraphEdge, graphData: GraphData): boolean {
  const refNode = edge.relatedNode;

  if (
    edge.refType !== ModelGraphEdge.ReferenceType.Property ||
    !edge.refRelatedDataPath ||
    refNode.isReference ||
    refNode.isDbReference ||
    !graphData.currentGraph.nodeForNode(refNode)
  ) {
    return false;
  }

  const prop = String(edge.refRelatedDataPath[0]);

  if (get(refNode.obj, edge.refRelatedDataPath) === undefined) {
    return false;
  }

  for (const refEdge of refNode.edges) {
    if (refEdge.type === ModelGraphEdge.Type.Reference) {
      if (refEdge.isOwnerNode(refNode) && String(refEdge.refOwnerDataPath?.[0]) === prop) {
        return false;
      }
    } else if (!refEdge.relation.joinTable) {
      const relationProp = refEdge.isOwnerNode(refNode)
        ? refEdge.relation.ownerProp
        : refEdge.relation.relatedProp;

      if (relationProp.props.includes(prop)) {
        return false;
      }
    }
  }

  return true;
}

// Writes the values of the `#ref{}`s of `node` that `isKnownPropertyReference()`
// accepts, like `GraphInsertAction` does for the others.
function resolveKnownPropertyReferences(node: GraphNode): void {
  for (const edge of node.refEdges) {
    if (edge.refType !== ModelGraphEdge.ReferenceType.Property || !edge.isOwnerNode(node)) {
      continue;
    }

    const value = get(edge.relatedNode.obj, edge.refRelatedDataPath!);
    const targetValue = get(node.obj, edge.refOwnerDataPath!);

    if (targetValue === edge.refMatch) {
      set(node.obj, edge.refOwnerDataPath!, value);
    } else if (typeof targetValue === 'string') {
      // The reference is a part of a string.
      set(
        node.obj,
        edge.refOwnerDataPath!,
        targetValue.replace(edge.refMatch!, () => String(value)),
      );
    }
  }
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
