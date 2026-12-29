import { valuesKey } from '../../model/modelValues';
import { asArray, groupBy } from '../../utils/objectUtils';
import { readEqualTexts, similarTexts } from '../../relations/equalTexts';
import type { Key } from '../../relations/equalTexts';
import type { GraphModel, GraphNode } from './GraphData';
import type { QueryBuilder } from '../QueryBuilder';

// An id of the graph can be written in another way than the stored one and be the
// same id to the database, like a UUID in upper case, see `equalTexts.ts`. The
// graph is compared with the stored rows by the text of the ids, so such a row
// would be deleted, as one that the graph leaves out. Gives the models of `nodes`
// their ids as `rows` have them.
async function takeStoredIds(
  builder: QueryBuilder,
  nodes: GraphNode[],
  rows: GraphModel[],
): Promise<void> {
  const nodesWithTextId = rows.length === 0 ? [] : nodes.filter(hasTextId);

  if (nodesWithTextId.length === 0) {
    return;
  }

  const nodesByTable = groupBy(nodesWithTextId, (node) => node.modelClass.getTableName());
  const rowsByTable = groupBy(rows, (row) => row.constructor.getTableName());

  for (const [tableName, tableNodes] of nodesByTable) {
    const { modelClass } = tableNodes[0];
    const storedIds = new Map<Key, unknown>();

    for (const row of rowsByTable.get(tableName) ?? []) {
      storedIds.set(idKeyOf(row), row.$id());
    }

    const otherNodes = tableNodes.filter((node) => !storedIds.has(idKeyOf(node.obj)));

    if (storedIds.size === 0 || otherNodes.length === 0) {
      continue;
    }

    const pairs = similarTexts([
      ...storedIds.keys(),
      ...otherNodes.map((node) => idKeyOf(node.obj)),
    ]).filter(([a, b]) => storedIds.has(a) !== storedIds.has(b));

    if (pairs.length === 0) {
      continue;
    }

    const keyOf = await readEqualTexts(
      builder,
      { table: builder.tableNameFor(modelClass), columns: modelClass.getIdColumnArray() },
      pairs,
    );
    const storedIdsByEqualKey = new Map(
      Array.from(storedIds, ([key, id]) => [keyOf(key), id] as const),
    );

    for (const { obj } of otherNodes) {
      const storedId = storedIdsByEqualKey.get(keyOf(idKeyOf(obj)));

      if (storedId !== undefined) {
        obj.$id(storedId);
      }
    }
  }
}

// A number is written in one way only.
function hasTextId(node: GraphNode): boolean {
  return node.hasId && typeof node.obj.$id() !== 'number' && typeof idKeyOf(node.obj) === 'string';
}

function idKeyOf(obj: GraphModel): Key {
  return valuesKey(asArray(obj.$id()));
}

export { takeStoredIds };
