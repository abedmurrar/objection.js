import type { QueryBuilder } from './types';

// The methods that set what a query reads from.
const TableMethods =
  /^(from|fromRaw|into|table|with|withRaw|withRecursive|withMaterialized|withNotMaterialized)$/;

// The columns of MySQL and MariaDB that sort by a number that isn't the value
// the drivers return, with the SQL of that number: an `enum` sorts by the
// position of its value, a `set` by its bits, and a `float` is returned with
// six digits. `?? + 0` isn't for every column: MariaDB has none of a `uuid`.
// The position comes with the value, like `2 active`, see `Position`.
const PositionSql = "concat(cast(?? as unsigned), ' ', ??)";
const FloatSql = '?? + 0e0';

type NumberColumns = ReadonlyMap<string, string>;
const NoNumberColumns: NumberColumns = new Map();

// The types of the columns of a result, as mysql, mysql2 and mariadb have them.
const FLOAT_TYPE = 4;
const ENUM_OR_SET_FLAGS = 256 | 2048;

interface SelectedColumn {
  // The column in the query, maybe with the table.
  column: string;
  // The column without the table.
  name: string;
}

// The number columns of the tables that were read, for each knex configuration
// (transactions share the configuration of their knex).
const knownNumberColumns = new WeakMap<object, Map<string, NumberColumns>>();
const MAX_KNOWN_TABLES = 1000;

interface ResultColumn {
  columnType?: unknown;
  type?: unknown;
  flags?: unknown;
}

interface KnexEvents {
  on(
    event: 'query-response',
    listener: (response: unknown, query: { response?: unknown }) => void,
  ): PromiseLike<unknown>;
}

// Which of the columns of the query's table are number columns, by their names.
// Asks the database once for each table and list of columns: the drivers return
// the types with a result, and one without rows is enough. Only for MySQL and
// MariaDB.
function readNumberColumns(
  builder: QueryBuilder,
  keys: readonly SelectedColumn[],
): NumberColumns | Promise<NumberColumns> {
  if (keys.length === 0) {
    return NoNumberColumns;
  }

  const query = () =>
    builder
      .modelClass()
      .query()
      .childQueryOf(builder)
      .copyFrom(builder, TableMethods)
      .select(keys.map((key) => key.column))
      .limit(0)
      .toKnexQuery();

  const { config } = builder.knex().client;
  let tables = knownNumberColumns.get(config);

  if (tables === undefined || tables.size >= MAX_KNOWN_TABLES) {
    tables = new Map();
    knownNumberColumns.set(config, tables);
  }

  const table = builder.has(TableMethods)
    ? query().toSQL().sql
    : JSON.stringify([
        builder.$$fields.context.options.schema,
        builder.tableName(),
        keys.map((key) => key.name),
      ]);
  const known = tables.get(table);

  return known ?? askNumberColumns(query(), keys, tables, table);
}

async function askNumberColumns(
  query: KnexEvents,
  keys: readonly SelectedColumn[],
  tables: Map<string, NumberColumns>,
  table: string,
): Promise<NumberColumns> {
  let types: unknown;

  await query.on('query-response', (_, { response }) => {
    // `[rows, columns]`
    types = Array.isArray(response) ? response[1] : undefined;
  });

  const columns = new Map<string, string>();

  if (Array.isArray(types) && types.length === keys.length) {
    for (const [i, { columnType, type, flags }] of (types as ResultColumn[]).entries()) {
      if (typeof flags === 'number' && (flags & ENUM_OR_SET_FLAGS) !== 0) {
        columns.set(keys[i].name, PositionSql);
      } else if ((columnType ?? type) === FLOAT_TYPE) {
        columns.set(keys[i].name, FloatSql);
      }
    }
  }

  tables.set(table, columns);
  return columns;
}

export { FloatSql, NoNumberColumns, PositionSql, readNumberColumns };
export type { NumberColumns };
