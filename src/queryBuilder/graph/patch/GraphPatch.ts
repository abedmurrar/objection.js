import { GraphOperation } from '../GraphOperation';
import { GraphPatchAction } from './GraphPatchAction';
import { isRelatedFirst, slotRowsOf } from './GraphRelate';
import { isPatchedFirst } from './GraphKeyPatch';
import type { GraphData, GraphNode } from '../GraphData';

class GraphPatch extends GraphOperation {
  declare lateNodes: Set<GraphNode>;
  declare late: boolean;

  // With `late`, writes only the relates of `lateNodes`, which wait for the
  // late inserts (see `findLateInserts()`), and otherwise the others.
  constructor(
    graphData: GraphData,
    { lateNodes = new Set(), late = false }: { lateNodes?: Set<GraphNode>; late?: boolean } = {},
  ) {
    super(graphData);
    this.lateNodes = lateNodes;
    this.late = late;
  }

  createActions(): GraphPatchAction[] {
    const nodes = this.graph.nodes.filter((node) => {
      const action = node.action;
      // `GraphRelate` relates some rows first, and `GraphKeyPatch` patches
      // the rows whose keys other writes read.
      return (
        this.lateNodes.has(node) === this.late &&
        ((action === 'relate' &&
          !isRelatedFirst(node, this.graphData) &&
          !isPatchedFirst(node, this.graphData)) ||
          (action === 'patch' && !isPatchedFirst(node, this.graphData)))
      );
    });

    return splitSlotRelates(nodes, this.graphData).map(
      (nodes) => new GraphPatchAction(this.graphData, { nodes }),
    );
  }
}

// The patches run at the same time, but a relate into the slot of a
// HasOneRelation waits for the relate that moves the row in the slot to another
// owner, as the foreign key may be unique, e.g. when a person's passport moves
// to a new person and the person gets another one (dito 90869e85). Returns the
// nodes in waves that run one after another. The relates of a cycle, where
// each waits for the other, stay in the last wave and fail as before.
function splitSlotRelates(nodes: GraphNode[], graphData: GraphData): GraphNode[][] {
  // The relates that wait, and the relates that they wait for.
  let waits: Map<GraphNode, GraphNode[]> | null = null;

  for (const node of nodes) {
    const relation = node.parentEdge?.relation;

    if (
      node.action !== 'relate' ||
      !relation?.isOneToOne() ||
      !relation.isObjectionHasManyRelation
    ) {
      continue;
    }

    const currentParentNode = graphData.currentGraph.nodeForNode(node.parentNode!);

    if (!currentParentNode) {
      continue;
    }

    for (const slotRow of slotRowsOf(currentParentNode, relation)) {
      const movingNode = graphData.keptNodeForRow(slotRow);

      if (movingNode && movingNode !== node && movingNode.action === 'relate') {
        waits ??= new Map();
        const waitsFor = waits.get(node);

        if (waitsFor) {
          waitsFor.push(movingNode);
        } else {
          waits.set(node, [movingNode]);
        }
      }
    }
  }

  if (waits === null) {
    return [nodes];
  }

  const waves: GraphNode[][] = [];
  const written = new Set<GraphNode>();
  let rest = nodes;

  while (rest.length > 0) {
    const wave = rest.filter((node) =>
      (waits.get(node) ?? []).every(
        (movingNode) => written.has(movingNode) || !rest.includes(movingNode),
      ),
    );

    if (wave.length === 0) {
      waves.push(rest);
      break;
    }

    waves.push(wave);
    wave.forEach((node) => written.add(node));
    rest = rest.filter((node) => !written.has(node));
  }

  return waves;
}

export { GraphPatch };
