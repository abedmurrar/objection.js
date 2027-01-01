import { GraphAction } from '../GraphAction';
import { groupBy, chunk } from '../../../utils/objectUtils';
import * as promiseUtils from '../../../utils/promiseUtils';
import { assertReturnedId } from '../../../relations/RelationOwner';
import type { GraphData, GraphEdge, GraphNode } from '../GraphData';
import type { QueryBuilder } from '../../QueryBuilder';
import type { ManyToManyRelation } from '../../../relations/manyToMany/ManyToManyRelation';
import type { RelationModel } from '../../../relations/Relation';
import type { ModelClass } from '../../QueryBuilderOperationSupport';

interface JoinRow {
  node: GraphNode;
  joinTableModelClass: ModelClass;
  joinTableObj: RelationModel;
}

class JoinRowGraphInsertAction extends GraphAction {
  declare nodes: GraphNode[];

  constructor(graphData: GraphData, { nodes }: { nodes: GraphNode[] }) {
    super(graphData);
    this.nodes = nodes;
  }

  run(builder: QueryBuilder): PromiseLike<unknown> {
    const batches = this._createInsertBatches(builder);
    const concurrency = this._getConcurrency(builder, this.nodes);

    return promiseUtils.map(batches, (batch: JoinRow[]) => this._insertBatch(builder, batch), {
      concurrency,
    });
  }

  _createInsertBatches(builder: QueryBuilder): JoinRow[][] {
    const batches: JoinRow[][] = [];
    const batchSize = this._getBatchSize(builder);
    const nodesByModel = groupBy(this.nodes, (node: GraphNode) => getJoinTableModel(builder, node));

    for (const [joinTableModelClass, nodes] of nodesByModel.entries()) {
      for (const nodeBatch of chunk(nodes, batchSize)) {
        batches.push(this._createBatch(joinTableModelClass, nodeBatch));
      }
    }

    return batches;
  }

  _createBatch(joinTableModelClass: ModelClass, nodes: GraphNode[]): JoinRow[] {
    return nodes
      .filter((node) => {
        const action = node.action;
        return action === 'insert' || action === 'relate';
      })
      .map((node) => ({
        node,
        joinTableModelClass,
        joinTableObj: this._createJoinTableObj(joinTableModelClass, node),
      }));
  }

  _createJoinTableObj(joinTableModelClass: ModelClass, node: GraphNode): RelationModel {
    const { parentEdge, parentNode } = node;
    // The nodes of this action are in many to many relations.
    const { relation } = parentEdge as GraphEdge & { relation: ManyToManyRelation };

    this._resolveReferences(node);

    if (parentNode!.action === 'insert') {
      assertReturnedId(parentNode!.obj, relation.ownerProp, relation);
    }

    if (node.action === 'insert') {
      assertReturnedId(node.obj, relation.relatedProp, relation);
    }

    return joinTableModelClass.fromJson(
      relation.createJoinModel(relation.ownerProp.getProps(parentNode!.obj), node.obj),
    );
  }

  async _insertBatch(parentBuilder: QueryBuilder, batch: JoinRow[]): Promise<unknown> {
    await this._beforeInsert(parentBuilder, batch);
    return this._insert(parentBuilder, batch);
  }

  // Only returns a promise when a hook does.
  _beforeInsert(parentBuilder: QueryBuilder, batch: JoinRow[]): unknown {
    return promiseUtils.mapAfterAllReturn(
      batch,
      ({ node, joinTableObj }) => {
        if (node.parentEdge) {
          return (node.parentEdge.relation as ManyToManyRelation).joinTableBeforeInsert(
            joinTableObj,
            parentBuilder.context(),
          );
        } else {
          return null;
        }
      },
      null,
    );
  }

  _insert(parentBuilder: QueryBuilder, batch: JoinRow[]): QueryBuilder | void {
    if (batch.length > 0) {
      return batch[0].joinTableModelClass
        .query()
        .childQueryOf(parentBuilder)
        .insert(batch.map((it) => it.joinTableObj));
    }
  }
}

function getJoinTableModel(builder: QueryBuilder, node: GraphNode): ModelClass {
  // A many to many relation always has a join model class. `getJoinModelClass()`
  // also gets the missing knex as null if the builder has none.
  return node.parentEdge!.relation.getJoinModelClass(builder.$$fields.knex()!) as ModelClass;
}

export { JoinRowGraphInsertAction };
