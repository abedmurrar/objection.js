import { GraphOperation } from '../GraphOperation';
import { GraphPatchAction } from './GraphPatchAction';
import { isRelatedFirst } from './GraphRelate';

class GraphPatch extends GraphOperation {
  createActions(): GraphPatchAction[] {
    return [
      new GraphPatchAction(this.graphData, {
        nodes: this.graph.nodes.filter((node) => {
          const action = this.graphData.actions.get(node);
          // `GraphRelate` relates some rows first.
          return (
            (action === 'relate' && !isRelatedFirst(node, this.graphData)) || action === 'patch'
          );
        }),
      }),
    ];
  }
}

export { GraphPatch };
