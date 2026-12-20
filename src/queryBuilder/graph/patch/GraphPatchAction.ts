import { getModel } from '../../../model/getModel';
import { restoreOmitFromDatabaseJson } from '../../../model/modelUtils';
import { isQueryProp } from '../../../model/modelQueryProps';
import { GraphAction } from '../GraphAction';
import { isInternalProp } from '../../../utils/internalPropUtils';
import { difference, groupBy, isObject, jsonEquals } from '../../../utils/objectUtils';
import { isMySql } from '../../../utils/knexUtils';
import { ModelGraphEdge } from '../../../model/graph/ModelGraphEdge';
import * as promiseUtils from '../../../utils/promiseUtils';
import { isMarkedModel } from '../GraphData';
import type { GraphData, GraphNode } from '../GraphData';
import type { RelationProperty } from '../../../relations/RelationProperty';
import type { QueryBuilder } from '../../QueryBuilder';
import { INTERNAL_CHILD_QUERY } from '../internalQuery';

// Return whether `props` of `obj` are written to the database, by leaving them
// out of its database JSON: `$formatDatabaseJson()` may drop, rename or combine
// props. Query props are always written, and left out of both JSONs, as they
// can't be converted without a query. From ditojs/objection e90a6c47.
function isWritten(obj: GraphNode['obj'], props: string[]): boolean {
  const omittedProps = obj.$omitFromDatabaseJson();

  try {
    const queryProps = Object.keys(obj).filter((prop) => isQueryProp(obj[prop]));
    if (obj.$$queryProps) {
      queryProps.push(...Object.keys(obj.$$queryProps));
    }
    obj.$omitFromDatabaseJson(queryProps);
    const json = obj.$toDatabaseJson();
    obj.$omitFromDatabaseJson(props);
    return !jsonEquals(json, obj.$toDatabaseJson());
  } finally {
    restoreOmitFromDatabaseJson(obj, omittedProps);
  }
}

// Whether `node` is the row of a HasOneRelation, whose key may be unique.
function isSlotNode(node: GraphNode): boolean {
  const relation = node.parentEdge?.relation;
  return !!relation?.isObjectionHasManyRelation && relation.isOneToOne();
}

class GraphPatchAction extends GraphAction {
  declare nodes: GraphNode[];

  constructor(graphData: GraphData, { nodes }: { nodes: GraphNode[] }) {
    super(graphData);
    // Nodes to patch.
    this.nodes = nodes;
  }

  async run(builder: QueryBuilder): Promise<unknown> {
    // The patches leave out the props that don't change, but the models that
    // the graph returns get them back once the patches are written (#371).
    const omittedProps = new Map(
      this.nodes.map((node) => [node, node.obj.$omitFromDatabaseJson()] as const),
    );

    // On MySQL and MariaDB, the rows of two HasOneRelations that took each
    // other's slots at once, on two connections, deadlocked on the locks of
    // the unique key (in one of five swaps). These rows are written one at a
    // time, next to the others.
    const slotNodes = isMySql(builder.unsafeKnex()) ? this.nodes.filter(isSlotNode) : [];
    const otherNodes =
      slotNodes.length === 0 ? this.nodes : this.nodes.filter((node) => !isSlotNode(node));

    try {
      return await Promise.all([
        promiseUtils.map(otherNodes, (node: GraphNode) => this._runForNode(builder, node), {
          concurrency: this._getConcurrency(builder, otherNodes),
        }),
        promiseUtils.map(slotNodes, (node: GraphNode) => this._runForNode(builder, node), {
          concurrency: 1,
        }),
      ]);
    } finally {
      for (const [node, props] of omittedProps) {
        restoreOmitFromDatabaseJson(node.obj, props);
      }
    }
  }

  _runForNode(builder: QueryBuilder, node: GraphNode): Promise<unknown> | null {
    const shouldPatch = this.graphOptions.shouldPatch(node);
    const shouldUpdate = this.graphOptions.shouldUpdate(node);

    const currentNode = this.currentGraph.nodeForNode(node);
    // The relation keys that the patch writes, see `setKeyPaths()`.
    const keyCells: KeyCell[] = [];

    // BelongsToOneRelation inserts and relates change the parent object's
    // properties. That's why we handle them here.
    const changedPropsBecauseOfBelongsToOneInsert = this._handleBelongsToOneInserts(
      node,
      currentNode,
      keyCells,
    );

    // BelongsToOneRelation deletes and unrelates change the parent object's
    // properties. That's why we handle them here.
    const changePropsBecauseOfBelongsToOneDelete = this._handleBelongsToOneDeletes(
      node,
      currentNode,
      keyCells,
    );

    // HasManyRelation and HasOneRelation relates write the related object's
    // foreign keys, also with `noUpdate`.
    const isHasManyRelate =
      node.action === 'relate' && node.parentEdge!.relation.isObjectionHasManyRelation;
    const changedPropsBecauseOfRelate = isHasManyRelate
      ? node.parentEdge!.relation.relatedProp.props
      : [];

    if (isHasManyRelate) {
      const { relatedProp } = node.parentEdge!.relation;
      relatedProp.forEach((index: number) => keyCells.push({ prop: relatedProp, index }));
    }

    // The foreign keys of a row that a HasManyRelation keeps follow the key of
    // its owner that a relate moves, also with `noUpdate`.
    const changedPropsBecauseOfOwnerMove =
      shouldPatch || shouldUpdate ? [] : this._handleOwnerKeyMoves(node, currentNode, keyCells);

    const handleUpdate = (): boolean => {
      const { changedProps, unchangedProps } = this._findChanges(node);
      const allProps = [...changedProps, ...unchangedProps];

      const propsToUpdate = difference(
        shouldPatch || shouldUpdate
          ? changedProps
          : [
              ...changedPropsBecauseOfBelongsToOneInsert,
              ...changePropsBecauseOfBelongsToOneDelete,
              ...changedPropsBecauseOfRelate,
              ...changedPropsBecauseOfOwnerMove,
            ],

        // Remove id properties from the props to update. With upsertGraph
        // it never makes sense to change the id, nor the key that a related
        // model is found by.
        identityProps(node),
      );

      // Keys in json columns that hold nothing else are written as path
      // updates, which keep the other values of the column (#415).
      const keyPathColumns = setKeyPaths(node, keyCells, currentNode, propsToUpdate);
      const columnsToUpdate = difference(propsToUpdate, keyPathColumns);

      const update = propsToUpdate.length > 0;
      if (update) {
        // Don't update the fields that we know not to change.
        node.obj.$omitFromDatabaseJson(difference(allProps, columnsToUpdate));
        node.userData.updated = true;
      }

      return update;
    };

    const Model = getModel();
    // See if the model defines a beforeUpdate or $beforeUpdate hook. If it does
    // not, we can check for updated properties now and drop out immediately if
    // there is nothing to update. Otherwise, we need to wait for the hook to be
    // called before calling handleUpdate, but only if the node contains changes
    // that aren't id properties (relates). See issues #2233, #2605.
    const hasBeforeUpdate =
      node.obj.constructor.beforeUpdate !== Model.beforeUpdate ||
      node.obj.$beforeUpdate !== Model.prototype.$beforeUpdate;

    if (
      (hasBeforeUpdate && !this._hasNonIdPropertyChanges(node)) ||
      (!hasBeforeUpdate && !handleUpdate())
    ) {
      return null;
    }

    delete node.obj[node.modelClass.uidProp];
    delete node.obj[node.modelClass.uidRefProp];
    delete node.obj[node.modelClass.dbRefProp];

    node.obj.$validate(null, {
      dataPath: node.dataPathKey,
      patch: shouldPatch || !shouldUpdate,
    });

    const updateBuilder: QueryBuilder = this._createBuilder(node)
      .childQueryOf(builder, INTERNAL_CHILD_QUERY)
      // The current graph was fetched through the relations, so the patched
      // models are known to be related to their parents.
      .internalOptions({ skipRelationFilter: true })
      .copyFrom(builder, GraphAction.ReturningAllSelector);

    if (hasBeforeUpdate) {
      updateBuilder.internalContext().runBefore.push((result, builder) => {
        // Call handleUpdate in the runBefore hook which runs after the
        // $beforeUpdate hook, allowing it to modify the object before the
        // updated properties are determined. See issue #2233.
        if (!handleUpdate()) {
          builder.internalOptions().returnImmediatelyValue = null;
        }
        return result;
      });
    }

    if (shouldPatch) {
      updateBuilder.patch(node.obj);
    } else {
      updateBuilder.update(node.obj);
    }

    return updateBuilder.execute().then((result) => {
      if (isObject(result) && result.$isObjectionModel) {
        // Handle returning('*').
        node.obj.$set(result);
      }

      return result;
    });
  }

  _handleBelongsToOneInserts(
    node: GraphNode,
    currentNode: GraphNode | null,
    keyCells: KeyCell[],
  ): string[] {
    const updatedProps: string[] = [];

    for (const edge of node.edges) {
      if (
        edge.isOwnerNode(node) &&
        edge.relation &&
        edge.relation.isObjectionBelongsToOneRelation &&
        edge.relation.relatedProp.hasProps(edge.relatedNode.obj) &&
        // Ignored models don't replace the current one (#261).
        edge.relatedNode.action !== 'ignore'
      ) {
        const { relation } = edge;

        relation.ownerProp.forEach((i: number) => {
          const currentValue = currentNode && relation.ownerProp.getProp(currentNode.obj, i);
          const relatedValue = relation.relatedProp.getProp(edge.relatedNode.obj, i);

          if (currentValue != relatedValue) {
            relation.ownerProp.setProp(node.obj, i, relatedValue);
            updatedProps.push(relation.ownerProp.props[i]);
            keyCells.push({ prop: relation.ownerProp, index: i });
          }
        });
      }
    }

    return updatedProps;
  }

  // The foreign keys of `node`, a row that a HasManyRelation of its parent
  // keeps, that change because a relate moves the parent's key: with siblings
  // the pets of the same owner, `{ id: 10, owner: { id: 2 }, siblings: [{ id:
  // 11 }] }` moves pet 10 to person 2, and pet 11 with it. A key that no place
  // of the parent's row writes, like a plain `ownerId` with `noUpdate`, stays.
  _handleOwnerKeyMoves(
    node: GraphNode,
    currentNode: GraphNode | null,
    keyCells: KeyCell[],
  ): string[] {
    const updatedProps: string[] = [];
    const relation = node.parentEdge?.relation;

    if (
      node.action !== 'patch' ||
      !currentNode ||
      !relation?.isObjectionHasManyRelation ||
      node.parentNode!.isReference
    ) {
      return updatedProps;
    }

    const { ownerProp, relatedProp } = relation;

    relatedProp.forEach((i: number) => {
      const value = relatedProp.getProp(node.obj, i);

      if (
        value !== undefined &&
        value != relatedProp.getProp(currentNode.obj, i) &&
        writesKey(this.graphData, node.parentNode!, ownerProp.props[i])
      ) {
        updatedProps.push(relatedProp.props[i]);
        keyCells.push({ prop: relatedProp, index: i });
      }
    });

    return updatedProps;
  }

  _handleBelongsToOneDeletes(
    node: GraphNode,
    currentNode: GraphNode | null,
    keyCells: KeyCell[],
  ): string[] {
    const updatedProps: string[] = [];

    if (!currentNode) {
      return updatedProps;
    }

    for (const edge of currentNode.edges) {
      if (
        edge.isOwnerNode(currentNode) &&
        edge.relation.isObjectionBelongsToOneRelation &&
        // Left out with null, or with a model marked #delete or #unrelate.
        (node.obj[edge.relation.name] === null || isMarkedModel(node.obj[edge.relation.name])) &&
        edge.relatedNode.action !== 'keep'
      ) {
        const { relation } = edge;

        relation.ownerProp.forEach((i: number) => {
          const currentValue = relation.ownerProp.getProp(currentNode.obj, i);

          if (currentValue != null) {
            relation.ownerProp.setProp(node.obj, i, null);
            updatedProps.push(relation.ownerProp.props[i]);
            keyCells.push({ prop: relation.ownerProp, index: i });
          }
        });
      }
    }

    return updatedProps;
  }

  _findChanges(node: GraphNode): { changedProps: string[]; unchangedProps: string[] } {
    const obj = node.obj;
    const currentNode = this.currentGraph.nodeForNode(node);
    const currentObj: Record<string, unknown> = (currentNode && currentNode.obj) || {};
    const relationNames = node.modelClass.getRelationNames();
    const idProps = node.modelClass.getIdPropertyArray();
    // The extras of a ManyToManyRelation are written to the join row.
    const relation = node.parentEdge?.relation;
    const extraProps = relation?.isObjectionManyToManyRelation
      ? relation.joinTableExtras.map((extra) => extra.aliasProp)
      : [];

    const unchangedProps: string[] = [];
    const changedProps: string[] = [];
    // The props that the current object doesn't have.
    const unknownProps: string[] = [];

    for (const prop of Object.keys(obj)) {
      if (isInternalProp(prop) || relationNames.includes(prop)) {
        continue;
      }

      const value = obj[prop];
      const currentValue = currentObj[prop];

      // If the object does have the property, we test non-strict equality.
      // See issue #732. Ids are never written, e.g. those of related rows that
      // have no current object. Join table extras and query props are
      // written in any case.
      if (currentValue === undefined) {
        if (idProps.includes(prop)) {
          unchangedProps.push(prop);
        } else if (extraProps.includes(prop) || isQueryProp(value)) {
          changedProps.push(prop);
        } else {
          unknownProps.push(prop);
        }
      } else if (nonStrictEquals(currentValue, value)) {
        unchangedProps.push(prop);
      } else {
        changedProps.push(prop);
      }
    }

    // If the current object doesn't have a property, we have to assume it
    // changes (we cannot know if it will), unless it isn't written at all,
    // like the props that `$formatDatabaseJson()` or `pickJsonSchemaProperties`
    // leave out, which the current graph wasn't fetched with either.
    if (unknownProps.length > 0) {
      if (isWritten(obj, unknownProps)) {
        changedProps.push(...unknownProps);
      } else {
        unchangedProps.push(...unknownProps);
      }
    }

    // We cannot know if the query properties cause changes to the values.
    // We must assume that they do.
    if (obj.$$queryProps) {
      changedProps.push(...Object.keys(obj.$$queryProps));
    }

    return {
      changedProps,
      unchangedProps,
    };
  }

  _hasNonIdPropertyChanges(node: GraphNode): boolean {
    const idProps = identityProps(node);
    return this._findChanges(node).changedProps.some((prop) => !idProps.includes(prop));
  }

  _createBuilder(node: GraphNode): QueryBuilder {
    const relation = node.parentEdge?.relation;

    if (!relation || relation.isObjectionHasManyRelation) {
      return this._createRootBuilder(node);
    }

    // A row related to the owner of a BelongsToOneRelation is patched by its
    // id, not through the owner, which finds it by the key that the patch may
    // change: the owner's insert or patch hasn't run yet when `GraphKeyPatch`
    // writes it, and after it the owner's new key matched no row, so the new
    // key was never written. The relation's modifier still applies. A row
    // that the graph relates by the key alone has no id, so it's patched by
    // that key, which the relate doesn't change (dito #473).
    if (relation.isObjectionBelongsToOneRelation && node.action === 'relate') {
      const builder = isRelatedByKey(node)
        ? this._createKeyBuilder(node)
        : this._createRootBuilder(node);

      return relation.applyModify(builder as never) as QueryBuilder;
    }

    return this._createRelatedBuilder(node);
  }

  _createRelatedBuilder(node: GraphNode): QueryBuilder {
    const relation = node.parentEdge!.relation;
    const builder = node.parentNode!.obj.$relatedQuery(relation.name);

    if (isRelatedByKey(node)) {
      // The row that has the key, as the update skips the relation's filter.
      return builder.whereComposite(
        relation.relatedProp.refs(builder),
        relation.relatedProp.getProps(node.obj),
      );
    }

    return builder.findById(node.obj.$id());
  }

  // A query of the row that a node related by the key alone has the key of,
  // see `isRelatedByKey()`.
  _createKeyBuilder(node: GraphNode): QueryBuilder {
    const { relatedProp } = node.parentEdge!.relation;
    const builder = node.modelClass.query() as QueryBuilder;

    return builder.whereComposite(relatedProp.refs(builder), relatedProp.getProps(node.obj));
  }

  _createRootBuilder(node: GraphNode): QueryBuilder {
    const currentNode = this.currentGraph.nodeForNode(node);
    const currentObj = currentNode && currentNode.obj;

    return currentObj ? currentObj.$query() : node.obj.$query();
  }
}

// A model of a BelongsToOneRelation or a ManyToManyRelation that the graph
// relates by the key of the relation alone, without its id, like
// `{ owner: { code: 'c1' } }` for a relation from `pets.ownerCode` to
// `persons.code` (dito #473).
// Whether a place of the row of `node` writes its prop `key` with a relate: a
// BelongsToOneRelation whose foreign key has it, or a HasManyRelation or
// HasOneRelation of its parent that relates the row, which both write the key
// with `noUpdate` too, or with a patch that the options allow.
function writesKey(graphData: GraphData, node: GraphNode, key: string): boolean {
  for (const place of graphData.keptPlacesOfRow(node)) {
    if (place.isReference) {
      continue;
    }

    const parentRelation = place.parentEdge?.relation;

    if (
      (place.action === 'relate' &&
        parentRelation?.isObjectionHasManyRelation &&
        parentRelation.relatedProp.props.includes(key)) ||
      ((graphData.graphOptions.shouldPatch(place) || graphData.graphOptions.shouldUpdate(place)) &&
        place.obj[key] !== undefined)
    ) {
      return true;
    }

    for (const edge of place.edges) {
      if (
        edge.type === ModelGraphEdge.Type.Relation &&
        edge.relation.isObjectionBelongsToOneRelation &&
        edge.isOwnerNode(place) &&
        edge.relatedNode.action !== 'ignore' &&
        edge.relation.ownerProp.props.includes(key) &&
        edge.relation.relatedProp.hasProps(edge.relatedNode.obj)
      ) {
        return true;
      }
    }
  }

  return false;
}

function isRelatedByKey(node: GraphNode): boolean {
  const relation = node.parentEdge?.relation;

  return (
    node.action === 'relate' &&
    !!relation &&
    !!(relation.isObjectionBelongsToOneRelation || relation.isObjectionManyToManyRelation) &&
    !node.obj.$hasId()
  );
}

// The props that find the row of a node, which are never written to it: its
// ids, and the key of the relation that relates it by the key alone.
function identityProps(node: GraphNode): string[] {
  const idProps = node.modelClass.getIdPropertyArray();

  return isRelatedByKey(node)
    ? [...idProps, ...node.parentEdge!.relation.relatedProp.props]
    : idProps;
}

function nonStrictEquals(val1: unknown, val2: unknown): boolean {
  if (val1 == val2) {
    return true;
  }

  return jsonEquals(val1, val2);
}

// A relation key that a patch writes: the index:th property of `prop`.
interface KeyCell {
  prop: RelationProperty;
  index: number;
}

// Adds the relation keys of `cells` that are keys at the top level of json
// columns to `node.obj` as field expressions, like `'data:ownerId'`, where
// the graph gives their column nothing but these keys, and returns those
// columns, which the patch leaves out. A relate through such a key wrote the
// whole column, which lost its other values (#415). The column stays on the
// model as the graph gave it, also for the hooks, and the field expressions are
// removed after the write.
function setKeyPaths(
  node: GraphNode,
  cells: KeyCell[],
  currentNode: GraphNode | null,
  propsToUpdate: string[],
): string[] {
  const columns: string[] = [];
  const pathCells = cells.filter(({ prop, index }) => prop.isTopLevelJsonKey(index));

  if (pathCells.length === 0) {
    return columns;
  }

  const cellsByColumn = groupBy(pathCells, ({ prop, index }) => prop.props[index]);

  cellsByColumn.forEach((columnCells, column) => {
    if (!propsToUpdate.includes(column)) {
      return;
    }

    const keys: Record<string, unknown> = {};

    for (const { prop, index } of columnCells) {
      prop.setProp(keys, index, prop.getProp(node.obj, index));
    }

    if (!jsonEquals(node.obj[column], keys[column])) {
      return;
    }

    for (const { prop, index } of columnCells) {
      const value = prop.getProp(node.obj, index);

      if (!currentNode || prop.getProp(currentNode.obj, index) != value) {
        prop.patch(node.obj, index, value);
      }
    }

    columns.push(column);
  });

  return columns;
}

export { GraphPatchAction };
