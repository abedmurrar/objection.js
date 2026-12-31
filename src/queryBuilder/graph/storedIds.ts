import { valuesKey } from '../../model/modelValues';
import { asArray, groupBy } from '../../utils/objectUtils';
import { isDateText, isMoment, readStoredKeys, simplify } from '../../relations/equalTexts';
import type { Key } from '../../relations/equalTexts';
import type { GraphModel, GraphNode } from './GraphData';
import type { QueryBuilder } from '../QueryBuilder';

// An id of the graph can be written in another way than the stored one and be the
// same id to the database: a UUID in upper case, see `equalTexts.ts`, or without its
// dashes, which the `uuid` type of PostgreSQL and MariaDB takes, `'01'`, or
// `'2026-01-02'` for a date, which the drivers return as a `Date`. The graph is
// compared with the stored rows by the text of the ids, so such a row would be
// deleted, as one that the graph leaves out. Gives the models of `nodes` and
// their `rows` the same ids.
async function takeStoredIds(
  builder: QueryBuilder,
  nodes: GraphNode[],
  rows: GraphModel[],
): Promise<void> {
  const nodesToCheck = rows.length === 0 ? [] : nodes.filter(canHaveOtherSpellings);

  if (nodesToCheck.length === 0) {
    return;
  }

  const nodesByTable = groupBy(nodesToCheck, (node) => node.modelClass.getTableName());
  const rowsByTable = groupBy(rows, (row) => row.constructor.getTableName());

  for (const [tableName, tableNodes] of nodesByTable) {
    const rowsByKey = groupBy(rowsByTable.get(tableName) ?? [], idKeyOf);
    const others = tableNodes.filter((node) => !rowsByKey.has(idKeyOf(node.obj)));

    if (rowsByKey.size === 0 || others.length === 0) {
      continue;
    }

    const storedRows = Array.from(rowsByKey.values(), ([row]) => row);
    const simplifiedIds = new Set(storedRows.map((row) => simplifiedId(idOf(row))));
    const similar = others
      .map(({ obj }) => ({ obj, id: withDates(idOf(obj), storedRows[0]) }))
      .filter(({ id }) => simplifiedIds.has(simplifiedId(id)));
    const toRead = similar.filter(({ id }) => !rowsByKey.has(valuesKey(id)));
    const { modelClass } = tableNodes[0];
    const readKeys = await readStoredKeys(
      builder,
      { table: builder.tableNameFor(modelClass), columns: modelClass.getIdColumnArray() },
      toRead.map(({ id }) => id),
    );
    const keysInGraph = new Set<Key>(tableNodes.map((node) => idKeyOf(node.obj)));

    for (const { obj, id } of similar) {
      const key = readKeys.get(id) ?? valuesKey(id);
      const sameRows = rowsByKey.get(key);

      if (sameRows === undefined) {
        continue;
      }

      // A `Date` can be less exact than the text: it has no microseconds, and
      // midnight doesn't exist on each day in each time zone. So the queries use
      // the text, unless another model of the graph has the `Date`.
      if (hasDate(idOf(sameRows[0])) && !hasDate(id) && !keysInGraph.has(key)) {
        sameRows.forEach((row) => row.$id(obj.$id()));
      } else {
        obj.$id(sameRows[0].$id());
      }

      keysInGraph.add(key);
    }
  }
}

// A number is written in one way only.
function canHaveOtherSpellings(node: GraphNode): boolean {
  return node.hasId && typeof node.obj.$id() !== 'number';
}

// The same text for the models whose ids can be the same to the database.
function similarRowKey(obj: GraphModel): string {
  return `${obj.constructor.getTableName()}:${simplifiedId(idOf(obj))}`;
}

// `id` with a `Date` for a text with a time zone, where the id of `row` has one.
function withDates(id: unknown[], row: GraphModel): unknown[] {
  return idOf(row).map((stored, i) => {
    const value = id[i];

    return stored instanceof Date && isMoment(value) ? new Date(value) : value;
  });
}

// Ids that can be the same to the database have the same text here. Others can
// too: the database has the last word.
function simplifiedId(id: unknown[]): string {
  return JSON.stringify(id.map(simplifiedValue));
}

const Uuid = /^[0-9a-f]{32}$/i;

function simplifiedValue(value: unknown): string {
  if (value instanceof Date) {
    return 'date';
  }

  if (typeof value !== 'string') {
    return typeof value === 'object' ? String(valuesKey([value])) : String(Number(value));
  }

  // Before the numbers, as it can have digits only.
  const uuid = value.replace(/[-{}]/g, '');

  if (Uuid.test(uuid)) {
    return uuid.toUpperCase();
  }

  if (value.trim() !== '' && !Number.isNaN(Number(value))) {
    return String(Number(value));
  }

  return isDateText(value) ? 'date' : simplify(value);
}

function hasDate(id: unknown[]): boolean {
  return id.some((value) => value instanceof Date);
}

function idOf(obj: GraphModel): unknown[] {
  return asArray(obj.$id());
}

function idKeyOf(obj: GraphModel): Key {
  return valuesKey(idOf(obj));
}

export { canHaveOtherSpellings, similarRowKey, takeStoredIds };
