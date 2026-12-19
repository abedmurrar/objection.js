import { GraphOperation } from '../GraphOperation';
import { GraphPatchAction } from './GraphPatchAction';
import { isRelatedFirst } from './GraphRelate';
import { isPatchedFirst } from './GraphKeyPatch';

class GraphPatch extends GraphOperation {
  createActions(): GraphPatchAction[] {
    return [
      new GraphPatchAction(this.graphData, {
        nodes: this.graph.nodes.filter((node) => {
          const action = node.action;
          // `GraphRelate` relates some rows first, and `GraphKeyPatch` patches
          // the rows whose keys other writes read.
          return (
            (action === 'relate' && !isRelatedFirst(node, this.graphData)) ||
            (action === 'patch' && !isPatchedFirst(node, this.graphData))
          );
        }),
      }),
    ];
  }
}

export { GraphPatch };
