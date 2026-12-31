import { GraphAction } from '../GraphAction';
import { asArray, groupBy } from '../../../utils/objectUtils';
import * as promiseUtils from '../../../utils/promiseUtils';
import { isMySql } from '../../../utils/knexUtils';
import { hasStaticHook } from '../../StaticHookArguments';
import { hasFiltersToApply } from '../../filters';
import { withWhereScope } from '../../whereScopes';
import { isSimpleFilterArg } from '../../../relations/manyToMany/ManyToManyModifyMixin';
import { clearedKeyIndexes } from '../../../relations/unrelateKeys';
import { isMovedByRelate } from '../GraphOptions';
import type { GraphData, GraphNode, GraphRelation } from '../GraphData';
import type { QueryBuilder } from '../../QueryBuilder';

class GraphDeleteAction extends GraphAction {
  declare nodes: GraphNode[];
  // Whether the parents still reference the nodes. Rows of
  // BelongsToOneRelations are deleted after their owners were patched to
  // reference new rows or null, so they can't be found through the relation.
  declare areReferenced: boolean;

  constructor(
    graphData: GraphData,
    { nodes, areReferenced = true }: { nodes: GraphNode[]; areReferenced?: boolean },
  ) {
    super(graphData);
    // Nodes to delete.
    this.nodes = nodes;
    this.areReferenced = areReferenced;
  }

  async run(builder: QueryBuilder): Promise<unknown> {
    const nodes = this._filterOutBelongsToOneRelationUnrelates(this.nodes);
    const slotNodes = nodes.filter((node) => this._leavesSlot(node));

    if (slotNodes.length === 0) {
      return this._delete(builder, nodes);
    }

    await this._clearSlots(builder, slotNodes);
    return this._delete(
      builder,
      nodes.filter((node) => !slotNodes.includes(node)),
    );
  }

  // Whether `node` is the row of a HasOneRelation that the graph moves to
  // another owner, which `unrelate` takes out of its slot first, in case the
  // key is unique, see `_clearSlots()`.
  _leavesSlot(node: GraphNode): boolean {
    const relation = node.parentEdge!.relation;

    return (
      node.action === 'unrelate' &&
      !!relation.isObjectionHasManyRelation &&
      relation.isOneToOne() &&
      relation.relatedProp.props.every((_, i) => relation.relatedProp.isColumn(i)) &&
      isMovedByRelate(node, this.graphData)
    );
  }

  // The rows that leave slots clear their keys, without validation, as their
  // own writes give them new keys right after: a schema that requires the key
  // doesn't fail. Keys that the database requires aren't cleared, and the rows
  // move with their own writes (dito 90869e85).
  async _clearSlots(builder: QueryBuilder, nodes: GraphNode[]): Promise<void> {
    const nodesByRelation = groupBy(nodes, getRelation);

    for (const [relation, nodes] of nodesByRelation) {
      const { relatedModelClass, relatedProp, ownerProp } = relation;

      for (const node of nodes) {
        node.userData.deleted = true;
      }

      const keyIndexes = clearedKeyIndexes(relation, relatedProp, relatedModelClass);

      if (keyIndexes.length === 0 || !(await isNullable(builder, relation, keyIndexes))) {
        continue;
      }

      const patch = {};

      for (const i of keyIndexes) {
        relatedProp.patch(patch, i, null);
      }

      // One query, by the ids of the rows and the keys of their owners, as two
      // at once could deadlock on the unique key on MySQL, like the moves.
      const idProp = relatedModelClass.getIdRelationProperty();
      const query = relatedModelClass.query().childQueryOf(builder);

      await query
        .patch(relatedModelClass.fromJson(patch, { patch: true, skipValidation: true }))
        .whereInComposite(
          [...idProp.refs(query), ...relatedProp.refs(query)],
          nodes.map((node) => [
            ...idProp.getProps(node.obj)!,
            ...ownerProp.getProps(node.parentNode!.obj)!,
          ]),
        );
    }
  }

  _delete(builder: QueryBuilder, nodesTodelete: GraphNode[]): PromiseLike<unknown> {
    const series: QueryBuilder[][] = [];

    if (isMySql(builder.$$fields.knex())) {
      // On MySQL and MariaDB, two deletes of one join table at once, of the
      // join rows of different parents, deadlocked with each other on MariaDB
      // 10.6 (in a third of the calls that unrelated one row from two parents):
      // each locks a range of the table's key. The unrelates of a relation are
      // one query for all parents, by the ids of both sides, when that's what
      // the query of each parent would be. The other deletes of a many-to-many
      // relation run one at a time. The other relations still run at the same
      // time.
      const nodesByRelation = groupBy(nodesTodelete, getRelation);

      nodesByRelation.forEach((nodes, relation) => {
        if (!relation.isObjectionManyToManyRelation) {
          series.push(...this._createDeleteBuilders(builder, nodes).map((it) => [it]));
          return;
        }

        // The deletes and the unrelates of a relation, which markers mix, run
        // one after another too.
        const relationSeries: QueryBuilder[] = [];

        for (const actionNodes of splitByAction(nodes)) {
          if (this._canUnrelateInOneQuery(builder, relation, actionNodes)) {
            relationSeries.push(this._createJoinRowDeleteBuilder(builder, relation, actionNodes));
          } else {
            relationSeries.push(...this._createDeleteBuilders(builder, actionNodes));
          }
        }

        series.push(relationSeries);
      });
    } else {
      series.push(...this._createDeleteBuilders(builder, nodesTodelete).map((it) => [it]));
    }

    return promiseUtils.map(series, executeInSeries, {
      concurrency: this._getConcurrency(builder, nodesTodelete),
    });
  }

  // Whether the unrelates of a many-to-many relation can be one query that
  // deletes the join rows by the ids of both sides: for more than one parent,
  // when the query of each parent would delete them by ids (see
  // `relatedIdsOfFilters()` of `ManyToManyModifyMixin`), and when no hook of
  // the join model would see a different query.
  _canUnrelateInOneQuery(
    builder: QueryBuilder,
    relation: GraphRelation,
    nodes: GraphNode[],
  ): boolean {
    if (nodes[0].action !== 'unrelate') {
      return false;
    }

    const parents = new Set(nodes.map(getParent));
    const idColumns = relation.relatedModelClass.getIdColumnArray();
    const relatedColumns = relation.relatedProp.cols;
    const joinModelClass = relation.getJoinModelClass(builder.knex());

    return (
      parents.size > 1 &&
      !relation.modify &&
      !canHaveConditions(nodes[0].parentNode!.obj.$relatedQuery(relation.name), builder) &&
      idColumns.length === relatedColumns.length &&
      idColumns.every((column, i) => column === relatedColumns[i]) &&
      joinModelClass !== null &&
      !hasStaticHook(joinModelClass, 'beforeDelete') &&
      !hasStaticHook(joinModelClass, 'afterDelete') &&
      nodes.every((node) => joinRowIds(relation, node).every(isIdValue))
    );
  }

  _createJoinRowDeleteBuilder(
    parentBuilder: QueryBuilder,
    relation: GraphRelation,
    nodes: GraphNode[],
  ): QueryBuilder {
    const query = relation
      .getJoinModelClass(parentBuilder.knex())!
      .query()
      // The `modify` of the join table gets the query.
      .childQueryOf(parentBuilder, { fork: true })
      .delete();

    for (const node of nodes) {
      node.userData.deleted = true;
    }

    // The (owner, related) pairs, not owners times related rows, which would
    // also delete the join rows of an owner and a related row of another one.
    withWhereScope(query, () => {
      query.whereInComposite(
        [
          ...relation.joinTableOwnerProp!.refs(query),
          ...relation.joinTableRelatedProp!.refs(query),
        ],
        nodes.map((node) => joinRowIds(relation, node)),
      );
    });
    withWhereScope(query, () => {
      query.modify(relation.joinTableModify);
    });

    return query;
  }

  _filterOutBelongsToOneRelationUnrelates(nodes: GraphNode[]): GraphNode[] {
    // `BelongsToOneRelation` unrelate is handled by `GraphPatch` because
    // unrelating a `BelongsToOneRelation` is just a matter of updating
    // one field of the parent node.
    return nodes.filter((node) => {
      return !(
        node.action === 'unrelate' && node.parentEdge!.relation.isObjectionBelongsToOneRelation
      );
    });
  }

  // The delete or unrelate queries, one per relation and parent.
  _createDeleteBuilders(parentBuilder: QueryBuilder, nodesTodelete: GraphNode[]): QueryBuilder[] {
    const nodesByRelation = groupBy(nodesTodelete, getRelation);
    const builders: QueryBuilder[] = [];

    nodesByRelation.forEach((nodes, relation) => {
      const nodesByParent = groupBy(nodes, getParent);

      nodesByParent.forEach((nodes, parentNode) => {
        for (const actionNodes of splitByAction(nodes)) {
          builders.push(
            this._createDeleteBuilder(parentBuilder, relation, parentNode!, actionNodes),
          );
        }
      });
    });

    return builders;
  }

  // The delete or unrelate query of rows of one relation and parent, which
  // all have the same action.
  _createDeleteBuilder(
    parentBuilder: QueryBuilder,
    relation: GraphRelation,
    parentNode: GraphNode,
    nodes: GraphNode[],
  ): QueryBuilder {
    const shouldUnrelate = nodes[0].action === 'unrelate';

    // Forked, so that the options set below stay on this query.
    const builder: QueryBuilder = (
      this.areReferenced
        ? parentNode.obj.$relatedQuery(relation.name)
        : relation.relatedModelClass.query()
    ).childQueryOf(parentBuilder, { fork: true });

    if (relation.isObjectionManyToManyRelation) {
      // The current graph was fetched through the relations, so the
      // deleted and unrelated rows are known to be related to their
      // parents. Deletes delete them by their ids only, and unrelates
      // delete the join rows by the ids of both sides. A subquery that
      // joins the join table, or reads the related table, deadlocks with
      // concurrent writes on MySQL.
      builder.internalOptions({ skipRelationFilter: true });
    }

    if (!this.areReferenced || !relation.isObjectionBelongsToOneRelation) {
      // This is useless in case of a referenced BelongsToOneRelation.
      builder.findByIds(nodes.map((node) => node.obj.$id()));
    }

    for (const node of nodes) {
      node.userData.deleted = true;
    }

    return shouldUnrelate ? builder.unrelate() : builder.delete();
  }
}

// Whether the builder of `query`, a hook or a filter can add conditions to
// `query`, a child query of `parentBuilder` that has none of its own.
function canHaveConditions(query: QueryBuilder, parentBuilder: QueryBuilder): boolean {
  query.childQueryOf(parentBuilder);

  return (
    query.$$fields.operations.length !== 0 ||
    hasHooks(query.context().onBuild) ||
    hasFiltersToApply(query)
  );
}

function hasHooks(onBuild: unknown): boolean {
  return Array.isArray(onBuild) ? onBuild.length !== 0 : !!onBuild;
}

// The rows to delete, then the rows to unrelate, when there are both. The
// options give all rows of a relation the same action, and only the markers of
// the rows mix them, see `GraphData.planActions()`.
function splitByAction(nodes: GraphNode[]): GraphNode[][] {
  const unrelateCount = nodes.reduce(
    (count, node) => (node.action === 'unrelate' ? count + 1 : count),
    0,
  );

  if (unrelateCount === 0 || unrelateCount === nodes.length) {
    return [nodes];
  }

  return [
    nodes.filter((node) => node.action !== 'unrelate'),
    nodes.filter((node) => node.action === 'unrelate'),
  ];
}

// The values of the join table columns of a node's join row: the owner's, then
// the related model's.
function joinRowIds(relation: GraphRelation, node: GraphNode): unknown[] {
  return [...relation.ownerProp.getProps(node.parentNode!.obj), ...asArray(node.obj.$id())];
}

function isIdValue(value: unknown): boolean {
  return value !== null && value !== undefined && isSimpleFilterArg(value);
}

function executeInSeries(builders: QueryBuilder[]): PromiseLike<unknown> {
  if (builders.length === 1) {
    return builders[0].execute();
  }

  return builders.reduce<PromiseLike<unknown>>(
    (promise, builder) => promise.then(() => builder.execute()),
    Promise.resolve(),
  );
}

// Whether the database allows null in the key columns of the rows of
// `relation`.
async function isNullable(
  builder: QueryBuilder,
  relation: GraphRelation,
  keyIndexes: number[],
): Promise<boolean> {
  const columnInfo = await relation.relatedModelClass.query().childQueryOf(builder).columnInfo();
  return keyIndexes.every((i) => columnInfo[relation.relatedProp.cols[i]]?.nullable);
}

function getRelation(node: GraphNode): GraphRelation {
  return node.parentEdge!.relation;
}

function getParent(node: GraphNode): GraphNode | null {
  return node.parentNode;
}

export { GraphDeleteAction };
