import type { Knex } from 'knex';
import { valuesKey } from '../../model/modelValues';
import { asArray, chunk, groupBy } from '../../utils/objectUtils';
import { simplify } from '../../relations/equalTexts';
import type { Key } from '../../relations/equalTexts';
import type { ModelClass } from '../QueryBuilderOperationSupport';
import type { GraphModel, GraphNode } from './GraphData';
import type { QueryBuilder } from '../QueryBuilder';

const IDS_PER_QUERY = 200;
const DateText = /^\d{4}-\d\d?-\d\d?/;
const TimeZoneAtEnd = /\d\d:\d\d.*(?:Z|[+-]\d\d(?::?\d\d)?)$/i;

// An id of the graph can be written in another way than the stored one and be the
// same id to the database: a UUID in upper case, see `equalTexts.ts`, `'01'`, or
// `'2026-01-02'` for a date, which the drivers return as a `Date`. The graph is
// compared with the stored rows by the text of the ids, so such a row would be
// deleted, as one that the graph leaves out. Gives the models of `nodes` and
// their `rows` the same ids.
async function takeStoredIds(
  builder: QueryBuilder,
  nodes: GraphNode[],
  rows: GraphModel[],
): Promise<void> {
  // A number is written in one way only.
  const nodesToCheck =
    rows.length === 0
      ? []
      : nodes.filter((node) => node.hasId && typeof node.obj.$id() !== 'number');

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
      .map(({ obj, modelClass }) => ({ obj, modelClass, id: withDates(idOf(obj), storedRows[0]) }))
      .filter(({ id }) => simplifiedIds.has(simplifiedId(id)));
    const toRead = similar.filter(({ id }) => !rowsByKey.has(valuesKey(id)));
    const readKeys = await readStoredKeys(builder, toRead);
    const keysInGraph = new Set<Key>(tableNodes.map((node) => idKeyOf(node.obj)));

    for (const { obj, id } of similar) {
      const key = readKeys.get(obj) ?? valuesKey(id);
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

// `id` with a `Date` for a text with a time zone, like `'2026-01-02T03:04:05Z'`,
// where the id of `row` has one. Such a text is the same moment everywhere, and
// a database can take it as another one: PostgreSQL ignores the time zone for a
// `date` column, and the text of midnight at +02:00 is on the day before.
function withDates(id: unknown[], row: GraphModel): unknown[] {
  return idOf(row).map((stored, i) => {
    const value = id[i];

    return stored instanceof Date && isDateText(value) && TimeZoneAtEnd.test(value)
      ? new Date(value)
      : value;
  });
}

// The keys of the stored ids that the database finds by the ids of `models`, as
// the driver returns them. A model without a row has none.
async function readStoredKeys(
  builder: QueryBuilder,
  models: { obj: GraphModel; modelClass: ModelClass; id: unknown[] }[],
): Promise<Map<GraphModel, Key>> {
  const keys = new Map<GraphModel, Key>();

  if (models.length === 0) {
    return keys;
  }

  const knex = builder.knex();
  const [{ modelClass }] = models;
  const table = builder.tableNameFor(modelClass);
  const columns = modelClass.getIdColumnArray();
  const { schema } = builder.internalOptions();

  for (const batch of chunk(models, IDS_PER_QUERY)) {
    const selects = batch.flatMap(({ id }, i) =>
      columns.map((column, j) => {
        const query = knex.queryBuilder().select(column).from(table).limit(1);

        columns.forEach((idColumn, k) => query.where(idColumn, id[k] as Knex.Value));

        if (schema) {
          query.withSchema(schema);
        }

        return query.as(`id${i}x${j}`);
      }),
    );
    const [row] = asArray(await knex.queryBuilder().select(selects)) as Record<string, unknown>[];

    chunk(Object.values(row), columns.length).forEach((id, i) => {
      if (!id.includes(null)) {
        keys.set(batch[i].obj, valuesKey(id));
      }
    });
  }

  return keys;
}

// Ids that can be the same to the database have the same text here. Others can
// too: the database has the last word.
function simplifiedId(id: unknown[]): string {
  return JSON.stringify(id.map(simplifiedValue));
}

function simplifiedValue(value: unknown): string {
  if (value instanceof Date) {
    return 'date';
  }

  if (typeof value !== 'string') {
    return typeof value === 'object' ? String(valuesKey([value])) : String(Number(value));
  }

  if (value.trim() !== '' && !Number.isNaN(Number(value))) {
    return String(Number(value));
  }

  return isDateText(value) ? 'date' : simplify(value);
}

function isDateText(value: unknown): value is string {
  return typeof value === 'string' && DateText.test(value) && !Number.isNaN(Date.parse(value));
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

export { takeStoredIds };
