import { defineNonEnumerableProperty } from './modelUtils';
import { isPromise } from '../utils/promiseUtils';
import { invisibleMySqlColumns } from '../utils/knexUtils';
import { tableOfColumns } from '../queryBuilder/withNames';
import type { Knex } from 'knex';
import type { ModelClass } from './Model';
import type { QueryBuilder } from '../queryBuilder/QueryBuilder';

const TABLE_METADATA = '$$tableMetadata';

// The class whose cache of table metadata a class bound with `bindKnex()`
// uses: the class it's bound from, so that metadata that one of them fetches
// is found by the others. Kept here instead of in a property of each bound
// class, as every transaction binds new classes.
const metadataOwners = new WeakMap<ModelClass, ModelClass>();

function shareTableMetadata(BoundModelClass: ModelClass, modelClass: ModelClass): void {
  metadataOwners.set(BoundModelClass, metadataOwnerOf(modelClass));
}

function metadataOwnerOf(modelClass: ModelClass): ModelClass {
  return metadataOwners.get(modelClass) ?? modelClass;
}

interface TableMetadata {
  columns: string[];
}

// The metadata with a column that the table doesn't have anymore, which the next
// query that needs them looks up again. Until then, `tableMetadata()` returns
// the old ones: `toKnexQuery()` needs some.
const outdated = new WeakSet<object>();

interface FetchTableMetadataOptions {
  parentBuilder?: QueryBuilder | null;
  knex?: Knex | null;
  force?: boolean;
  table?: string | null;
}

interface TableMetadataOptions {
  table?: string;
}

function fetchTableMetadata(
  modelClass: ModelClass,
  {
    parentBuilder = null,
    knex = null,
    force = false,
    table = null,
  }: FetchTableMetadataOptions = {},
): Promise<TableMetadata> {
  // The table isn't necessarily same as `modelClass.getTableName()` for example if
  // a view is queried instead.
  if (!table) {
    if (parentBuilder) {
      table = tableOfColumns(parentBuilder, modelClass);
    } else {
      table = modelClass.getTableName();
    }
  }

  // Call tableMetadata first instead of accessing the cache directly beause
  // tableMetadata may have been overriden.
  let metadata: TableMetadata | Promise<TableMetadata> | null | undefined =
    modelClass.tableMetadata({ table });

  if (!force && metadata && !outdated.has(metadata)) {
    return Promise.resolve(metadata);
  }

  // Memoize metadata but only for modelClass (and the classes bound from it).
  // The `Object.hasOwn` check will fail for subclasses and the value gets
  // recreated.
  const owner = metadataOwnerOf(modelClass);

  if (!Object.hasOwn(owner, TABLE_METADATA)) {
    defineNonEnumerableProperty(owner, TABLE_METADATA, new Map());
  }

  const cache = owner[TABLE_METADATA];

  // The cache needs to be checked in addition to calling tableMetadata
  // because the cache may contain a temporary promise in which case
  // tableMetadata returns null.
  metadata = cache.get(table);

  if (!force && isPromise(metadata)) {
    // Another query is looking them up, maybe in a transaction that has ended
    // or failed. Its error isn't the one of this query, which looks again.
    return (metadata as Promise<TableMetadata>).catch(() =>
      fetchTableMetadata(modelClass, { parentBuilder, knex, table }),
    );
  } else if (!force && metadata && !outdated.has(metadata)) {
    return Promise.resolve(metadata);
  } else {
    const builder = modelClass.query(knex).childQueryOf(parentBuilder);
    const promise = builder
      .columnInfo({ table })
      .then(async (columnInfo: Record<string, unknown>) => {
        const metadata = {
          columns: await visibleColumns(builder, table!, Object.keys(columnInfo)),
        };

        // The table doesn't exist, and a migration may create it later. This query reads
        // the empty list, and the next one looks again.
        if (metadata.columns.length === 0) {
          outdated.add(metadata);
        }

        cache.set(table, metadata);
        return metadata;
      })
      .catch((err: unknown) => {
        cache.delete(table);
        throw err;
      });

    cache.set(table, promise);
    return promise;
  }
}

type MySqlKnex = Parameters<typeof invisibleMySqlColumns>[0];

// The columns of `columnInfo()` without the INVISIBLE ones of MySQL and
// MariaDB, which `select *` leaves out. The names of `columnInfo()` went
// through the `postProcessResponse` of the knex config, so each is compared
// by its name in the database, which the config's `wrapIdentifier` gives.
async function visibleColumns(
  builder: QueryBuilder,
  table: string,
  columns: string[],
): Promise<string[]> {
  const knex = builder.knex() as unknown as MySqlKnex;
  const invisible = await invisibleMySqlColumns(knex, table.split('.').at(-1)!);

  if (invisible.size === 0) {
    return columns;
  }

  return columns.filter((column) => !invisible.has(databaseName(knex, column)));
}

function databaseName(knex: MySqlKnex, column: string): string {
  const client = knex.client!;
  return client.customWrapIdentifier
    ? client.customWrapIdentifier(column, (value) => value)
    : column;
}

// Called when a query that selected the columns of the metadata failed. If the
// table doesn't have one of them anymore, because a migration dropped or renamed
// it, the next query looks them up again. Not for a column that isn't one of
// them, like a wrong one in `where()`, which would fail again.
function checkTableMetadata(modelClass: ModelClass, builder: QueryBuilder, error: unknown): void {
  const message = unknownColumnMessage(error);

  if (message === null) {
    return;
  }

  // Not `modelClass.tableMetadata()`, which can be the app's own.
  const metadata = tableMetadata(modelClass, { table: tableOfColumns(builder, modelClass) });
  const knex = builder.knex() as unknown as MySqlKnex;

  if (metadata?.columns.some((column) => message.includes(databaseName(knex, column)))) {
    outdated.add(metadata);
  }
}

// The message of the database for a column that doesn't exist, which has its
// name, or `null` for any other error.
function unknownColumnMessage(error: unknown): string | null {
  const { nativeError = error } = Object(error) as { nativeError?: unknown };
  const { errno, code, message, sqlMessage } = Object(nativeError) as Record<string, unknown>;
  // Without the SQL, which names the columns too. The MySQL and MariaDB drivers
  // have the message of the server in `sqlMessage`. For the others, knex puts the
  // SQL before it: `select ... - no such column: a`.
  const text = String(sqlMessage ?? String(message).split(' - ').at(-1));

  // MySQL and MariaDB, PostgreSQL, and SQLite.
  return errno === 1054 || code === '42703' || text.includes('no such column') ? text : null;
}

function tableMetadata(
  modelClass: ModelClass,
  { table }: TableMetadataOptions = {},
): TableMetadata | null | undefined {
  const owner = metadataOwnerOf(modelClass);

  if (Object.hasOwn(owner, TABLE_METADATA)) {
    const metadata = owner[TABLE_METADATA].get(table || modelClass.getTableName());

    if (isPromise(metadata)) {
      return null;
    } else {
      return metadata as TableMetadata | undefined;
    }
  } else {
    return null;
  }
}

export { fetchTableMetadata, tableMetadata, shareTableMetadata, checkTableMetadata, databaseName };
export type { TableMetadata, FetchTableMetadataOptions, TableMetadataOptions };
