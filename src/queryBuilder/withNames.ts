import { getTableName } from './QueryFields';
import type { QueryBuilderOperation } from './operations/QueryBuilderOperation';
import type { QueryBuilderOperationSupport } from './QueryBuilderOperationSupport';

type Query = QueryBuilderOperationSupport;
type TableSource = Parameters<Query['tableNameFor']>[0];

// Whether `name` is the name of a `with()` of `query` or of a query around it.
function isNameOfWith(query: Query | null, name: string): boolean {
  for (let it = query; it !== null; it = it.parentQuery()) {
    const found = it.findOperation(
      (op: QueryBuilderOperation) =>
        WITH.test(op.name as string) && (op as { args?: unknown[] }).args?.[0] === name,
    );

    if (found !== null) {
      return true;
    }
  }

  return false;
}

const WITH = /^with(Wrapped|Recursive|Materialized|NotMaterialized)?$/;

// The tables that the queries of the relations of `query` read instead of those of
// their models. `from('some_view')` reads the view for all queries of the model. The
// name of a `with()` exists in `query` only, and has just the rows that it selects.
function tableMapOfRelations(
  query: Query,
  tableMap: Map<string, string>,
): Map<string, string> | null {
  const tables = Array.from(tableMap).filter(([, name]) => !isNameOfWith(query, name));
  return tables.length === tableMap.size ? tableMap : tables.length === 0 ? null : new Map(tables);
}

// The table with the columns of the model in `query`: the database knows none of the
// name of a `with()`.
function tableOfColumns(query: Query, modelClass: TableSource): string {
  const name = query.tableNameFor(modelClass);
  const table = getTableName(modelClass);
  return name !== table && isNameOfWith(query, name) ? table : name;
}

export { tableMapOfRelations, tableOfColumns };
