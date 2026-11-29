import { getModel } from '../../../model/getModel';
import { restoreOmitFromDatabaseJson } from '../../../model/modelUtils';
import { GraphAction } from '../GraphAction';
import { isInternalProp } from '../../../utils/internalPropUtils';
import { difference, isObject, jsonEquals } from '../../../utils/objectUtils';
import * as promiseUtils from '../../../utils/promiseUtils';
import type { GraphData, GraphNode } from '../GraphData';
import type { QueryBuilder } from '../../QueryBuilder';
import { INTERNAL_CHILD_QUERY } from '../internalQuery';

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

    try {
      return await promiseUtils.map(
        this.nodes,
        (node: GraphNode) => this._runForNode(builder, node),
        { concurrency: this._getConcurrency(builder, this.nodes) },
      );
    } finally {
      for (const [node, props] of omittedProps) {
        restoreOmitFromDatabaseJson(node.obj, props);
      }
    }
  }

  _runForNode(builder: QueryBuilder, node: GraphNode): Promise<unknown> | null {
    const shouldPatch = this.graphOptions.shouldPatch(node, this.graphData);
    const shouldUpdate = this.graphOptions.shouldUpdate(node, this.graphData);

    // BelongsToOneRelation inserts and relates change the parent object's
    // properties. That's why we handle them here.
    const changedPropsBecauseOfBelongsToOneInsert = this._handleBelongsToOneInserts(node);

    // BelongsToOneRelation deletes and unrelates change the parent object's
    // properties. That's why we handle them here.
    const changePropsBecauseOfBelongsToOneDelete = this._handleBelongsToOneDeletes(node);

    // HasManyRelation and HasOneRelation relates write the related object's
    // foreign keys, also with `noUpdate`.
    const changedPropsBecauseOfRelate =
      this.graphOptions.shouldRelate(node, this.graphData) &&
      node.parentEdge!.relation.isObjectionHasManyRelation
        ? node.parentEdge!.relation.relatedProp.props
        : [];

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
            ],

        // Remove id properties from the props to update. With upsertGraph
        // it never makes sense to change the id.
        node.modelClass.getIdPropertyArray(),
      );

      const update = propsToUpdate.length > 0;
      if (update) {
        // Don't update the fields that we know not to change.
        node.obj.$omitFromDatabaseJson(difference(allProps, propsToUpdate));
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

  _handleBelongsToOneInserts(node: GraphNode): string[] {
    const currentNode = this.currentGraph.nodeForNode(node);
    const updatedProps: string[] = [];

    for (const edge of node.edges) {
      if (
        edge.isOwnerNode(node) &&
        edge.relation &&
        edge.relation.isObjectionBelongsToOneRelation &&
        edge.relation.relatedProp.hasProps(edge.relatedNode.obj) &&
        // Ignored models don't replace the current one (#261).
        !this.graphOptions.shouldIgnore(edge.relatedNode, this.graphData)
      ) {
        const { relation } = edge;

        relation.ownerProp.forEach((i: number) => {
          const currentValue = currentNode && relation.ownerProp.getProp(currentNode.obj, i);
          const relatedValue = relation.relatedProp.getProp(edge.relatedNode.obj, i);

          if (currentValue != relatedValue) {
            relation.ownerProp.setProp(node.obj, i, relatedValue);
            updatedProps.push(relation.ownerProp.props[i]);
          }
        });
      }
    }

    return updatedProps;
  }

  _handleBelongsToOneDeletes(node: GraphNode): string[] {
    const currentNode = this.currentGraph.nodeForNode(node);
    const updatedProps: string[] = [];

    if (!currentNode) {
      return updatedProps;
    }

    for (const edge of currentNode.edges) {
      if (
        edge.isOwnerNode(currentNode) &&
        edge.relation.isObjectionBelongsToOneRelation &&
        node.obj[edge.relation.name] === null &&
        this.graphOptions.shouldDeleteOrUnrelate(edge.relatedNode, this.graphData)
      ) {
        const { relation } = edge;

        relation.ownerProp.forEach((i: number) => {
          const currentValue = relation.ownerProp.getProp(currentNode.obj, i);

          if (currentValue != null) {
            relation.ownerProp.setProp(node.obj, i, null);
            updatedProps.push(relation.ownerProp.props[i]);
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

    const unchangedProps: string[] = [];
    const changedProps: string[] = [];

    for (const prop of Object.keys(obj)) {
      if (isInternalProp(prop) || relationNames.includes(prop)) {
        continue;
      }

      const value = obj[prop];
      const currentValue = currentObj[prop];

      // If the current object doesn't have the property, we have to assume
      // it changes (we cannot know if it will). If the object does have the
      // property, we test non-strict equality. See issue #732.
      if (currentValue === undefined || !nonStrictEquals(currentValue, value)) {
        changedProps.push(prop);
      } else {
        unchangedProps.push(prop);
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
    const idProps = node.modelClass.getIdPropertyArray();
    return this._findChanges(node).changedProps.some((prop) => !idProps.includes(prop));
  }

  _createBuilder(node: GraphNode): QueryBuilder {
    if (node.parentEdge && !node.parentEdge.relation.isObjectionHasManyRelation) {
      return this._createRelatedBuilder(node);
    } else {
      return this._createRootBuilder(node);
    }
  }

  _createRelatedBuilder(node: GraphNode): QueryBuilder {
    return node
      .parentNode!.obj.$relatedQuery(node.parentEdge!.relation.name)
      .findById(node.obj.$id());
  }

  _createRootBuilder(node: GraphNode): QueryBuilder {
    const currentNode = this.currentGraph.nodeForNode(node);
    const currentObj = currentNode && currentNode.obj;

    return currentObj ? currentObj.$query() : node.obj.$query();
  }
}

function nonStrictEquals(val1: unknown, val2: unknown): boolean {
  if (val1 == val2) {
    return true;
  }

  return jsonEquals(val1, val2);
}

export { GraphPatchAction };
