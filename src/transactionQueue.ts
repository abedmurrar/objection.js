import type { Knex } from 'knex';

// The writes of a transaction on MySQL and MariaDB, sent one at a time.
//
// A transaction has one connection. The drivers take several queries for it, and
// send them behind each other. But a deadlock rolls back the whole transaction, and
// the server then runs the queries behind the one that failed outside of it. MySQL
// 8.4 and MariaDB 13 keep what those write, even after the `ROLLBACK` of knex, so a
// transaction that ran again after a deadlock wrote some of its rows twice.
//
// So a write waits here until the queries before it have been answered, and fails
// without being sent when one of them ended the transaction. Reads only wait behind
// a write that waits, as the queries keep their order.

type Method = (this: unknown, ...args: unknown[]) => PromiseLike<unknown>;

interface TransactionClient {
  // Of the connection and the query.
  query: Method;
  stream: Method;
}

interface WaitingQuery {
  // Whether it can be sent behind the queries that run.
  isRead: boolean;
  // Whether it fails when the transaction has ended before it.
  needsTransaction: boolean;
  start: () => void;
  reject: (error: Error) => void;
}

// A transaction shares its queue with the transactions in it, which are savepoints on
// the same connection.
interface TransactionQueue {
  running: number;
  waiting: WaitingQuery[];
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
    : { running: 0, waiting: [] };

  queues.set(trx, queue);
  const client = trx.client as TransactionClient;
  // Without knex's check that the transaction isn't over: a query that waits was
  // called before the end of the transaction, which waits behind it.
  const clientClass = Object.getPrototypeOf(client) as TransactionClient;
  const { query, stream } = client;

  client.query = (connection, sql) => {
    const isRead = isSelect(sql);

    if (trx.isCompleted() || (queue.waiting.length === 0 && (isRead || queue.running === 0))) {
      return run(queue, query.call(client, connection, sql));
    }

    // knex sends `COMMIT`, `ROLLBACK` and the like as strings.
    const needsTransaction = !isRead && typeof sql !== 'string';

    return wait(queue, isRead, needsTransaction, () =>
      run(queue, clientClass.query.call(client, connection, sql)),
    );
  };

  client.stream = (...args) =>
    trx.isCompleted() || queue.waiting.length === 0
      ? stream.apply(client, args)
      : wait(queue, true, false, () => clientClass.stream.apply(client, args));

  // knex sends the `SAVEPOINT` of a transaction in this one with another client.
  const context = trx.context as unknown as { transaction: Method };
  const begin = context.transaction;

  context.transaction = function (...args) {
    return queue.waiting.length === 0
      ? begin.apply(this, args)
      : wait(queue, true, true, () => begin.apply(this, args));
  };

  return queue;
}

function isSelect(query: unknown): boolean {
  const method = (query as { method?: unknown }).method;
  return method === 'select' || method === 'first' || method === 'pluck';
}

function wait(
  queue: TransactionQueue,
  isRead: boolean,
  needsTransaction: boolean,
  send: () => PromiseLike<unknown>,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const start = (): void => {
      try {
        resolve(send());
      } catch (err) {
        reject(err);
      }
    };

    queue.waiting.push({ isRead, needsTransaction, start, reject });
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
    if (ENDS_TRANSACTION.has((err as { code?: string } | null)?.code as string)) {
      rejectWaiting(queue, err as { code: string });
    }

    onEnd();
  });

  return result;
}

function rejectWaiting(queue: TransactionQueue, cause: { code: string }): void {
  const waiting = queue.waiting;
  queue.waiting = waiting.filter((query) => !query.needsTransaction);

  for (const { needsTransaction, reject } of waiting) {
    if (needsTransaction) {
      const error = new Error(
        "The query didn't run: an earlier query of the transaction failed, and the database rolled back the whole transaction. The error of that query is this error's cause.",
        { cause },
      );

      // Whichever error a transaction with `attempts` gets first, it runs again.
      reject(Object.assign(error, { code: cause.code }));
    }
  }
}

export { queueWrites };
