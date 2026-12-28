import type { Transform } from 'node:stream';
import type { Knex } from 'knex';

// The writes of a transaction on MySQL and MariaDB, sent one at a time, and nothing
// after an error that ended the transaction.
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

type Method = (this: unknown, ...args: unknown[]) => PromiseLike<unknown>;

interface TransactionClient {
  // Of the connection and the query.
  query: Method;
  // Of the connection, the query, the stream for its rows and the options.
  stream: Method;
}

interface WaitingQuery {
  // Whether it can be sent behind the queries that run.
  isRead: boolean;
  start: () => void;
  reject: (error: Error) => void;
}

// A transaction shares its queue with the transactions in it, which are savepoints on
// the same connection.
interface TransactionQueue {
  running: number;
  waiting: WaitingQuery[];
  // The error after which the server rolled back the whole transaction.
  endedBy: { code: string } | null;
}

const queues = new WeakMap<Knex.Transaction, TransactionQueue>();

// The errors after which the server has rolled back the whole transaction.
const ENDS_TRANSACTION = new Set(['ER_LOCK_DEADLOCK', 'ER_CHECKREAD', 'ER_LOCK_TABLE_FULL']);

function queueWrites(trx: Knex.Transaction): TransactionQueue {
  const existing = queues.get(trx);

  if (existing) {
    return existing;
  }

  const queue: TransactionQueue = trx.parentTransaction
    ? queueWrites(trx.parentTransaction)
    : { running: 0, waiting: [], endedBy: null };

  queues.set(trx, queue);
  const client = trx.client as TransactionClient;
  // Without knex's check that the transaction isn't over: a query that waits was
  // called before the end of the transaction, which waits behind it.
  const clientClass = Object.getPrototypeOf(client) as TransactionClient;
  const { query, stream } = client;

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
        ? run(queue, method.call(client, connection, sql))
        : answerAfterEnd(queue.endedBy, sql, () =>
            clientClass.query.call(client, connection, 'ROLLBACK'),
          );

    return inOrder(
      queue,
      isSelect(sql),
      () => send(query),
      () => send(clientClass.query),
    );
  };

  // The loop over a stream can run queries, so they don't wait for its end.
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
      true,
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

  // knex sends the `SAVEPOINT` of a transaction in this one with another client.
  const { context } = trx as unknown as { context: { transaction: Method } };
  const begin = context.transaction;

  context.transaction = function (...args) {
    const start = () =>
      queue.endedBy === null
        ? begin.apply(this, args)
        : Promise.reject(afterEndError(queue.endedBy));

    return inOrder(queue, false, start, start);
  };

  return queue;
}

function isSelect(query: unknown): boolean {
  const method = (query as { method?: unknown }).method;
  return method === 'select' || method === 'first' || method === 'pluck';
}

// Calls `sendNow`, or `sendLater` once the queries before it allow it.
function inOrder(
  queue: TransactionQueue,
  isRead: boolean,
  sendNow: () => PromiseLike<unknown>,
  sendLater: () => PromiseLike<unknown>,
): PromiseLike<unknown> {
  if (queue.waiting.length === 0 && (isRead || queue.running === 0)) {
    return sendNow();
  }

  return new Promise((resolve, reject) => {
    const start = (): void => {
      try {
        resolve(sendLater());
      } catch (err) {
        reject(err);
      }
    };

    queue.waiting.push({ isRead, start, reject });
  });
}

function run(queue: TransactionQueue, result: PromiseLike<unknown>): PromiseLike<unknown> {
  const onEnd = (): void => {
    queue.running -= 1;

    while (queue.waiting.length !== 0 && (queue.waiting[0].isRead || queue.running === 0)) {
      queue.waiting.shift()!.start();
    }
  };

  queue.running += 1;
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

export { queueWrites };
