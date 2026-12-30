import type { Knex } from 'knex';

// PostgreSQL's code for a query in a transaction in which another one has failed.
const IN_FAILED_TRANSACTION = '25P02';

interface QueryError {
  code?: unknown;
  cause?: unknown;
}

interface TransactionClient {
  query: (connection: unknown, query: unknown) => Promise<unknown>;
  on: (event: 'query-error', listener: (error?: QueryError) => void) => unknown;
}

// PostgreSQL can't save anything of a transaction after a query in it failed.
// It answers `COMMIT` with `ROLLBACK` then, without an error, so a transaction
// whose callback caught the error of the query resolved, and its rows were gone.
//
// It fails the queries after that one with an error that doesn't say why, and that can
// reach the callback first, when they started at the same time. So they get the error
// of the query that failed as their cause, as the commit does.
function rejectRolledBackCommit(trx: Knex.Transaction): void {
  let cause: QueryError | undefined;

  (trx.client as TransactionClient).on('query-error', (error) => {
    if (error?.code !== IN_FAILED_TRANSACTION) {
      cause = error;
    } else if (cause !== undefined) {
      error.cause ??= cause;
    }
  });

  handleCommit(trx, async (commit) => {
    const result = (await commit) as { response?: { command?: unknown } } | undefined;

    if (result?.response?.command === 'ROLLBACK') {
      const error = new Error(
        "The transaction was rolled back instead of committed: a query in it failed, and PostgreSQL saves nothing of a transaction after that. To handle the error of a query and go on, run the query in a nested transaction, like trx.transaction((nested) => ...). The error of the query is this error's cause.",
        { cause },
      );
      throw Object.assign(error, { code: IN_FAILED_TRANSACTION });
    }

    return result;
  });
}

// Replaces the promise of the `COMMIT` of a transaction by the one of `handle`.
function handleCommit(
  trx: Knex.Transaction,
  handle: (commit: Promise<unknown>, connection: unknown) => Promise<unknown>,
): void {
  const client = trx.client as TransactionClient;
  const query = client.query;

  client.query = (connection, sql) => {
    const result = query.call(client, connection, sql);

    // A second `commit()` fails, when another query may already have the
    // connection.
    return typeof sql === 'string' && /^commit\b/i.test(sql) && !trx.isCompleted()
      ? handle(result, connection)
      : result;
  };
}

export { IN_FAILED_TRANSACTION, handleCommit, rejectRolledBackCommit };
export type { TransactionClient };
