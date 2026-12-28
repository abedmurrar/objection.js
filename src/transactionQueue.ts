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
// without being sent when one of them ended the transaction. Reads don't wait, unless
// a write is waiting: the queries keep their order.

interface TransactionClient {
  query: (connection: unknown, query: unknown) => Promise<unknown>;
}

interface WaitingQuery {
  query: unknown;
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
  const client = trx.client as TransactionClient;
  const query = client.query;
  // Without knex's check that the transaction isn't over: a query that waits was
  // called before the end of the transaction, which waits behind it.
  const queryAlways = (Object.getPrototypeOf(client) as TransactionClient).query;

  client.query = (connection, sql) => {
    if (trx.isCompleted() || (queue.waiting.length === 0 && canStart(queue, sql))) {
      return run(queue, query.call(client, connection, sql));
    }

    return new Promise((resolve, reject) => {
      const start = (): void => {
        try {
          resolve(run(queue, queryAlways.call(client, connection, sql)));
        } catch (err) {
          reject(err);
        }
      };

      queue.waiting.push({ query: sql, start, reject });
    });
  };

  queues.set(trx, queue);
  return queue;
}

function canStart(queue: TransactionQueue, query: unknown): boolean {
  return queue.running === 0 || isRead(query);
}

function isRead(query: unknown): boolean {
  const method = (query as { method?: unknown }).method;
  return method === 'select' || method === 'first' || method === 'pluck';
}

function run(queue: TransactionQueue, result: Promise<unknown>): Promise<unknown> {
  const onEnd = (): void => {
    queue.running -= 1;

    while (queue.waiting.length !== 0 && canStart(queue, queue.waiting[0].query)) {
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

// knex sends `BEGIN`, `COMMIT`, `ROLLBACK` and the like as strings. They still run.
function rejectWaiting(queue: TransactionQueue, cause: { code: string }): void {
  const waiting = queue.waiting;
  queue.waiting = waiting.filter(({ query }) => typeof query === 'string');

  for (const { query, reject } of waiting) {
    if (typeof query !== 'string') {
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
