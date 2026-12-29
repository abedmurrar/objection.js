import type { Knex } from 'knex';
import { queueQueries } from './transactionQueue';
import { isMySql, isPostgres, isSqlite } from './utils/knexUtils';

// `afterCommit()` and `afterRollback()` of the transactions that objection
// starts, and `transaction.afterCommit()` and `transaction.afterRollback()` for
// any knex transaction.
//
// A transaction that registers nothing only gets the two methods: the state,
// the wrappers of `commit` and `rollback` and the wait for the end of the
// transaction are made by the first registration. Queries never look here.
//
// knex runs a nested `trx.transaction()` in a savepoint. Its callbacks are kept
// on the outermost transaction, in registration order, with the savepoint they
// were registered in: the commit of the outermost transaction runs the
// `afterCommit()` callbacks of all of them, and its rollback the
// `afterRollback()` callbacks. A savepoint that rolls back drops the callbacks
// registered in it and in its own savepoints, and runs their `afterRollback()`
// callbacks right away.

// PostgreSQL's code for a query in a transaction in which another one has failed.
const IN_FAILED_TRANSACTION = '25P02';

type HookCallback = () => unknown;

interface Hook {
  callback: HookCallback;
  trx: Knex.Transaction;
  afterCommit: boolean;
}

interface HookState {
  // On the outermost transaction only: the hooks of it and of its savepoints.
  hooks: Hook[];
  commitCalled: boolean;
  // Settles when the end of the transaction has run its hooks. Never rejects:
  // the wrapped `commit()` waits for it, and knex rolls back when the promise
  // of `commit()` rejects.
  done: Promise<void>;
}

const states = new WeakMap<Knex.Transaction, HookState>();

function afterCommitMethod(this: Knex.Transaction, callback: HookCallback): void {
  register(this, callback, true);
}

function afterRollbackMethod(this: Knex.Transaction, callback: HookCallback): void {
  register(this, callback, false);
}

const ORIGINAL_TRANSACTION = Symbol('objection.originalTransaction');

interface TransactorContext {
  transaction: (container?: unknown, config?: unknown) => PromiseLike<unknown>;
  [ORIGINAL_TRANSACTION]?: TransactorContext['transaction'];
}

// Gives the transaction `afterCommit()` and `afterRollback()`, and its nested
// transactions the same. `trx.transaction()` and `trx.savepoint()` of knex call
// `trx.context.transaction()`, which knex sets on the context of each
// transaction.
function installHooks(trx: Knex.Transaction): Knex.Transaction {
  const hookable = trx as Knex.Transaction & {
    afterCommit: typeof afterCommitMethod;
    afterRollback: typeof afterRollbackMethod;
    context: TransactorContext;
  };

  if (hookable.afterCommit !== afterCommitMethod) {
    hookable.afterCommit = afterCommitMethod;
    hookable.afterRollback = afterRollbackMethod;

    const context = hookable.context;
    context[ORIGINAL_TRANSACTION] = context.transaction;
    context.transaction = nestedTransaction;

    if (isSqlite(trx)) {
      rollBackFailedCommit(trx);
    } else if (isPostgres(trx)) {
      queueQueries(trx);
      rejectRolledBackCommit(trx);
    } else if (isMySql(trx)) {
      queueQueries(trx);
    }
  }

  return trx;
}

// The same for a transaction without a callback, whose code calls `commit()`:
// the promise of `commit()` rejects when the database fails the commit. The one
// of knex resolves, and only `executionPromise` rejects, so the code went on as
// if its rows were saved. With a callback, the promise of the transaction
// rejects, and knex would roll back after a `commit()` that rejects.
function installHooksOfStarted(trx: Knex.Transaction): Knex.Transaction {
  installHooks(trx);
  const commit = trx.commit;

  trx.commit = function (this: unknown, value?: unknown) {
    return commit
      .call(this, value)
      .then((response: unknown) => trx.executionPromise.then(() => response));
  } as Knex.Transaction['commit'];

  (trx as Partial<AsyncDisposable>)[Symbol.asyncDispose] = rollBackUnlessOver;

  return trx;
}

// The end of the block of `await using trx = await Model.startTransaction()`.
async function rollBackUnlessOver(this: Knex.Transaction): Promise<void> {
  if (!this.isCompleted()) {
    await this.rollback();
  }
}

interface QueryError {
  code?: unknown;
  cause?: unknown;
}

interface TransactionClient {
  query: (connection: unknown, query: unknown) => Promise<unknown>;
  on: (event: 'query-error', listener: (error?: QueryError) => void) => unknown;
}

// SQLite keeps the transaction open when its commit fails, because of a
// deferred foreign key or a locked database, and knex gave the connection back
// to the pool like that: the next transaction couldn't start, and what other
// queries wrote was part of the open one. Rolls back before knex learns of the
// error, while the transaction still has its connection.
function rollBackFailedCommit(trx: Knex.Transaction): void {
  const client = trx.client as TransactionClient;
  // Without knex's check that the transaction isn't over.
  const queryAlways = (Object.getPrototypeOf(client) as TransactionClient).query;

  handleCommit(trx, (commit, connection) =>
    commit.catch(async (error) => {
      // It fails when SQLite has rolled back already.
      await queryAlways.call(client, connection, 'ROLLBACK').catch(() => {});
      throw error;
    }),
  );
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

function nestedTransaction(this: TransactorContext, container?: unknown, config?: unknown) {
  const original = this[ORIGINAL_TRANSACTION]!;

  if (typeof container === 'function') {
    return startWithHooks(
      (wrapped) => original.call(this, wrapped, config),
      container as (trx: Knex.Transaction) => unknown,
    );
  }

  return original
    .call(this, container, config)
    .then(installHooksOfStarted as (trx: unknown) => unknown);
}

// Starts a transaction with `start(container)`, where `container` is the
// callback that knex calls with the transaction. The promise settles when the
// transaction and the callbacks that its end runs have finished.
function startWithHooks(
  start: (container: (trx: Knex.Transaction) => unknown) => PromiseLike<unknown>,
  callback: (trx: Knex.Transaction) => unknown,
): Promise<unknown> {
  let trx: Knex.Transaction | undefined;

  // knex returns its `Transaction`, whose `then()` returns a native promise.
  return start((it) => {
    trx = installHooks(it);
    return callback(it);
  }).then(
    (result) => {
      const state = trx && states.get(trx);
      return state ? state.done.then(() => result) : result;
    },
    (error) => {
      const state = trx && states.get(trx);

      if (!state) {
        throw error;
      }

      return state.done.then(() => {
        throw error;
      });
    },
  ) as Promise<unknown>;
}

function register(trx: Knex.Transaction, callback: HookCallback, afterCommit: boolean): void {
  checkCallback(callback, afterCommit);

  if (trx.isCompleted()) {
    throw new Error(
      `objection: ${hookName(afterCommit)}() was called after the transaction was committed or rolled back`,
    );
  }

  let root = trx;

  for (let it: Knex.Transaction | undefined = trx; it; it = it.parentTransaction) {
    watch(it);
    root = it;
  }

  states.get(root)!.hooks.push({ callback, trx, afterCommit });
}

// Learns how the transaction ends. knex resolves `executionPromise` when the
// transaction commits, and also when it rolls back without an error, so only a
// resolve after `commit()` is a commit. A commit that fails rejects it.
function watch(trx: Knex.Transaction): void {
  if (states.has(trx)) {
    return;
  }

  const state: HookState = { hooks: [], commitCalled: false, done: Promise.resolve() };
  const commit = trx.commit;
  const rollback = trx.rollback;

  trx.commit = function (this: unknown, value?: unknown) {
    state.commitCalled = true;
    return commit.call(this, value).then(
      (response: unknown) => state.done.then(() => response),
      (error: unknown) =>
        state.done.then(() => {
          throw error;
        }),
    );
  } as Knex.Transaction['commit'];

  trx.rollback = function (this: unknown, error?: unknown) {
    return rollback.call(this, error).then((response: unknown) => state.done.then(() => response));
  } as Knex.Transaction['rollback'];

  state.done = trx.executionPromise.then(
    () => end(trx, state.commitCalled),
    () => end(trx, false),
  );

  states.set(trx, state);
}

async function end(trx: Knex.Transaction, committed: boolean): Promise<void> {
  if (!trx.parentTransaction) {
    const state = states.get(trx)!;
    const hooks = state.hooks;
    state.hooks = [];
    await runHooks(trx, hooks, committed);
  } else if (!committed) {
    // A released savepoint keeps its hooks for the end of the outermost
    // transaction. One that rolls back drops them.
    const rootState = states.get(rootOf(trx))!;
    const dropped: Hook[] = [];
    const kept: Hook[] = [];

    for (const hook of rootState.hooks) {
      (isInside(hook.trx, trx) ? dropped : kept).push(hook);
    }

    rootState.hooks = kept;
    await runHooks(trx, dropped, false);
  }
}

// The callbacks run one by one. A callback that throws doesn't stop the others
// and doesn't change how the transaction ended: its error goes to the `error`
// function of knex's `log` option (by default, knex prints it).
async function runHooks(trx: Knex.Transaction, hooks: Hook[], afterCommit: boolean) {
  for (const hook of hooks) {
    if (hook.afterCommit === afterCommit) {
      try {
        await hook.callback();
      } catch (error) {
        report(trx, error, afterCommit);
      }
    }
  }
}

function report(trx: Knex.Transaction, error: unknown, afterCommit: boolean): void {
  const message = error instanceof Error ? error.message : String(error);
  const reported = new Error(
    `objection: an ${hookName(afterCommit)}() callback failed: ${message}`,
    {
      cause: error,
    },
  );

  try {
    trx.client.logger.error(reported);
  } catch {
    // A `log.error` that throws can't reject the end of the transaction.
  }
}

function hookName(afterCommit: boolean): string {
  return afterCommit ? 'afterCommit' : 'afterRollback';
}

function checkCallback(callback: unknown, afterCommit: boolean): void {
  if (typeof callback !== 'function') {
    throw new TypeError(`objection: ${hookName(afterCommit)}() takes a function`);
  }
}

function rootOf(trx: Knex.Transaction): Knex.Transaction {
  let root = trx;

  while (root.parentTransaction) {
    root = root.parentTransaction;
  }

  return root;
}

// Whether `trx` is `savepoint` or one of its nested transactions.
function isInside(trx: Knex.Transaction, savepoint: Knex.Transaction): boolean {
  for (let it: Knex.Transaction | undefined = trx; it; it = it.parentTransaction) {
    if (it === savepoint) {
      return true;
    }
  }

  return false;
}

function isTransaction(knex: unknown): knex is Knex.Transaction {
  return !!knex && (knex as Knex.Transaction).isTransaction === true;
}

// `transaction.afterCommit()`: for code that may run in a transaction or not.
// Outside a transaction, nothing can roll back what already ran: the callback
// runs now, and the returned promise settles with it.
function afterCommit(
  trxOrKnex: Knex | Knex.Transaction | null | undefined,
  callback: HookCallback,
): Promise<void> {
  if (isTransaction(trxOrKnex)) {
    register(trxOrKnex, callback, true);
    return Promise.resolve();
  }

  checkCallback(callback, true);

  return Promise.resolve()
    .then(callback)
    .then(() => {});
}

// `transaction.afterRollback()`: outside a transaction there is nothing to
// roll back, and the callback never runs.
function afterRollback(
  trxOrKnex: Knex | Knex.Transaction | null | undefined,
  callback: HookCallback,
): Promise<void> {
  if (isTransaction(trxOrKnex)) {
    register(trxOrKnex, callback, false);
  } else {
    checkCallback(callback, false);
  }

  return Promise.resolve();
}

export { IN_FAILED_TRANSACTION, installHooksOfStarted, startWithHooks, afterCommit, afterRollback };
