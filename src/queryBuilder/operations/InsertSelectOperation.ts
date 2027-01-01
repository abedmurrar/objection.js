import { ObjectionToKnexConvertingOperation } from './ObjectionToKnexConvertingOperation';
import { RawBuilder } from '../RawBuilder';
import { isKnexQueryBuilder, isKnexRaw } from '../../utils/knexUtils';
import type { KnexBuilder, QueryBuilder } from './types';

// The methods that set the table of a query.
const FromMethods = /^(from|fromRaw|into|table)$/;

// The query of a driver's response that knex passes to its `query-response`
// event, where the drivers leave the number of rows that a statement wrote.
interface KnexQueryResponse {
  response?: unknown;
  context?: { changes?: unknown };
}

// `insertSelect(columns, query)`: `insert into table (columns) select ...`,
// the rows of a query inserted in one statement. It runs no hooks and no
// validation, and its result is the number of inserted rows.
class InsertSelectOperation extends ObjectionToKnexConvertingOperation {
  // The number of rows that the statement inserted, read when it has run.
  declare insertedRows: number | undefined;

  onAdd(builder: QueryBuilder, args: ArrayLike<unknown>): boolean {
    const [columns, query] = Array.from(args);

    if (
      !Array.isArray(columns) ||
      columns.length === 0 ||
      !columns.every((column) => typeof column === 'string' && column !== '')
    ) {
      throw new Error(
        "insertSelect() takes the columns to insert into as an array of their names, like insertSelect(['title', 'releaseYear'], query).",
      );
    }

    if (!isSelectQuery(query)) {
      throw new Error(
        'insertSelect() takes the query of the rows to insert as its second argument: a query builder, a knex query builder or a raw().',
      );
    }

    this.insertedRows = undefined;
    return super.onAdd(builder, args);
  }

  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    // The column list is a part of the table: `from()`, `table()` and `into()`
    // would replace it, and the rows would be inserted by the order of the
    // table's columns instead.
    if (builder.has(FromMethods)) {
      throw new Error(
        `insertSelect() inserts into the table of ${builder.$$fields.modelClass.name}, and can't have from(), table() or into(). Use tableName() for another table.`,
      );
    }

    const [columns, query] = this.getKnexArgs(builder);
    const knex = builder.knex();

    // knex returns the id of the first inserted row on MySQL and SQLite, not
    // the number of rows.
    (knexBuilder as unknown as KnexEvents).on('query-response', (_response, query) => {
      this.insertedRows = insertedRowCount(query);
    });

    return knexBuilder.table(knex.raw('?? (??)', [builder.tableName(), columns])).insert(query);
  }

  onRawResult(_builder: QueryBuilder, _result: unknown): unknown {
    return this.insertedRows;
  }

  clone(): this {
    const clone = super.clone();
    clone.insertedRows = undefined;
    return clone;
  }
}

interface KnexEvents {
  on(
    event: 'query-response',
    listener: (response: unknown, query: KnexQueryResponse) => void,
  ): void;
}

function isSelectQuery(query: unknown): boolean {
  return (
    (query as { isObjectionQueryBuilder?: boolean } | null)?.isObjectionQueryBuilder === true ||
    isKnexQueryBuilder(query) ||
    query instanceof RawBuilder ||
    isKnexRaw(query) === true
  );
}

// The number of rows of an insert, where the drivers of the databases that
// this fork tests leave it. knex for SQL Server keeps no count.
function insertedRowCount(query: KnexQueryResponse): number | undefined {
  const { response, context } = query;

  // sqlite3 and better-sqlite3.
  if (typeof context?.changes === 'number') {
    return context.changes;
  }

  // pg: the `Result`.
  if (typeof (response as { rowCount?: unknown } | null)?.rowCount === 'number') {
    return (response as { rowCount: number }).rowCount;
  }

  // mysql and mysql2: `[result, fields]`, where the result has `affectedRows`.
  if (Array.isArray(response)) {
    const affectedRows = (response[0] as { affectedRows?: unknown } | null)?.affectedRows;

    if (typeof affectedRows === 'number') {
      return affectedRows;
    }
  }

  return undefined;
}

export { InsertSelectOperation };
