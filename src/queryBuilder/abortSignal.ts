import type { KnexLike } from './QueryBuilderOperationSupport';

interface CancellingClient {
  dialect?: string;
  driverName?: string;
  acquireConnection(): Promise<object>;
  releaseConnection(connection: object): Promise<unknown>;
  cancelQuery(connection: object): Promise<unknown>;
}

interface KnexQueryLike {
  client: CancellingClient;
  _connection?: object;
  connection(connection: object): unknown;
  then(): Promise<unknown>;
}

// What the pool reads to destroy a connection instead of lending it again,
// with the text that knex logs when it does.
const DISPOSED_BY_ABORT =
  'objection cancelled a query on this connection because its AbortSignal was aborted';

function checkSignal(signal: unknown): AbortSignal {
  if (!(signal instanceof AbortSignal)) {
    throw new TypeError('signal() expects an AbortSignal');
  }

  return signal;
}

// knex cancels a running query with `KILL QUERY` on MySQL and MariaDB, and
// with `pg_cancel_backend()` on PostgreSQL with the `pg` driver. Its other
// clients throw, or would send that to servers that don't have it.
function canCancel(client: CancellingClient): boolean {
  const dialect = client.dialect;

  return (
    dialect === 'mysql' ||
    dialect === 'mysql2' ||
    (dialect === 'postgresql' && client.driverName === 'pg')
  );
}

// Runs a knex query that an AbortSignal can stop. An aborted signal rejects
// with its reason before the query starts. During the query, the abort
// cancels it on the server where knex can, on the connection that the query
// gets here, and the query rejects with the reason once the server has
// stopped it. Elsewhere the query finishes, and then rejects with the reason.
async function runWithSignal(knexQuery: KnexLike, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted();

  const query = knexQuery as unknown as KnexQueryLike;
  const client = query.client;

  if (!canCancel(client)) {
    const result = await query.then();
    signal.throwIfAborted();
    return result;
  }

  // The connection of `connection()`, or of a transaction, whose client
  // returns the transaction's connection and doesn't release it.
  const givenConnection = query._connection;
  const connection = givenConnection ?? (await client.acquireConnection());
  let cancelling: Promise<unknown> | null = null;

  const cancel = (): void => {
    cancelling = client.cancelQuery(connection).catch(() => {});
  };

  try {
    // The signal can be aborted while the query waits for a connection.
    signal.throwIfAborted();

    if (givenConnection === undefined) {
      query.connection(connection);
    }

    signal.addEventListener('abort', cancel, { once: true });
    let result: unknown;

    try {
      result = await query.then();
    } catch (err) {
      throw signal.aborted ? signal.reason : err;
    } finally {
      signal.removeEventListener('abort', cancel);

      if (cancelling !== null) {
        await cancelling;
      }
    }

    signal.throwIfAborted();
    return result;
  } finally {
    if (givenConnection === undefined) {
      // A cancel that reaches the server after the query has ended could stop
      // the next query of the connection, so the pool doesn't lend it again.
      if (cancelling !== null) {
        (connection as { __knex__disposed?: string }).__knex__disposed = DISPOSED_BY_ABORT;
      }

      await client.releaseConnection(connection);
    }
  }
}

export { checkSignal, runWithSignal };
