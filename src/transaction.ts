import { isFunction, isPlainObject } from './utils/objectUtils';
import { isModelClass } from './utils/resolveModel';
import { unknownOptionError } from './utils/checkOptions';
import { setTransactionSignal } from './queryBuilder/abortSignal';
import { getDialect, isMsSql, isMySql, isPostgres, isSqlite } from './utils/knexUtils';
import {
  afterCommit,
  afterRollback,
  installHooksOfStarted,
  startWithHooks,
} from './transactionHooks';
import { IN_FAILED_TRANSACTION } from './transactionCommit';
import type { Knex } from 'knex';
import type { ModelClass } from './model/Model';

// The callback is called with the model classes bound to the transaction and
// the transaction, and `this` is the transaction.
type TransactionCallback = (this: Knex.Transaction, ...args: unknown[]) => unknown;

function transaction(...transactionArgs: unknown[]): Promise<unknown> {
  // There must be at least one model class and the callback.
  if (transactionArgs.length < 2) {
    return Promise.reject(
      new Error(
        'objection.transaction: provide at least one Model class to bind to the transaction or a knex instance',
      ),
    );
  }

  const args = Array.from(transactionArgs);

  if (!isModelClass(args[0]) && isFunction((args[0] as Partial<Knex>).transaction)) {
    return runInTransaction(args[0] as Knex, args.slice(1));
  } else {
    // The config of knex's `transaction()` can come after the callback. Model
    // classes are functions too.
    const beforeLast = args[args.length - 2];
    const config = isFunction(beforeLast) && !isModelClass(beforeLast) ? args.pop() : undefined;
    // The last argument should be the callback and all other Model subclasses.
    const callback = args[args.length - 1] as TransactionCallback;
    const modelClasses = args.slice(0, args.length - 1) as ModelClass[];
    let i;

    for (i = 0; i < modelClasses.length; ++i) {
      if (!isModelClass(modelClasses[i])) {
        return Promise.reject(
          new Error('objection.transaction: all but the last argument should be Model subclasses'),
        );
      }
    }

    const knex = modelClasses[0].knex();
    for (i = 0; i < modelClasses.length; ++i) {
      if (modelClasses[i].knex() !== knex) {
        return Promise.reject(
          new Error(
            'objection.transaction: all Model subclasses must be bound to the same database',
          ),
        );
      }
    }

    // An async callback makes a throwing callback roll back the transaction
    // like a rejecting one: knex only commits or rolls back on a promise.
    const boundCallback = async (trx: Knex.Transaction) => {
      const args = new Array(modelClasses.length + 1);

      for (let i = 0; i < modelClasses.length; ++i) {
        args[i] = modelClasses[i].bindTransaction(trx);
      }

      args[args.length - 1] = trx;

      return callback.apply(trx, args);
    };

    return runInTransaction(knex, config === undefined ? [boundCallback] : [boundCallback, config]);
  }
}

// `knex.transaction(...args)` of `transaction(knex, ...)` and
// `Model.transaction()`, with `afterCommit()` and `afterRollback()` on the
// transaction.
function runInTransaction(knex: Knex, args: unknown[]): Promise<unknown> {
  const start = knex.transaction as (...args: unknown[]) => PromiseLike<unknown>;
  const [callback, ...rest] = args;
  const hasCallback = typeof callback === 'function';
  const config = hasCallback ? rest[0] : callback;
  const configError = checkConfig(knex, config, hasCallback);

  if (configError !== null) {
    return Promise.reject(configError);
  }

  try {
    if (hasCallback) {
      const attempts = attemptsOf(config);
      const settings = settingsOf(config);
      const immediate = immediateOf(config);
      const signal = signalOfConfig(config);

      if (
        attempts === undefined &&
        settings === undefined &&
        immediate === undefined &&
        signal === undefined
      ) {
        return startWithHooks(
          (container) => start.call(knex, container, ...rest),
          callback as (trx: Knex.Transaction) => unknown,
        );
      }

      // knex gets its own keys of the config, without the ones of objection.
      const knexRest = [knexConfigOf(config as TransactionConfig), ...rest.slice(1)];
      const runCallback = withSettings(callback as (trx: Knex.Transaction) => unknown, settings);
      const startWith = (callback: (trx: Knex.Transaction) => unknown) =>
        startWithHooks(
          (container) => beginImmediately(start.call(knex, container, ...knexRest), immediate),
          callback,
        );
      const run = () =>
        signal === undefined
          ? startWith(runCallback)
          : runUnlessAborted(startWith, runCallback, signal);

      return attempts === undefined ? run() : runAgainOnConflict(run, attempts);
    }

    if (settingsOf(config) !== undefined || immediateOf(config) !== undefined) {
      return startWithoutCallback(knex, config as TransactionConfig);
    }

    // `knex.transaction(config)` resolves to the transaction.
    return Promise.resolve(start.apply(knex, args)).then((trx) =>
      installHooksOfStarted(trx as Knex.Transaction),
    );
  } catch (err) {
    // knex throws for an unknown `isolationLevel` before it returns a promise.
    return Promise.reject(err);
  }
}

// knex's config, `attempts`: how many times objection runs the callback at
// most when the transaction fails with a deadlock or a serialization failure,
// `settings`: the settings of the database for this transaction only, and
// `signal`: the AbortSignal that stops the transaction.
type TransactionConfig = Knex.TransactionConfig & {
  attempts?: number;
  settings?: TransactionSettings;
  immediate?: boolean;
  signal?: AbortSignal;
};

type TransactionSettings = Record<string, string | number | boolean>;

const CONFIG_KEYS = [
  'isolationLevel',
  'readOnly',
  'attempts',
  'signal',
  'settings',
  'immediate',
  // The other keys of knex.
  'doNotRejectOnRollback',
  'enforceForeignCheck',
  'connection',
  'userParams',
];

// The errors after which the whole transaction can run again: the database
// rolled it back to end a deadlock, or because another transaction changed the
// same rows.
const CONFLICT_CODES = new Set([
  // MySQL and MariaDB: a deadlock, also how InnoDB fails a serializable
  // transaction.
  'ER_LOCK_DEADLOCK',
  // MariaDB: the transaction writes or locks a row that another one changed
  // after its first read, with `innodb_snapshot_isolation`, the default since
  // 11.6.2.
  'ER_CHECKREAD',
  // MySQL's Group Replication: another member of the group changed the same
  // rows, which the commit finds out.
  'ER_TRANSACTION_ROLLBACK_DURING_COMMIT',
  // Postgres: a deadlock.
  '40P01',
  // Postgres: a serialization failure.
  '40001',
]);

// `attempts` of the config, or undefined when it has none.
function attemptsOf(config: unknown): number | undefined {
  return (config as TransactionConfig | null | undefined)?.attempts;
}

function settingsOf(config: unknown): TransactionSettings | undefined {
  return (config as TransactionConfig | null | undefined)?.settings;
}

function immediateOf(config: unknown): boolean | undefined {
  return (config as TransactionConfig | null | undefined)?.immediate;
}

function signalOfConfig(config: unknown): AbortSignal | undefined {
  return (config as TransactionConfig | null | undefined)?.signal;
}

function knexConfigOf(config: TransactionConfig): Knex.TransactionConfig {
  const {
    attempts: _attempts,
    settings: _settings,
    immediate: _immediate,
    signal: _signal,
    ...knexConfig
  } = config;
  return knexConfig;
}

// `signal`: starts a transaction that an AbortSignal can stop. An abort ends
// the wait for a connection, and later the queries of the transaction, which
// then rolls back and rejects with the reason, also when the callback handled
// the error of its query. The callback itself can't be stopped: the
// transaction ends when it does.
function runUnlessAborted(
  start: (callback: (trx: Knex.Transaction) => unknown) => Promise<unknown>,
  callback: (trx: Knex.Transaction) => unknown,
  signal: AbortSignal,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();

    // knex has no way to leave the queue of the pool. When its turn comes after
    // an abort, the transaction rolls back without running the callback.
    const abort = (): void => reject(signal.reason);
    const stopListening = (): void => signal.removeEventListener('abort', abort);

    // knex calls the callback with the transaction as `this` too.
    const running = start(async function (this: unknown, trx: Knex.Transaction) {
      stopListening();
      signal.throwIfAborted();
      setTransactionSignal(trx, signal);

      const result = await callback.call(this, trx);
      signal.throwIfAborted();
      return result;
    });

    signal.addEventListener('abort', abort, { once: true });
    running.finally(stopListening).then(resolve, reject);
  });
}

// `immediate: true` on SQLite: the transaction starts with `BEGIN IMMEDIATE`,
// which takes the write lock at once, instead of knex's `BEGIN`, which takes it
// at the first write. A deferred transaction that reads and then writes fails
// with SQLITE_BUSY when another connection wrote in between, at once, as
// waiting can't help it. `BEGIN IMMEDIATE` waits for the other writer instead,
// up to the driver's busy timeout.
//
// knex has no option for it. Its `Transaction` sends `BEGIN` from `begin()`,
// which it calls from a promise callback after its constructor returns, so the
// method of this transaction can be replaced on the object that knex returns,
// before it runs. A nested transaction is a savepoint and never calls it.
function beginImmediately<T>(trx: T, immediate: boolean | undefined): T {
  if (immediate === true) {
    (trx as unknown as KnexTransactionInternals).begin = function (conn) {
      return this.query(conn, 'BEGIN IMMEDIATE;');
    };
  }

  return trx;
}

interface KnexTransactionInternals {
  begin(this: KnexTransactionInternals, conn: unknown): Promise<unknown>;
  query(conn: unknown, sql: string): Promise<unknown>;
}

// `settings` on PostgreSQL: `set_config(name, value, true)` for each, after
// `BEGIN` and before the callback, in one query. `true` makes a setting last
// until the transaction commits or rolls back, like `SET LOCAL`, so the
// connection goes back to the pool without it. The names and the values are
// bound, so they can't change the SQL.
function applySettings(trx: Knex.Transaction, settings: TransactionSettings): PromiseLike<unknown> {
  const names = Object.keys(settings);
  const bindings: unknown[] = [];

  for (const name of names) {
    bindings.push(name, String(settings[name]));
  }

  const calls = names.map(() => 'set_config(?::text, ?::text, true)').join(', ');
  return trx.raw(`select ${calls}`, bindings as Knex.RawBinding[]);
}

function withSettings(
  callback: (trx: Knex.Transaction) => unknown,
  settings: TransactionSettings | undefined,
): (trx: Knex.Transaction) => unknown {
  if (settings === undefined || Object.keys(settings).length === 0) {
    return callback;
  }

  // knex calls the callback with the transaction as `this` too.
  return async function (this: unknown, trx: Knex.Transaction) {
    await applySettings(trx, settings);
    return callback.call(this, trx);
  };
}

// A transaction that you commit or roll back yourself, with `settings` or
// `immediate`: it resolves to the transaction once `BEGIN` has run. A setting
// that fails rolls it back.
async function startWithoutCallback(
  knex: Knex,
  config: TransactionConfig,
): Promise<Knex.Transaction> {
  const settings = settingsOf(config);
  // What `knex.transaction(config)` does, with the container that resolves to
  // the transaction given here, so that `beginImmediately()` gets knex's
  // `Transaction` object. A container that returns no promise leaves the
  // commit and the rollback to the caller.
  const started = await new Promise<Knex.Transaction>((resolve, reject) => {
    const trx = beginImmediately(
      knex.transaction((it: Knex.Transaction) => {
        resolve(it);
      }, knexConfigOf(config)),
      immediateOf(config),
    );

    Promise.resolve(trx).catch(reject);
  });
  const trx = installHooksOfStarted(started);

  if (settings !== undefined && Object.keys(settings).length > 0) {
    try {
      await applySettings(trx, settings);
    } catch (err) {
      await trx.rollback().catch(() => {});
      throw err;
    }
  }

  return trx;
}

// Runs `run()` again, up to `attempts` times in all, while it fails with one
// of CONFLICT_CODES. Any other error, or the last conflict, is thrown.
async function runAgainOnConflict(run: () => Promise<unknown>, attempts: number) {
  for (let attempt = 1; ; ++attempt) {
    try {
      return await run();
    } catch (err) {
      if (attempt >= attempts || !isConflict(err)) {
        throw err;
      }

      // A short wait, not the same for the transactions in the conflict, so
      // that they don't meet again at once. Longer after each attempt.
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 20 * attempt));
    }
  }
}

interface ErrorWithCode {
  code?: unknown;
  cause?: { code?: unknown };
}

function isConflict(err: unknown): boolean {
  if (err === null || typeof err !== 'object') {
    return false;
  }

  // objection wraps the errors of the driver in a DBError, with the driver's
  // error in `nativeError`. Errors of knex's own queries and of the commit
  // aren't wrapped.
  const error = (err as { nativeError?: ErrorWithCode }).nativeError ?? (err as ErrorWithCode);
  // After a conflict, PostgreSQL fails the other queries of the transaction, and its
  // commit, with a code of their own. The conflict is their cause.
  const code = error.code === IN_FAILED_TRANSACTION ? error.cause?.code : error.code;
  return CONFLICT_CODES.has(code as string);
}

// The config of knex's `transaction()`, like `{ isolationLevel: 'serializable',
// readOnly: true }`, must be an object. knex ignores the level of a nested
// transaction, which is a savepoint of the transaction it's in.
function checkConfig(knex: Knex, config: unknown, hasCallback: boolean): Error | null {
  if (config === undefined || config === null) {
    return null;
  }

  if (!isPlainObject(config)) {
    return new Error(
      "objection.transaction: the config must be an object, like { isolationLevel: 'serializable' }",
    );
  }

  const optionError = unknownOptionError('objection.transaction', config, CONFIG_KEYS);

  if (optionError !== null) {
    return optionError;
  }

  const { isolationLevel, readOnly, attempts, settings, immediate, signal } =
    config as TransactionConfig;
  const isNested = (knex as { isTransaction?: boolean }).isTransaction === true;

  if (immediate !== undefined) {
    const immediateError = checkImmediate(knex, immediate, isNested);

    if (immediateError !== null) {
      return immediateError;
    }
  }

  if (settings !== undefined) {
    const settingsError = checkSettings(knex, settings, isNested);

    if (settingsError !== null) {
      return settingsError;
    }
  }

  if (attempts !== undefined) {
    if (!Number.isInteger(attempts) || attempts < 1) {
      return new Error(
        'objection.transaction: attempts must be an integer of 1 or more, the number of times ' +
          'to run the callback at most',
      );
    }

    if (!hasCallback) {
      return new Error(
        'objection.transaction: attempts needs a callback to run again. A transaction that ' +
          'you commit or roll back yourself has none',
      );
    }

    if (isNested && attempts > 1) {
      // A deadlock or a serialization failure rolls back the whole outer
      // transaction, so running the savepoint again can't succeed.
      return new Error(
        'objection.transaction: a transaction started in a transaction is a savepoint, which ' +
          "can't run again on its own after a deadlock. Set attempts on the outer transaction",
      );
    }
  }

  if (signal !== undefined) {
    if (!(signal instanceof AbortSignal)) {
      return new TypeError('objection.transaction: signal must be an AbortSignal');
    }

    if (!hasCallback) {
      return new Error(
        'objection.transaction: signal needs a callback, whose transaction rolls back after an ' +
          'abort. For a transaction that you commit or roll back yourself, give the signal to ' +
          'its queries, with signal()',
      );
    }
  }

  if (isNested && (isolationLevel !== undefined || readOnly !== undefined)) {
    return new Error(
      'objection.transaction: a transaction started in a transaction is a savepoint, which ' +
        "can't set isolationLevel or readOnly. Set them when the outer transaction starts",
    );
  }

  if (isolationLevel === 'snapshot' && !isMsSql(knex)) {
    return new Error(
      "objection.transaction: the isolationLevel 'snapshot' is only on SQL Server. The others " +
        "are 'read uncommitted', 'read committed', 'repeatable read' and 'serializable'",
    );
  }

  if (isolationLevel !== undefined && readOnly && isMySql(knex)) {
    // knex 3.3 sends `SET TRANSACTION ISOLATION LEVEL serializable READ ONLY`,
    // a syntax error on MySQL and MariaDB, which need a comma between them.
    return new Error(
      "objection.transaction: on MySQL and MariaDB a transaction can't take both isolationLevel " +
        'and readOnly, as knex 3.3 sends them without the comma that they need. Use one of them',
    );
  }

  return null;
}

function checkImmediate(knex: Knex, immediate: unknown, isNested: boolean): Error | null {
  if (typeof immediate !== 'boolean') {
    return new Error(
      `objection.transaction: immediate must be true or false, not ${immediate === null ? 'null' : typeof immediate}`,
    );
  }

  if (!immediate) {
    return null;
  }

  if (!isSqlite(knex)) {
    return new Error(
      `objection.transaction: immediate works on SQLite, not ${getDialect(knex)}. There a ` +
        'transaction takes the locks of the rows it writes, and forUpdate() locks the rows it reads',
    );
  }

  if (isNested) {
    return new Error(
      'objection.transaction: a transaction started in a transaction is a savepoint, which ' +
        "can't start immediately. Set immediate on the outer transaction",
    );
  }

  return null;
}

function checkSettings(knex: Knex, settings: unknown, isNested: boolean): Error | null {
  if (!isPlainObject(settings)) {
    return new Error(
      "objection.transaction: settings must be an object, like { 'app.tenant_id': 7 }",
    );
  }

  if (!isPostgres(knex)) {
    return new Error(
      `objection.transaction: settings work on PostgreSQL, not ${getDialect(knex)}. MySQL and ` +
        'MariaDB have no setting that ends with the transaction',
    );
  }

  if (isNested) {
    // `set_config(..., true)` in a savepoint lasts until the outer transaction
    // ends, not the savepoint.
    return new Error(
      'objection.transaction: a transaction started in a transaction is a savepoint, whose ' +
        'settings would last until the outer transaction ends. Set them when the outer ' +
        'transaction starts',
    );
  }

  for (const name of Object.keys(settings)) {
    const value = (settings as Record<string, unknown>)[name];
    const type = typeof value;

    if (type !== 'string' && type !== 'boolean' && !(type === 'number' && Number.isFinite(value))) {
      return new Error(
        `objection.transaction: the setting ${name} must be a string, a number or a boolean, ` +
          `not ${value === null ? 'null' : type}`,
      );
    }
  }

  return null;
}

transaction.start = function (
  modelClassOrKnex: ModelClass | Knex,
  config?: TransactionConfig,
): Promise<Knex.Transaction> {
  let knex = modelClassOrKnex as Knex;

  if (isModelClass(modelClassOrKnex)) {
    knex = (modelClassOrKnex as ModelClass).knex();
  }

  if (!knex || !isFunction(knex.transaction)) {
    return Promise.reject(
      new Error(
        'objection.transaction.start: first argument must be a model class or a knex instance',
      ),
    );
  }

  const configError = checkConfig(knex, config, false);

  if (configError !== null) {
    return Promise.reject(configError);
  }

  if (settingsOf(config) !== undefined || immediateOf(config) !== undefined) {
    return startWithoutCallback(knex, config as TransactionConfig);
  }

  // Without a callback, knex resolves to the transaction once it has started.
  return knex.transaction(config).then(installHooksOfStarted);
};

transaction.afterCommit = afterCommit;
transaction.afterRollback = afterRollback;

export { transaction, runInTransaction };
export type { TransactionConfig, TransactionSettings };
