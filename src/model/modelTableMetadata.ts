import { defineNonEnumerableProperty } from './modelUtils';
import { isPromise } from '../utils/promiseUtils';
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
      table = parentBuilder.tableNameFor(modelClass);
    } else {
      table = modelClass.getTableName();
    }
  }

  // Call tableMetadata first instead of accessing the cache directly beause
  // tableMetadata may have been overriden.
  let metadata: TableMetadata | Promise<TableMetadata> | null | undefined =
    modelClass.tableMetadata({ table });

  if (!force && metadata) {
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

  if (!force && metadata) {
    return Promise.resolve(metadata);
  } else {
    const promise = modelClass
      .query(knex)
      .childQueryOf(parentBuilder)
      .columnInfo({ table })
      .then((columnInfo: Record<string, unknown>) => {
        const metadata = {
          columns: Object.keys(columnInfo),
        };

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

export { fetchTableMetadata, tableMetadata, shareTableMetadata };
export type { TableMetadata, FetchTableMetadataOptions, TableMetadataOptions };
