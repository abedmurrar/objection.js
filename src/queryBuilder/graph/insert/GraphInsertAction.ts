import { GraphAction } from '../GraphAction';
import { groupBy, chunk, get, set } from '../../../utils/objectUtils';
import { ModelGraphEdge } from '../../../model/graph/ModelGraphEdge';
import * as promiseUtils from '../../../utils/promiseUtils';
import { isMySql } from '../../../utils/knexUtils';
import type { GraphData, GraphEdge, GraphNode } from '../GraphData';
import type { PlaceEdges } from './GraphInsert';
import type { QueryBuilder } from '../../QueryBuilder';
import type { ManyToManyRelation } from '../../../relations/manyToMany/ManyToManyRelation';
import type { ModelClass } from '../../QueryBuilderOperationSupport';
import {
  InsertOperation,
  canReturnIds,
  findAutoIncrementProperty,
  findMySqlInsertIdProperty,
  hasSqlId,
  isZero,
} from '../../operations/InsertOperation';
import { assertReturnedId } from '../../../relations/RelationOwner';

// The edges each node depends on.
type Dependencies = Map<GraphNode, GraphEdge[]>;

// A MySQL insert of several rows returns the id of the first row only, which
// gives the ids of the others when none of the rows has one (see
// `InsertOperation.prepareMySqlBatchInsert()`). So the rows with an id and the
// ones without are inserted separately. Rows with a composite id and no id go
// in one insert when the ids of the insert can be computed: they all miss the
// same `AUTO_INCREMENT` column, in an InnoDB table (see
// `findMySqlInsertIdProperty()`). Otherwise they are inserted one at a time,
// which always returns the id: MyISAM tables can number the rows of each part
// of the id from 1, so the ids of a batch aren't consecutive.
// The ids are checked right before the insert, since the inserts of the
// nodes they depend on can set them.
// When the insert can return its rows (see `canReturnIds()`), the
// rows with a composite id and no id go in one insert whenever they miss the
// same id columns. The rows with an id stay in their own insert there too: in
// one insert, knex writes DEFAULT for the missing ids, which is 0 and not the
// next id in the NO_AUTO_VALUE_ON_ZERO sql_mode.
// MySQL returns the value of an `AUTO_INCREMENT` id that the app gave as SQL, like
// `raw('? + 1', 100)`, for one row only, so those are inserted one at a time too. An
// id of another kind is a UUID that the insert reads first, or isn't known either way.
// It gives the rows with 0 as the `AUTO_INCREMENT` id, or as that part of a composite one,
// the next ids (see `isZero()`), so they get an insert of their own, which sets those.
async function splitBatch(
  builder: QueryBuilder,
  modelClass: ModelClass,
  nodes: GraphNode[],
): Promise<GraphNode[][]> {
  if (nodes.length === 1 || !isMySql(builder.$$fields.knex())) {
    return [nodes];
  }

  const idProps = modelClass.getIdPropertyArray();
  const isOneId = !Array.isArray(modelClass.getIdColumn());
  const withId: GraphNode[] = [];
  const withSqlId: GraphNode[] = [];
  const withZeroId: GraphNode[] = [];
  const withoutId: GraphNode[] = [];
  // Only made when it's needed, to read the columns of the table.
  let tableQuery: QueryBuilder | undefined;
  const query = (): QueryBuilder => {
    tableQuery ??= modelClass.query().childQueryOf(builder);
    return tableQuery;
  };
  const zeroProp = nodes.some((node) => idProps.some((prop) => isZero(node.obj[prop])))
    ? await findAutoIncrementProperty(query(), idProps)
    : null;

  for (const node of nodes) {
    if (zeroProp !== null && isZero(node.obj[zeroProp])) {
      withZeroId.push(node);
    } else if (node.obj.$hasId()) {
      withId.push(node);
    } else if (hasSqlId(node.obj)) {
      withSqlId.push(node);
    } else {
      withoutId.push(node);
    }
  }

  const batches: GraphNode[][] = [];

  if (withId.length !== 0) {
    batches.push(withId);
  }

  if (withSqlId.length !== 0) {
    if (
      (await canReturnIds(query())) ||
      (isOneId && (await findAutoIncrementProperty(query(), idProps)) === null)
    ) {
      batches.push(withSqlId);
    } else {
      batches.push(...withSqlId.map((node) => [node]));
    }
  }

  // After the rows whose ids the app gave, which could be the next ids.
  if (withZeroId.length !== 0) {
    if (isOneId || (await areInsertIds(query(), withZeroId))) {
      batches.push(withZeroId);
    } else {
      batches.push(...withZeroId.map((node) => [node]));
    }
  }

  if (withoutId.length !== 0) {
    if (
      withoutId.length === 1 ||
      isOneId ||
      (missSameIdProps(modelClass, withoutId) && (await canReturnIds(query()))) ||
      (await areInsertIds(query(), withoutId))
    ) {
      batches.push(withoutId);
    } else {
      for (const node of withoutId) {
        batches.push([node]);
      }
    }
  }

  return batches;
}

// Whether MySQL's insert id is a part of the composite ids of all the nodes, and gives those
// of the others too.
async function areInsertIds(query: QueryBuilder, nodes: GraphNode[]): Promise<boolean> {
  const models = nodes.map((node) => node.obj);
  return (await findMySqlInsertIdProperty(query, models)) !== null;
}

// Whether every node has no value for the same id properties as the others.
function missSameIdProps(modelClass: ModelClass, nodes: GraphNode[]): boolean {
  const isMissing = (node: GraphNode, prop: string): boolean =>
    node.obj[prop] === undefined || node.obj[prop] === null;

  return modelClass
    .getIdPropertyArray()
    .every((prop) => nodes.every((node) => isMissing(node, prop) === isMissing(nodes[0], prop)));
}

/**
 * Inserts a batch of nodes for a GraphInsert.
 *
 * One of these is created for each batch of nodes that can be inserted at once.
 * However, the nodes can have a different table and not all databases support
 * batch inserts, so this class splits the inserts into further sub batches
 * when needed.
 */
class GraphInsertAction extends GraphAction {
  declare nodes: GraphNode[];
  declare refNodes: GraphNode[];
  declare dependencies: Dependencies;
  declare placeEdges: PlaceEdges;

  constructor(
    graphData: GraphData,
    {
      nodes,
      refNodes,
      dependencies,
      placeEdges,
    }: {
      nodes: GraphNode[];
      refNodes: GraphNode[];
      dependencies: Dependencies;
      placeEdges: PlaceEdges;
    },
  ) {
    super(graphData);

    // Nodes to insert, and `#ref` nodes to resolve once they are inserted.
    this.nodes = nodes;
    this.refNodes = refNodes;
    this.dependencies = dependencies;
    this.placeEdges = placeEdges;
  }

  async run(builder: QueryBuilder): Promise<unknown> {
    const batches = this._createInsertBatches(builder);
    const concurrency = this._getConcurrency(builder, this.nodes);

    const result = await promiseUtils.map(
      batches,
      (batch: GraphNode[]) => this._insertBatch(builder, batch),
      { concurrency },
    );

    this._resolveDependencies(this.refNodes);
    return result;
  }

  _createInsertBatches(builder: QueryBuilder): GraphNode[][] {
    const batches: GraphNode[][] = [];
    const batchSize = this._getBatchSize(builder);
    const nodesByModelClass = groupBy(this.nodes, getModelClass);

    for (const nodes of nodesByModelClass.values()) {
      for (const nodeBatch of chunk(nodes, batchSize)) {
        batches.push(nodeBatch);
      }
    }

    return batches;
  }

  async _insertBatch(parentBuilder: QueryBuilder, nodes: GraphNode[]): Promise<void> {
    await this._beforeInsert(nodes);
    await this._insert(parentBuilder, nodes);
  }

  _beforeInsert(nodes: GraphNode[]): Promise<void> {
    this._resolveDependencies(nodes);
    this._omitManyToManyExtraProps(nodes);
    this._copyRelationPropsFromCurrentIfNeeded(nodes);

    return Promise.resolve();
  }

  _resolveDependencies(nodes: GraphNode[]): void {
    for (const node of nodes) {
      const edges = this.dependencies.get(node);

      if (edges) {
        for (const edge of edges) {
          // `node` needs `dependencyNode` to have been inserted (and it has been).
          const dependencyNode = edge.getOtherNode(node);

          this._resolveDependency(dependencyNode, edge);
        }
      }

      if (this.placeEdges.size !== 0) {
        for (const { place, edge, indexes } of this.placeEdges.get(node) ?? []) {
          this._resolvePlaceDependency(node, edge.getOtherNode(place), edge, indexes);
        }
      }
    }
  }

  // Copies the key that the BelongsToOneRelation `edge` of another place of
  // the row of `node` relates, from `dependencyNode`, the related row.
  _resolvePlaceDependency(
    node: GraphNode,
    dependencyNode: GraphNode,
    edge: GraphEdge,
    indexes: number[],
  ): void {
    const { ownerProp, relatedProp } = edge.relation;

    this._resolveReferences(dependencyNode);

    for (const i of indexes) {
      if (!hasPropertyReferenceAt(node, ownerProp.props[i])) {
        ownerProp.setProp(node.obj, i, relatedProp.getProp(dependencyNode.obj, i));
      }
    }
  }

  _resolveDependency(dependencyNode: GraphNode, edge: GraphEdge): void {
    if (edge.type === ModelGraphEdge.Type.Relation && !edge.relation.joinTable) {
      this._resolveRelationDependency(dependencyNode, edge);
    } else if (edge.refType === ModelGraphEdge.ReferenceType.Object) {
      this._resolveReferences(edge.getOtherNode(dependencyNode));
    } else if (edge.refType === ModelGraphEdge.ReferenceType.Property) {
      this._resolvePropertyReferenceNode(dependencyNode, edge);
    }
  }

  _resolveRelationDependency(dependencyNode: GraphNode, edge: GraphEdge): void {
    const dependentNode = edge.getOtherNode(dependencyNode);

    let sourceProp;
    let targetProp;

    if (edge.isOwnerNode(dependencyNode)) {
      sourceProp = edge.relation.ownerProp;
      targetProp = edge.relation.relatedProp;
    } else {
      targetProp = edge.relation.ownerProp;
      sourceProp = edge.relation.relatedProp;
    }

    this._resolveReferences(dependencyNode);

    targetProp.forEach((i: number) => {
      // A `#ref{}` that the model gives for the key wins over the key of the
      // relation, and its own reference edge resolves it. Overwriting it made
      // that resolve crash, as in 3.x (Vincit#1378, dito 90869e85).
      if (!hasPropertyReferenceAt(dependentNode, targetProp.props[i])) {
        const value = sourceProp.getProp(dependencyNode.obj, i);

        if (value === undefined && dependencyNode.action === 'insert') {
          assertReturnedId(dependencyNode.obj, sourceProp, edge.relation);
        }

        targetProp.setProp(dependentNode.obj, i, value);
      }
    });
  }

  _resolvePropertyReferenceNode(dependencyNode: GraphNode, edge: GraphEdge): void {
    const dependentNode = edge.getOtherNode(dependencyNode);

    // A property reference edge has the paths.
    let sourcePath: PropertyKey[];
    let targetPath: PropertyKey[];

    if (edge.isOwnerNode(dependencyNode)) {
      sourcePath = edge.refOwnerDataPath!;
      targetPath = edge.refRelatedDataPath!;
    } else {
      targetPath = edge.refOwnerDataPath!;
      sourcePath = edge.refRelatedDataPath!;
    }

    const sourceValue = get(dependencyNode.obj, sourcePath);
    const targetValue = get(dependentNode.obj, targetPath);

    if (targetValue === edge.refMatch) {
      set(dependentNode.obj, targetPath, sourceValue);
    } else {
      // The reference is a part of a string: `replace()` converts the value to a string.
      set(
        dependentNode.obj,
        targetPath,
        // A function, as a `$&` in the value would mean the text of the reference.
        (targetValue as string).replace(edge.refMatch!, () => String(sourceValue)),
      );
    }
  }

  _omitManyToManyExtraProps(nodes: GraphNode[]): void {
    for (const node of nodes) {
      if (
        node.parentEdge &&
        node.parentEdge.type === ModelGraphEdge.Type.Relation &&
        node.parentEdge.relation.joinTableExtras.length > 0
      ) {
        // Only many to many relations have join table extras.
        (node.parentEdge.relation as ManyToManyRelation).omitExtraProps([node.obj]);
      }
    }
  }

  _copyRelationPropsFromCurrentIfNeeded(nodes: GraphNode[]): void {
    for (const node of nodes) {
      const currentNode = this.currentGraph.nodeForNode(node);

      if (!currentNode) {
        continue;
      }

      for (const edge of node.edges) {
        if (edge.type !== ModelGraphEdge.Type.Relation) {
          continue;
        }

        const prop = edge.isOwnerNode(node) ? edge.relation.ownerProp : edge.relation.relatedProp;

        prop.forEach((i: number) => {
          const value = prop.getProp(node.obj, i);

          if (value !== undefined) {
            return;
          }

          prop.setProp(node.obj, i, prop.getProp(currentNode.obj, i));
        });
      }
    }
  }

  _insert(parentBuilder: QueryBuilder, nodes: GraphNode[]): Promise<unknown> | void {
    const [{ modelClass }] = nodes;

    nodes = nodes.filter((node) => node.action === 'insert');

    for (const node of nodes) {
      delete node.obj[modelClass.uidProp];
      node.obj.$validate(null, { dataPath: node.dataPathKey });
    }

    if (nodes.length === 0) {
      return;
    }

    for (const node of nodes) {
      node.userData.inserted = true;
    }

    const hooks = Promise.resolve(this._runRelationBeforeInsertMethods(parentBuilder, nodes));

    return hooks.then(async () => {
      // The rows are split by whether they have an id, which the
      // `$beforeInsert()` hooks can set. So on MySQL the hooks run before the
      // split, and not again in the inserts.
      const splits = nodes.length > 1 && isMySql(parentBuilder.$$fields.knex());

      if (splits) {
        const context = parentBuilder.context();
        await promiseUtils.mapAfterAllReturn(
          nodes,
          (node: GraphNode) => node.obj.$beforeInsert(context),
          null,
        );
      }

      for (const batch of await splitBatch(parentBuilder, modelClass, nodes)) {
        const query = modelClass
          .query()
          .insert(batch.map((node) => node.obj))
          .childQueryOf(parentBuilder)
          .copyFrom(parentBuilder, GraphAction.ReturningAllSelector);

        if (splits) {
          (query.findOperation(InsertOperation) as InsertOperation).callInstanceBeforeInsert =
            false;
        }

        await query.execute();
      }
    });
  }

  // Only returns a promise when a hook does.
  _runRelationBeforeInsertMethods(parentBuilder: QueryBuilder, nodes: GraphNode[]): unknown {
    return promiseUtils.mapAfterAllReturn(
      nodes,
      (node) => {
        if (node.parentEdge) {
          return node.parentEdge.relation.beforeInsert(node.obj, parentBuilder.context());
        } else {
          return null;
        }
      },
      null,
    );
  }
}

function getModelClass(node: GraphNode): ModelClass {
  return node.modelClass;
}

// Whether `node` gives `prop` with a `#ref{}` of its own.
function hasPropertyReferenceAt(node: GraphNode, prop: string): boolean {
  return node.edges.some(
    (edge) =>
      edge.refType === ModelGraphEdge.ReferenceType.Property &&
      edge.isOwnerNode(node) &&
      edge.refOwnerDataPath?.length === 1 &&
      edge.refOwnerDataPath[0] === prop,
  );
}

export { GraphInsertAction };
