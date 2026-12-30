import type { Transform } from 'node:stream';
import type { Knex } from 'knex';
import { warnIfStuck } from './queryBuilder/heldConnections';
import { rejectRolledBackCommit } from './transactionCommit';
import { isMySql, isPostgres, usesPipelineMode } from './utils/knexUtils';

// The writes of a transaction on MySQL and MariaDB, sent one at a time, and nothing
// after an error that ended the transaction. The queries of one on PostgreSQL, sent one
// at a time too. And on both, a query with an AbortSignal of its own, sent while no
// other one runs.
//
// A transaction has one connection. The drivers take several queries for it, and
// send them behind each other. But a deadlock rolls back the whole transaction, and
// the server then runs the queries behind the one that failed outside of it. MySQL
// 8.4 and MariaDB 13 keep what those write, even after the `ROLLBACK` of knex, so a
// transaction that ran again after a deadlock wrote some of its rows twice. And when
// the code caught the deadlock, the commit succeeded without the rows from before it.
//
// So a write waits here until the queries before it have been answered. Reads only
// wait behind a write that waits, as the queries keep their order. After a deadlock,
// every query fails without being sent, and so does the commit.
//
// The `ROLLBACK` of the transaction doesn't wait, and what still waits then is never
// sent. knex waits 5 seconds for the `ROLLBACK`, and then gives the connection back to
// the pool: what was sent after that would be part of another transaction.
//
// pg sends the queries of a connection one at a time itself, but version 8 warns when
// one has to wait, and version 9 will reject it. Its pipeline mode takes several.
//
// A cancel stops whatever the connection runs. So a query that can be cancelled waits
// for the queries before it, and the ones after it wait for its end.

type Method = (this: unknown, ...args: unknown[]) => PromiseLike<unknown>;

interface TransactionClient {
  // Of the connection and the query.
  query: Method;
  // Of the connection, the query, the stream for its rows and the options.
  stream: Method;
}

// When a query is sent: behind the ones that run, after them, or after them and with
// no other one until it has ended.
type Turn = 'behind' | 'after' | 'alone';

interface WaitingQuery {
  turn: Turn;
  start: () => void;
  reject: (error: Error) => void;
}

// A transaction shares its queue with the transactions in it, which are savepoints on
// the same connection.
interface TransactionQueue {
  running: number;
  // Whether the query that runs is alone.
  isTaken: boolean;
  waiting: WaitingQuery[];
  // The error after which the server rolled back the whole transaction.
  endedBy: { code: string } | null;
}

// Sends a query that its signal can stop. `isAlone` is for a signal that isn't the one
// of the transaction, whose cancel can stop any query of it. `cancellable` gets what
// sends the query, and settles when the query and its cancel have.
type SendWithSignal = (
  connection: unknown,
  sql: unknown,
  signal: AbortSignal,
  isAlone: boolean,
  cancellable: (send: () => PromiseLike<unknown>) => PromiseLike<unknown>,
) => PromiseLike<unknown>;

const queues = new WeakMap<Knex.Transaction, TransactionQueue>();
const sendersWithSignal = new WeakMap<object, SendWithSignal>();

// The errors after which the server has rolled back the whole transaction.
const ENDS_TRANSACTION = new Set(['ER_LOCK_DEADLOCK', 'ER_CHECKREAD', 'ER_LOCK_TABLE_FULL']);

// Called before each query of a model, for the transactions that objection didn't start:
// one of `knex.transaction()` has its queue from the first of them on.
function queueInTransaction(knex: unknown): void {
  const trx = knex as Knex.Transaction | null;

  if (trx?.isTransaction && (isMySql(trx) || isPostgres(trx))) {
    queueQueries(trx);
  }
}

function queueQueries(trx: Knex.Transaction): TransactionQueue {
  const existing = queues.get(trx);

  if (existing) {
    return existing;
  }

  const queue: TransactionQueue = trx.parentTransaction
    ? queueQueries(trx.parentTransaction)
    : { running: 0, isTaken: false, waiting: [], endedBy: null };

  queues.set(trx, queue);
  const client = trx.client as TransactionClient;
  // Without knex's check that the transaction isn't over: a query that waits was
  // called before the end of the transaction, which waits behind it.
  const clientClass = Object.getPrototypeOf(client) as TransactionClient;
  const { query, stream } = client;
  const turnOf = isMySql(trx) ? turnOnMySql : usesPipelineMode(trx) ? takesNoTurn : takesTurn;

  client.query = (connection, sql) => {
    // knex sends `BEGIN`, `COMMIT`, `ROLLBACK` and the like as strings.
    if (typeof sql === 'string' && /^rollback;?$/i.test(sql)) {
      rejectWaiting(queue);
      return query.call(client, connection, sql);
    }

    if (trx.isCompleted()) {
      return query.call(client, connection, sql);
    }

    const send = (method: Method) =>
      queue.endedBy === null
        ? run(queue, warnIfStuck(connection, method.call(client, connection, sql)))
        : answerAfterEnd(queue.endedBy, sql, () =>
            clientClass.query.call(client, connection, 'ROLLBACK'),
          );

    return inOrder(
      queue,
      turnOf(sql),
      () => send(query),
      () => send(clientClass.query),
    );
  };

  sendersWithSignal.set(client, (connection, sql, signal, isAlone, cancellable) => {
    if (trx.isCompleted()) {
      return query.call(client, connection, sql);
    }

    const turn = isAlone ? 'alone' : turnOf(sql);
    const send = () =>
      queue.endedBy === null
        ? run(
            queue,
            cancellable(() =>
              warnIfStuck(connection, clientClass.query.call(client, connection, sql)),
            ),
            turn,
          )
        : Promise.reject(afterEndError(queue.endedBy));

    return inOrder(queue, turn, send, send, signal);
  });

  // The loop over a stream can run queries, so they don't wait for its end. The stream
  // waits for the queries before it, as it can be cancelled too.
  client.stream = (...args) => {
    if (trx.isCompleted()) {
      return stream.apply(client, args);
    }

    const rows = args[2] as Transform;

    const send = (method: Method) =>
      queue.endedBy === null
        ? method.apply(client, args)
        : Promise.reject(afterEndError(queue.endedBy));

    const result = inOrder(
      queue,
      'after',
      () => send(stream),
      () =>
        rows.destroyed
          ? Promise.reject(new Error('stream(): the stream was closed before its query ran.'))
          : send(clientClass.stream),
    );

    result.then(undefined, (err) => {
      noteEnd(queue, err);

      // knex only fails the stream for the errors of the driver.
      if (err instanceof NotSentError) {
        rows.destroy(err);
      }
    });

    return result;
  };

  const { context } = trx as unknown as { context: { transaction: Method } };
  const begin = context.transaction;

  context.transaction = function (...args) {
    const nestedContext = Object.create(this as object, {
      client: { value: clientOfNested(trx, queue) },
    });

    return begin.apply(nestedContext, args);
  };

  if (isPostgres(trx)) {
    rejectRolledBackCommit(trx);
  }

  return queue;
}

function turnOnMySql(query: unknown): Turn {
  const method = (query as { method?: unknown }).method;
  const isRead = method === 'select' || method === 'first' || method === 'pluck';
  return isRead ? 'behind' : 'after';
}

// The client that knex starts a transaction in `trx` with. knex sends the `SAVEPOINT`
// with a client that it makes for the new transaction, as soon as this one has given
// it the connection. So that waits for its turn, which lasts until the transaction has
// begun.
function clientOfNested(trx: Knex.Transaction, queue: TransactionQueue): object {
  const { client } = trx;
  let isBeginning = false;

  const begin = () => {
    if (queue.endedBy !== null) {
      return Promise.reject(afterEndError(queue.endedBy));
    }

    isBeginning = true;
    queue.running += 1;
    return client.acquireConnection();
  };

  const onBegun = (): void => {
    if (isBeginning) {
      isBeginning = false;
      queue.running -= 1;
      startWaiting(queue);
    }
  };

  return Object.create(client, {
    acquireConnection: {
      value: () =>
        trx.isCompleted() ? client.acquireConnection() : inOrder(queue, 'after', begin, begin),
    },
    transaction: {
      value(this: object, container: (nested: Knex.Transaction) => unknown, ...rest: unknown[]) {
        const onStart = (nested: Knex.Transaction): unknown => {
          queueQueries(nested);
          onBegun();
          return container(nested);
        };

        const transaction = client.transaction.call(this, onStart, ...rest);
        transaction.then(onBegun, onBegun);
        return transaction;
      },
    },
  });
}

const takesNoTurn = (): Turn => 'behind';
const takesTurn = (): Turn => 'after';

function canStart(queue: TransactionQueue, turn: Turn): boolean {
  return !queue.isTaken && (turn === 'behind' || queue.running === 0);
}

// Calls `sendNow`, or `sendLater` once the queries before it allow it. A query whose
// signal is aborted before that is never sent.
function inOrder(
  queue: TransactionQueue,
  turn: Turn,
  sendNow: () => PromiseLike<unknown>,
  sendLater: () => PromiseLike<unknown>,
  signal: AbortSignal | null = null,
): PromiseLike<unknown> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason);
  }

  if (queue.waiting.length === 0 && canStart(queue, turn)) {
    return sendNow();
  }

  return new Promise((resolve, reject) => {
    const abort = (): void => {
      queue.waiting = queue.waiting.filter((it) => it !== query);
      reject(signal?.reason);
      startWaiting(queue);
    };

    const start = (): void => {
      signal?.removeEventListener('abort', abort);

      try {
        resolve(sendLater());
      } catch (err) {
        reject(err);
      }
    };

    const query: WaitingQuery = { turn, start, reject };
    queue.waiting.push(query);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

function startWaiting(queue: TransactionQueue): void {
  while (queue.waiting.length !== 0 && canStart(queue, queue.waiting[0].turn)) {
    queue.waiting.shift()!.start();
  }
}

function run(
  queue: TransactionQueue,
  result: PromiseLike<unknown>,
  turn: Turn = 'behind',
): PromiseLike<unknown> {
  const onEnd = (): void => {
    queue.running -= 1;

    if (turn === 'alone') {
      queue.isTaken = false;
    }

    startWaiting(queue);
  };

  queue.running += 1;

  if (turn === 'alone') {
    queue.isTaken = true;
  }

  result.then(onEnd, (err) => {
    noteEnd(queue, err);
    onEnd();
  });

  return result;
}

function noteEnd(queue: TransactionQueue, err: unknown): void {
  const error = err as { code?: unknown } | null;

  if (queue.endedBy === null && ENDS_TRANSACTION.has(error?.code as string)) {
    queue.endedBy = error as { code: string };
  }
}

async function answerAfterEnd(
  cause: { code: string },
  sql: unknown,
  rollBack: () => PromiseLike<unknown>,
): Promise<unknown> {
  if (typeof sql !== 'string') {
    throw afterEndError(cause);
  }

  // The savepoint is gone. knex would warn about it.
  if (/^rollback to\b/i.test(sql)) {
    return undefined;
  }

  // MariaDB 10.6 has started another transaction.
  if (/^commit\b/i.test(sql)) {
    await rollBack();
  }

  throw withCause(
    new Error(
      "The transaction was rolled back instead of committed: a query in it failed, and the database rolled back the whole transaction. Run it again from the start, for example with { attempts: 3 }. The error of that query is this error's cause.",
    ),
    cause,
  );
}

function rejectWaiting(queue: TransactionQueue): void {
  const waiting = queue.waiting;
  queue.waiting = [];

  for (const { reject } of waiting) {
    reject(new NotSentError("The query didn't run: the transaction was rolled back before it."));
  }
}

class NotSentError extends Error {}

function afterEndError(cause: { code: string }): Error {
  return withCause(
    new NotSentError(
      "The query didn't run: an earlier query of the transaction failed, and the database rolled back the whole transaction. The error of that query is this error's cause.",
    ),
    cause,
  );
}

// The code too: whichever error a transaction with `attempts` gets, it runs again.
function withCause(error: Error, cause: { code: string }): Error {
  return Object.assign(error, { cause, code: cause.code });
}

// Sends the queries of `trx` in turn from here on, if a cancel or a deadlock can stop
// the wrong ones there.
function senderWithSignal(trx: Knex.Transaction): SendWithSignal {
  queueQueries(trx);
  return sendersWithSignal.get(trx.client)!;
}

export { queueInTransaction, queueQueries, senderWithSignal };
export type { SendWithSignal };
