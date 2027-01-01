import type { Knex } from 'knex';
import { senderWithSignal } from '../transactionQueue';
import type { KnexLike } from './QueryBuilderOperationSupport';

interface CancellingClient {
  dialect?: string;
  driverName?: string;
  acquireConnection(): Promise<object>;
  releaseConnection(connection: object): Promise<unknown>;
  cancelQuery(connection: object): Promise<unknown>;
}

interface SignalledBuilder {
  $$fields: { context: { signal: AbortSignal | null }; knex(): unknown };
}

// What a query does with its connection just before it runs on it.
export type OnConnection = (connection: object) => PromiseLike<void> | void;

interface KnexQueryLike {
  client: CancellingClient;
  _connection?: object;
  connection(connection: object): unknown;
  queryContext(): unknown;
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

interface TransactionLike {
  isTransaction?: boolean;
  parentTransaction?: TransactionLike;
}

// The signals of the transactions that have one: of their own, of the
// transaction they are in, or of both. Queries only look here once a
// transaction has had a signal.
const transactionSignals = new WeakMap<TransactionLike, AbortSignal | null>();
let hasTransactionSignals = false;

// Gives every query of the transaction the signal.
function setTransactionSignal(trx: TransactionLike, signal: AbortSignal): void {
  const outer = trx.parentTransaction ? transactionSignal(trx.parentTransaction) : null;
  hasTransactionSignals = true;
  transactionSignals.set(trx, eitherSignal(outer, signal));
}

function transactionSignal(trx: TransactionLike): AbortSignal | null {
  let signal = transactionSignals.get(trx);

  if (signal === undefined) {
    signal = trx.parentTransaction ? transactionSignal(trx.parentTransaction) : null;
    transactionSignals.set(trx, signal);
  }

  return signal;
}

function eitherSignal(a: AbortSignal | null, b: AbortSignal | null): AbortSignal | null {
  if (a === null || b === null || a === b) {
    return a ?? b;
  }

  return AbortSignal.any([a, b]);
}

// The signal of a query: the one of `signal()`, of its transaction, or of both.
function signalOf(builder: SignalledBuilder): AbortSignal | null {
  const { signal } = builder.$$fields.context;

  if (!hasTransactionSignals) {
    return signal;
  }

  const knex = builder.$$fields.knex() as TransactionLike | null;
  return knex?.isTransaction ? eitherSignal(signal, transactionSignal(knex)) : signal;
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

// Settles like `promise`, or rejects with the reason of the signal if it's
// aborted first.
function unlessAborted<T>(promise: PromiseLike<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = (): void => reject(signal.reason);
    const stopListening = (): void => signal.removeEventListener('abort', abort);

    signal.addEventListener('abort', abort, { once: true });

    if (signal.aborted) {
      abort();
    }

    promise.then(
      (value) => {
        stopListening();
        resolve(value);
      },
      (error) => {
        stopListening();
        reject(error);
      },
    );
  });
}

// What a query finds out before it can be built, like the columns of a table.
// Other queries can wait for the same answer, so an abort doesn't stop the
// search, only the wait of this query. In a transaction it still waits: the
// transaction may end as soon as this query rejects, and the search with it.
function waitBeforeQuery<T>(builder: SignalledBuilder, promise: PromiseLike<T>): PromiseLike<T> {
  const signal = builder.$$fields.context.signal;
  const knex = builder.$$fields.knex() as { isTransaction?: boolean } | null;

  return signal === null || knex?.isTransaction ? promise : unlessAborted(promise, signal);
}

async function acquireConnection(client: CancellingClient, signal: AbortSignal): Promise<object> {
  const acquiring = client.acquireConnection();

  try {
    return await unlessAborted(acquiring, signal);
  } catch (err) {
    // An aborted query keeps its place in the queue of the pool, and gives the
    // connection back when its turn comes.
    acquiring.then((connection) => client.releaseConnection(connection)).catch(() => {});
    throw err;
  }
}

// Runs a knex query that an AbortSignal can stop. An aborted signal rejects
// with its reason before the query starts, also while the query waits for a
// connection, which it gets here for that. During the query, the abort cancels
// it on the server where knex can, and the query rejects with the reason once
// the server has stopped it. Elsewhere the query finishes, and then rejects
// with the reason.
//
// `onConnection` runs just before the query, with its connection.
//
// `turn` is for a query in a transaction, whose connection can run other queries.
async function runWithSignal(
  knexQuery: KnexLike,
  signal: AbortSignal,
  onConnection: OnConnection | null = null,
  turn: Turn | null = null,
): Promise<unknown> {
  signal.throwIfAborted();

  const query = knexQuery as unknown as KnexQueryLike;
  const client = query.client;

  // The connection of `connection()`, or of a transaction, whose client
  // returns the transaction's connection and doesn't release it.
  const givenConnection = query._connection;
  const connection = givenConnection ?? (await acquireConnection(client, signal));
  let cancelling: Promise<unknown> | null = null;

  const cancel = (): void => {
    cancelling = client.cancelQuery(connection).catch(() => {});
  };

  const cancellable = async (send: () => PromiseLike<unknown>): Promise<unknown> => {
    if (canCancel(client)) {
      signal.addEventListener('abort', cancel, { once: true });
    }

    try {
      return await send();
    } finally {
      signal.removeEventListener('abort', cancel);

      if (cancelling !== null) {
        await cancelling;
      }
    }
  };

  try {
    // The signal can be aborted just after the query got its connection.
    signal.throwIfAborted();

    if (givenConnection === undefined) {
      query.connection(connection);
    }

    if (onConnection !== null) {
      await onConnection(connection);
      signal.throwIfAborted();
    }

    let result: unknown;

    try {
      result = await (turn === null || givenConnection !== undefined
        ? cancellable(() => query.then())
        : runInTurn(query, turn, signal, cancellable));
    } catch (err) {
      throw signal.aborted ? signal.reason : err;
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

interface Turn {
  trx: Knex.Transaction;
  isAlone: boolean;
}

// How a query with a signal takes its turn among the queries of its transaction, or
// null when it isn't in one, or its database can't cancel.
function turnInTransaction(builder: SignalledBuilder): Turn | null {
  const knex = builder.$$fields.knex() as Knex.Transaction;

  return knex.isTransaction && canCancel(knex.client)
    ? { trx: knex, isAlone: builder.$$fields.context.signal !== null }
    : null;
}

function runInTurn(
  query: KnexQueryLike,
  { trx, isAlone }: Turn,
  signal: AbortSignal,
  cancellable: (send: () => PromiseLike<unknown>) => PromiseLike<unknown>,
): Promise<unknown> {
  const { client } = query;
  const send = senderWithSignal(trx);

  // The runner of the query keeps the client that the query has now.
  query.client = Object.create(client, {
    query: {
      value: (connection: unknown, sql: unknown) =>
        send(connection, sql, signal, isAlone, cancellable),
    },
  });

  try {
    return query.then();
  } finally {
    query.client = client;
  }
}

// Runs a knex query after `onConnection`, on the same connection.
function runOnConnection(knexQuery: KnexLike, onConnection: OnConnection): Promise<unknown> {
  return runWithSignal(knexQuery, new AbortController().signal, onConnection);
}

export {
  canCancel,
  checkSignal,
  runOnConnection,
  runWithSignal,
  setTransactionSignal,
  signalOf,
  turnInTransaction,
  waitBeforeQuery,
};
export type { CancellingClient, KnexQueryLike };
