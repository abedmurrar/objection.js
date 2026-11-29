import { GraphOperation } from '../GraphOperation';
import { GraphDeleteAction } from './GraphDeleteAction';
import type { GraphData } from '../GraphData';

// The rows of BelongsToOneRelations are referenced by their owners, and are
// deleted after `GraphPatch` points the owners to new rows or to null, like
// `unrelate()`: deleting them first deleted the owners too with
// `ON DELETE CASCADE`, and failed with other foreign keys (#212). All other
// rows reference their owners, and are deleted before the inserts, which may
// need their unique keys.
class GraphDelete extends GraphOperation {
  declare belongsToOne: boolean;

  constructor(graphData: GraphData, { belongsToOne }: { belongsToOne: boolean }) {
    super(graphData);
    this.belongsToOne = belongsToOne;
  }

  createActions(): GraphDeleteAction[] {
    return [
      new GraphDeleteAction(this.graphData, {
        nodes: this.currentGraph.nodes.filter(
          (currentNode) =>
            this.graphData.actions.get(currentNode) !== 'keep' &&
            !!currentNode.parentEdge?.relation.isObjectionBelongsToOneRelation ===
              this.belongsToOne,
        ),
        areReferenced: !this.belongsToOne,
      }),
    ];
  }
}

export { GraphDelete };
