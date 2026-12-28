import { isPostgres, isMySql, isSqlite } from '../../utils/knexUtils';
import type { GraphData, GraphNode } from './GraphData';
import type { QueryBuilder } from '../QueryBuilder';
import type { Operation } from '../QueryBuilderOperationSupport';
import type { ObjectionToKnexConvertingOperation } from '../operations/ObjectionToKnexConvertingOperation';

const POSTGRES_MAX_INSERT_BATCH_SIZE = 100;
// MySQL inserts of several rows return the ids of all of them, see
// `InsertOperation.prepareMySqlBatchInsert()`.
const MYSQL_MAX_INSERT_BATCH_SIZE = 100;
// SQLite inserts return their rows with `returning`, and rows with different
// columns are inserted in statements of their own, see
// `InsertOperation.onAfterBuild()`. knex writes the rows as `select ... union
// all`, and SQLite takes at most 500 of them by default. 200 people with 5 pets
// each took 10 ms instead of 66 ms in memory, and 16 ms instead of 72 ms in a
// file.
const SQLITE_MAX_INSERT_BATCH_SIZE = 100;
const MAX_CONCURRENCY = 100;

class GraphAction {
  declare graphData: GraphData;

  constructor(graphData: GraphData) {
    this.graphData = graphData;
  }

  static get ReturningAllSelector(): (op: Operation) => boolean {
    return (op) => {
      // Only select `returning('*')` operation.
      return (
        op.name === 'returning' && (op as ObjectionToKnexConvertingOperation).args!.includes('*')
      );
    };
  }

  static getConcurrency(builder: QueryBuilder, nodes: GraphNode[]): number {
    return nodes.reduce((minConcurrency, node) => {
      return Math.min(minConcurrency, node.modelClass.getConcurrency(builder.unsafeKnex()));
    }, MAX_CONCURRENCY);
  }

  get graph(): GraphData['graph'] {
    return this.graphData.graph;
  }

  get currentGraph(): GraphData['currentGraph'] {
    return this.graphData.currentGraph;
  }

  get graphOptions(): GraphData['graphOptions'] {
    return this.graphData.graphOptions;
  }

  run(builder: QueryBuilder): PromiseLike<unknown> | null {
    return null;
  }

  // How many queries that write run at the same time. On MySQL and MariaDB it's one
  // in a transaction, whatever the model says: a deadlock rolls back the whole
  // transaction, and the queries that were sent behind the one that failed then run
  // outside of it. On MySQL, and on newer versions of MariaDB, the `ROLLBACK` after
  // it doesn't undo them.
  _getConcurrency(builder: QueryBuilder, nodes: GraphNode[]): number {
    const knex = builder.unsafeKnex();

    if (isMySql(knex) && (knex as { isTransaction?: boolean }).isTransaction) {
      return 1;
    }

    return GraphAction.getConcurrency(builder, nodes);
  }

  // The `insertBatchSize` option, or else 100 rows on the databases whose graph
  // inserts are batched by default: all but MSSQL and Oracle.
  _getBatchSize(builder: QueryBuilder): number {
    const batchSize = this.graphOptions.insertBatchSize();

    if (batchSize !== undefined) {
      return batchSize;
    }

    const knex = builder.unsafeKnex();

    if (isPostgres(knex)) {
      return POSTGRES_MAX_INSERT_BATCH_SIZE;
    } else if (isMySql(knex)) {
      return MYSQL_MAX_INSERT_BATCH_SIZE;
    } else if (isSqlite(knex)) {
      return SQLITE_MAX_INSERT_BATCH_SIZE;
    } else {
      return 1;
    }
  }

  _resolveReferences(node: GraphNode): void {
    if (node.isReference) {
      this._resolveReference(node);
    }
  }

  _resolveReference(node: GraphNode): void {
    const refNode = node.referencedNode!;

    for (const prop of Object.keys(refNode.obj)) {
      if (!Object.hasOwn(node.obj, prop)) {
        node.obj[prop] = refNode.obj[prop];
      }
    }
  }
}

export { GraphAction };
