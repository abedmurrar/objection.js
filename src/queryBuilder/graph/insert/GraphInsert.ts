import { JoinRowGraphInsertAction } from './JoinRowGraphInsertAction';
import { GraphInsertAction } from './GraphInsertAction';
import { GraphOperation } from '../GraphOperation';
import { ModelGraphEdge } from '../../../model/graph/ModelGraphEdge';
import { isRelatedFirst, slotRowsOf } from '../patch/GraphRelate';
import { isPatchedFirst } from '../patch/GraphKeyPatch';
import { jsonEquals } from '../../../utils/objectUtils';
import type { GraphAction } from '../GraphAction';
import type { GraphData, GraphEdge, GraphNode } from '../GraphData';

// The edges each node depends on.
type Dependencies = Map<GraphNode, GraphEdge[]>;

// The edges of other places of a node's row that fill a key of the row, see
// `_createPlaceEdges()`.
type PlaceEdges = Map<GraphNode, PlaceEdge[]>;
interface PlaceEdge {
  place: GraphNode;
  edge: GraphEdge;
  // The indexes of the columns of the key that the node gets from `edge`.
  indexes: number[];
}

class GraphInsert extends GraphOperation {
  declare dependencies: Dependencies;
  declare placeEdges: PlaceEdges;
  // The nodes that are inserted after `GraphPatch`, see `findLateInserts()`,
  // and whether this is the insert that writes them.
  declare lateNodes: Set<GraphNode>;
  declare late: boolean;

  constructor(
    graphData: GraphData,
    { lateNodes = new Set(), late = false }: { lateNodes?: Set<GraphNode>; late?: boolean } = {},
  ) {
    super(graphData);
    this.dependencies = this._createDependencyMap();
    this.placeEdges = this._createPlaceEdges();
    this.lateNodes = lateNodes;
    this.late = late;
  }

  createActions(): GraphAction[] {
    return [...this._createNormalActions(), ...this._createJoinRowActions()];
  }

  _createDependencyMap(): Dependencies {
    const dependencies: Dependencies = new Map();

    for (const edge of this.graph.edges) {
      if (edge.type == ModelGraphEdge.Type.Relation) {
        this._createRelationDependency(edge, dependencies);
      } else {
        this._createReferenceDependency(edge, dependencies);
      }
    }

    return dependencies;
  }

  // A row that the graph keeps in more than one place reads the keys that
  // the BelongsToOneRelations of its other places fill in, from the rows
  // they insert: in `[{ id: 10, owner: { id: 3 } }, { id: 10, siblings: [{
  // id: 11 }] }]` with person 3 new, pet 10 moves to person 3, and pet 11,
  // which stays among pet 10's siblings, needs that `ownerId` before it's
  // patched. Without it, pet 11 read pet 10's stored `ownerId` and stayed
  // with the replaced person, which the upsert then deleted. A place waits
  // for the inserted rows themselves, not for the other place, which may wait
  // for a key of its own.
  _createPlaceEdges(): PlaceEdges {
    const placeEdges: PlaceEdges = new Map();
    // The kept places include pruned nodes, which aren't written here.
    let graphNodes: Set<GraphNode> | null = null;

    for (const [place, edges] of this.dependencies) {
      if ((place.action !== 'patch' && place.action !== 'relate') || place.isReference) {
        continue;
      }

      for (const edge of edges) {
        // A key that relates an existing row is known before the writes, and
        // the other places read it then, see `writtenValueOf()`.
        if (
          edge.type !== ModelGraphEdge.Type.Relation ||
          !edge.relation.isObjectionBelongsToOneRelation ||
          !edge.isOwnerNode(place) ||
          this.currentGraph.nodeForNode(edge.relatedNode) ||
          relatesById(edge)
        ) {
          continue;
        }

        for (const node of this.graphData.keptPlacesOfRow(place)) {
          graphNodes ??= new Set(this.graph.nodes);

          if (node !== place && !node.isReference && graphNodes.has(node)) {
            const indexes = this._findMissingKeyIndexes(node, edge.relation.ownerProp.props);

            if (indexes.length !== 0) {
              this._addPlaceEdge(node, { place, edge, indexes }, placeEdges);
            }
          }
        }
      }
    }

    return placeEdges;
  }

  // The indexes of the `props` of a key that no relation of `node` itself fills. Keys
  // can share columns, like the `tenantId` of `['tenantId', 'studioId']` and
  // `['tenantId', 'prequelId']`. The row of `node` exists, so it has its id.
  _findMissingKeyIndexes(node: GraphNode, props: string[]): number[] {
    const filledProps = node.modelClass.getIdPropertyArray().slice();

    for (const edge of this.dependencies.get(node) ?? []) {
      if (edge.type === ModelGraphEdge.Type.Relation) {
        filledProps.push(
          ...(edge.isOwnerNode(node) ? edge.relation.ownerProp : edge.relation.relatedProp).props,
        );
      }
    }

    return props.flatMap((prop, i) => (filledProps.includes(prop) ? [] : [i]));
  }

  _addPlaceEdge(node: GraphNode, placeEdge: PlaceEdge, placeEdges: PlaceEdges): void {
    let edges = placeEdges.get(node);

    if (!edges) {
      edges = [];
      placeEdges.set(node, edges);
    }

    edges.push(placeEdge);
  }

  _createRelationDependency(edge: GraphEdge, dependencies: Dependencies): void {
    if (edge.relation.isObjectionHasManyRelation) {
      // In case of HasManyRelation the related node depends on the owner node
      // because the related node has the foreign key.
      this._addDependency(edge.relatedNode, edge, dependencies);
    } else if (
      edge.relation.isObjectionBelongsToOneRelation &&
      // Ignored models don't replace the current one, so their keys must not
      // be copied to the owner either (#261).
      edge.relatedNode.action !== 'ignore'
    ) {
      // In case of BelongsToOneRelation the owner node depends on the related
      // node because the owner node has the foreign key.
      this._addDependency(edge.ownerNode, edge, dependencies);
    }
  }

  _createReferenceDependency(edge: GraphEdge, dependencies: Dependencies): void {
    this._addDependency(edge.ownerNode, edge, dependencies);
  }

  _addDependency(node: GraphNode, edge: GraphEdge, dependencies: Dependencies): void {
    let edges = dependencies.get(node);

    if (!edges) {
      edges = [];
      dependencies.set(node, edges);
    }

    edges.push(edge);
  }

  _createNormalActions(): GraphInsertAction[] {
    // The nodes of the other insert count as handled: the late insert runs
    // after the early one, and no early node depends on a late one.
    const handledNodes = new Set<GraphNode>(
      this.late ? this.graph.nodes.filter((node) => !this.lateNodes.has(node)) : this.lateNodes,
    );
    const actions: GraphInsertAction[] = [];
    const hasRefNodes = this.graph.nodes.some((node) => node.isReference);

    while (true) {
      // At this point, don't care if the nodes have already been inserted before
      // given to this class. `GraphInsertAction` will test that and only insert
      // new ones. We need to pass all nodes to `GraphInsertActions` so that we
      // can resolve all dependencies.
      const nodesToInsert = this.graph.nodes.filter((node) => {
        return (
          !node.isReference && !handledNodes.has(node) && !this._hasDependencies(node, handledNodes)
        );
      });

      // `#ref` nodes aren't inserted, so they are resolved in the same action
      // as the nodes they depend on, once these are inserted: their owner, for
      // the foreign key of a HasManyRelation or HasOneRelation, and the model
      // they reference (dito #311). They also wait for an existing model they
      // reference that has `#ref{}` values, which the graph fills in first.
      let refNodes: GraphNode[] = [];

      if (hasRefNodes) {
        const insertedNodes = new Set([...handledNodes, ...nodesToInsert]);
        refNodes = this.graph.nodes.filter((node) => {
          return (
            node.isReference &&
            !handledNodes.has(node) &&
            !this._hasDependencies(node, insertedNodes) &&
            (insertedNodes.has(node.referencedNode!) ||
              !this._hasPropertyReferences(node.referencedNode!))
          );
        });
      }

      if (nodesToInsert.length === 0 && refNodes.length === 0) {
        break;
      }

      actions.push(
        new GraphInsertAction(this.graphData, {
          nodes: nodesToInsert,
          refNodes,
          dependencies: this.dependencies,
          placeEdges: this.placeEdges,
        }),
      );

      for (const node of nodesToInsert) {
        handledNodes.add(node);
      }

      for (const node of refNodes) {
        handledNodes.add(node);
      }
    }

    if (handledNodes.size !== this.graph.nodes.length) {
      throw new Error('the object graph contains cyclic references');
    }

    return actions;
  }

  // Whether `node` has `#ref{}` values that the graph fills in.
  _hasPropertyReferences(node: GraphNode): boolean {
    const edges = this.dependencies.get(node);
    return !!edges?.some((edge) => edge.refType === ModelGraphEdge.ReferenceType.Property);
  }

  _hasDependencies(node: GraphNode, handledNodes: Set<GraphNode>): boolean {
    for (const edge of this.dependencies.get(node) ?? []) {
      if (this._waitsFor(edge, edge.getOtherNode(node), handledNodes)) {
        return true;
      }
    }

    if (this.placeEdges.size !== 0) {
      for (const { place, edge } of this.placeEdges.get(node) ?? []) {
        if (this._waitsFor(edge, edge.getOtherNode(place), handledNodes)) {
          return true;
        }
      }
    }

    return false;
  }

  _waitsFor(edge: GraphEdge, dependencyNode: GraphNode, handledNodes: Set<GraphNode>): boolean {
    return (
      !handledNodes.has(dependencyNode) &&
      (!this.currentGraph.nodeForNode(dependencyNode) ||
        this._readsFilledProp(edge, dependencyNode))
    );
  }

  // Whether `edge` reads a prop that the graph fills into `dependencyNode`. The
  // keys of existing models are known right away, but these props only once
  // they're filled in: a `#ref{}` value (dito #356), or the key of a relation
  // that another relation of the model writes, like the `ownerId` of
  // `{ id: 10, owner: { id: 3 }, siblings: [{ id: 11 }] }`, which pet 11 reads
  // for the siblings that it stays among, and person 3's insert gives. The graph
  // doesn't write the ids of existing models, also when a key of theirs shares a
  // column with the id, like the `tenantId` of `['tenantId', 'id']`.
  _readsFilledProp(edge: GraphEdge, dependencyNode: GraphNode): boolean {
    let props: string[];

    // A model without dependencies has no filled props.
    if (
      !this.dependencies.has(dependencyNode) &&
      (this.placeEdges.size === 0 || !this.placeEdges.has(dependencyNode))
    ) {
      return false;
    } else if (edge.type === ModelGraphEdge.Type.Relation) {
      props = (
        edge.isOwnerNode(dependencyNode) ? edge.relation.ownerProp : edge.relation.relatedProp
      ).props;
    } else if (edge.refType === ModelGraphEdge.ReferenceType.Property) {
      props = [String(edge.refRelatedDataPath![0])];
    } else {
      return false;
    }

    const filledProps = this._getFilledProps(dependencyNode);
    const idProps = dependencyNode.modelClass.getIdPropertyArray();
    return props.some((prop) => filledProps.includes(prop) && !idProps.includes(prop));
  }

  // The props of `node` that the graph fills in from other models: the
  // foreign keys of its relations, those of the BelongsToOneRelations of the
  // other places of its row, and its own `#ref{}` values.
  _getFilledProps(node: GraphNode): string[] {
    const props: string[] = [];

    if (this.placeEdges.size !== 0) {
      for (const { edge, indexes } of this.placeEdges.get(node) ?? []) {
        props.push(...indexes.map((i) => edge.relation.ownerProp.props[i]));
      }
    }

    for (const edge of this.dependencies.get(node) ?? []) {
      if (edge.type === ModelGraphEdge.Type.Relation) {
        props.push(
          ...(edge.isOwnerNode(node) ? edge.relation.ownerProp : edge.relation.relatedProp).props,
        );
      } else if (edge.refType === ModelGraphEdge.ReferenceType.Property) {
        props.push(String(edge.refOwnerDataPath![0]));
      }
    }

    return props;
  }

  _createJoinRowActions(): JoinRowGraphInsertAction[] {
    return [
      new JoinRowGraphInsertAction(this.graphData, {
        nodes: this.graph.nodes.filter((node) => {
          return (
            this.currentGraph.nodeForNode(node) === null &&
            node.parentEdge &&
            node.parentEdge.relation.isObjectionManyToManyRelation &&
            // A join row waits for both of its rows.
            (this.lateNodes.has(node) || this.lateNodes.has(node.parentNode!)) === this.late
          );
        }),
      }),
    ];
  }
}

// The new rows that go into the slot of a HasOneRelation whose current row
// moves to an owner that the graph inserts: that relate runs in `GraphPatch`,
// after the inserts, and the foreign key may be unique. These rows, and the
// rows that the inserts give their keys, are inserted after `GraphPatch`, like
// pet 3 in `[{ id: 1, onePet: { id: 3 } }, { id: 3, onePet: { id: 1 } }]` with
// person 3 new (dito 90869e85). A row that moves below a related row moves in
// `GraphRecursiveUpsert`, and the rows that go into its slot are inserted after
// it, like pet 3 in `[{ id: 1, people: [{ id: 1, onePet: { id: 3 } }] }, { id:
// 2, people: [{ id: 2, onePet: { id: 1 } }] }]` with person 2 moving to org 2
// (dito #398). A row whose `#ref{}` copies a key that `GraphPatch` writes is
// inserted after it too, like the new person of `{ name: 'np', mentorCode:
// '#ref{c.code}' }` when `c` is a related person whose code the graph changes.
// The relates below these rows that `GraphPatch` writes wait for them too, in a
// second `GraphPatch`, like the person of `{ '#ref': 'p' }` in `{ id: 1, onePet:
// { name: 'c', fans: [{ '#ref': 'p' }] } }` when person `p` is new and takes
// person 1's current pet. If other writes before then read them, nothing
// waits, as before.
function findLateInserts(graphData: GraphData): LateInserts {
  const lateNodes = new Set<GraphNode>();
  // The relates that move the rows out of the slots the late rows go into.
  const slotMovers = new Set<GraphNode>();
  let afterNestedUpserts = false;
  let hasLateRelates = false;

  for (const node of graphData.graph.nodes) {
    const wait =
      node.action !== 'insert'
        ? NO_MOVE
        : slotMoveOf(node, graphData, slotMovers) ||
          (readsPatchedProp(node, graphData) ? PATCH_MOVE : NO_MOVE);

    if (wait !== NO_MOVE) {
      lateNodes.add(node);
      afterNestedUpserts ||= wait === NESTED_MOVE;
    }
  }

  for (const node of lateNodes) {
    for (const edge of node.edges) {
      const dependentNode = dependentNodeOf(edge, node);

      if (!dependentNode || lateNodes.has(dependentNode)) {
      } else if (dependentNode.action === 'insert') {
        // A `Set` visits the nodes that are added while it's iterated.
        lateNodes.add(dependentNode);
      } else if (isLateRelate(dependentNode, node, graphData, slotMovers)) {
        lateNodes.add(dependentNode);
        hasLateRelates = true;
      } else {
        return { lateNodes: new Set(), afterNestedUpserts: false, hasLateRelates: false };
      }
    }
  }

  return { lateNodes, afterNestedUpserts, hasLateRelates };
}

interface LateInserts {
  lateNodes: Set<GraphNode>;
  // Whether they wait for `GraphRecursiveUpsert`, not only for `GraphPatch`.
  afterNestedUpserts: boolean;
  // Whether relates wait for them, in a second `GraphPatch`.
  hasLateRelates: boolean;
}

// Whether `node` is a relate that `GraphPatch` writes, of a row of a
// `HasManyRelation` of `lateNode`, which can wait for its insert. It only
// writes the foreign key of the related row, which no other write reads,
// unless a `#ref{}` copies it. A row that leaves the slot that a late row goes
// into moves before the late inserts.
function isLateRelate(
  node: GraphNode,
  lateNode: GraphNode,
  graphData: GraphData,
  slotMovers: Set<GraphNode>,
): boolean {
  const relation = node.parentEdge?.relation;

  return (
    node.action === 'relate' &&
    node.parentNode === lateNode &&
    !!relation?.isObjectionHasManyRelation &&
    !relation.isOneToOne() &&
    !slotMovers.has(node) &&
    !isRelatedFirst(node, graphData) &&
    !isPatchedFirst(node, graphData) &&
    ![node, node.referencedNode].some((it) => it && isReadByPropertyRef(it))
  );
}

function isReadByPropertyRef(node: GraphNode): boolean {
  return node.refEdges.some(
    (edge) => edge.refType === ModelGraphEdge.ReferenceType.Property && !edge.isOwnerNode(node),
  );
}

const NO_MOVE = 0;
const PATCH_MOVE = 1;
const NESTED_MOVE = 2;

// How the current row of the slot that `node` goes into leaves it: `NO_MOVE`
// if it leaves before the inserts or not at all, `PATCH_MOVE` if a relate in
// `GraphPatch` moves it, `NESTED_MOVE` if a nested upsert below a related row
// moves it. Kept nodes without actions are the rows below related rows. Adds
// the relates of `GraphPatch` that move the rows to `slotMovers`.
function slotMoveOf(node: GraphNode, graphData: GraphData, slotMovers: Set<GraphNode>): number {
  const relation = node.parentEdge?.relation;

  if (!relation?.isObjectionHasManyRelation || !relation.isOneToOne()) {
    return NO_MOVE;
  }

  const currentParentNode = graphData.currentGraph.nodeForNode(node.parentNode!);
  let move = NO_MOVE;

  for (const slotRow of currentParentNode ? slotRowsOf(currentParentNode, relation) : []) {
    const keptNode = slotRow.action === 'keep' ? graphData.keptNodeForRow(slotRow) : null;

    if (keptNode?.action === null) {
      move = NESTED_MOVE;
    } else if (keptNode?.action === 'relate' && !isRelatedFirst(keptNode, graphData)) {
      move ||= PATCH_MOVE;
      slotMovers.add(keptNode);
    }
  }

  return move;
}

// Whether a `#ref{}` of `node` copies a prop that `GraphPatch` writes into the
// row it refers to: a prop other than the id that the graph gives a related
// row, or changes in a patched one, unless `GraphRelate` or `GraphKeyPatch`
// writes it before the inserts. The insert copies the new value, which a
// foreign key may need the row to have.
function readsPatchedProp(node: GraphNode, graphData: GraphData): boolean {
  for (const edge of node.refEdges) {
    if (
      edge.refType !== ModelGraphEdge.ReferenceType.Property ||
      !edge.isOwnerNode(node) ||
      !edge.refRelatedDataPath
    ) {
      continue;
    }

    const refNode = edge.relatedNode;
    const prop = String(edge.refRelatedDataPath[0]);
    const value = refNode.obj[prop];

    if (value === undefined || refNode.modelClass.getIdPropertyArray().includes(prop)) {
      continue;
    }

    if (refNode.action === 'relate') {
      if (!isRelatedFirst(refNode, graphData) && !isPatchedFirst(refNode, graphData)) {
        return true;
      }
    } else if (refNode.action === 'patch' && !isPatchedFirst(refNode, graphData)) {
      const currentNode = graphData.currentGraph.nodeForNode(refNode);

      if (currentNode && !jsonEquals(currentNode.obj[prop], value)) {
        return true;
      }
    }
  }

  return false;
}

// The node of `edge` that reads the keys or props of `node`, or `null`: the
// rows of its HasManyRelations and HasOneRelations, the owners of its
// BelongsToOneRelations and the `#ref` and `#ref{}` models that refer to it.
// Its own parent and the join rows of its many-to-many rows are left out.
function dependentNodeOf(edge: GraphEdge, node: GraphNode): GraphNode | null {
  if (edge.type !== ModelGraphEdge.Type.Relation) {
    return edge.isOwnerNode(node) ? null : edge.ownerNode;
  }

  const { relation } = edge;

  if (relation.isObjectionManyToManyRelation) {
    return null;
  } else if (relation.isObjectionBelongsToOneRelation) {
    return edge.isOwnerNode(node) ? null : edge.ownerNode;
  } else {
    return edge.isOwnerNode(node) ? edge.relatedNode : null;
  }
}

// Whether `edge` writes the id of an existing row that the graph relates by it. Two
// rows that relate each other would wait for each other's id otherwise.
function relatesById({ relation, relatedNode }: GraphEdge): boolean {
  const idProps = relatedNode.modelClass.getIdPropertyArray();

  return (
    relatedNode.action === 'relate' &&
    !relatedNode.isReference &&
    relatedNode.obj.$hasId() &&
    relation.relatedProp.props.every((prop: string) => idProps.includes(prop))
  );
}

export { GraphInsert, findLateInserts };
export type { PlaceEdges };
