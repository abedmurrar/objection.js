import { isFunction, isPlainObject } from './utils/objectUtils';
import { isModelClass } from './utils/resolveModel';
import { getDialect, isMsSql, isMySql, isPostgres } from './utils/knexUtils';
import { afterCommit, afterRollback, installHooks, startWithHooks } from './transactionHooks';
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

      if (attempts === undefined && settings === undefined) {
        return startWithHooks(
          (container) => start.call(knex, container, ...rest),
          callback as (trx: Knex.Transaction) => unknown,
        );
      }

      // knex gets its own keys of the config, without `attempts` and
      // `settings`.
      const knexRest = [knexConfigOf(config as TransactionConfig), ...rest.slice(1)];
      const run = () =>
        startWithHooks(
          (container) => start.call(knex, container, ...knexRest),
          withSettings(callback as (trx: Knex.Transaction) => unknown, settings),
        );

      return attempts === undefined ? run() : runAgainOnConflict(run, attempts);
    }

    const settings = settingsOf(config);

    if (settings !== undefined) {
      return startWithSettings(knex, knexConfigOf(config as TransactionConfig), settings);
    }

    // `knex.transaction(config)` resolves to the transaction.
    return Promise.resolve(start.apply(knex, args)).then((trx) =>
      installHooks(trx as Knex.Transaction),
    );
  } catch (err) {
    // knex throws for an unknown `isolationLevel` before it returns a promise.
    return Promise.reject(err);
  }
}

// knex's config, `attempts`: how many times objection runs the callback at
// most when the transaction fails with a deadlock or a serialization failure,
// and `settings`: the settings of the database for this transaction only.
type TransactionConfig = Knex.TransactionConfig & {
  attempts?: number;
  settings?: TransactionSettings;
};

type TransactionSettings = Record<string, string | number | boolean>;

// The errors after which the whole transaction can run again: the database
// rolled it back to end a deadlock, or because it couldn't be serialized.
const CONFLICT_CODES = new Set([
  // MySQL and MariaDB: a deadlock, also how InnoDB fails a serializable
  // transaction.
  'ER_LOCK_DEADLOCK',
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

function knexConfigOf(config: TransactionConfig): Knex.TransactionConfig {
  const { attempts: _attempts, settings: _settings, ...knexConfig } = config;
  return knexConfig;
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

// A transaction that you commit or roll back yourself: knex resolves to it
// once `BEGIN` has run. A setting that fails rolls it back.
async function startWithSettings(
  knex: Knex,
  config: Knex.TransactionConfig,
  settings: TransactionSettings,
): Promise<Knex.Transaction> {
  const trx = installHooks(await knex.transaction(config));

  if (Object.keys(settings).length > 0) {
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

function isConflict(err: unknown): boolean {
  if (err === null || typeof err !== 'object') {
    return false;
  }

  // objection wraps the errors of the driver in a DBError, with the driver's
  // error in `nativeError`. Errors of knex's own queries and of the commit
  // aren't wrapped.
  const { nativeError, code } = err as { nativeError?: { code?: unknown }; code?: unknown };
  return CONFLICT_CODES.has((nativeError?.code ?? code) as string);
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

  const { isolationLevel, readOnly, attempts, settings } = config as TransactionConfig;
  const isNested = (knex as { isTransaction?: boolean }).isTransaction === true;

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

  const settings = settingsOf(config);

  if (settings !== undefined) {
    return startWithSettings(knex, knexConfigOf(config as TransactionConfig), settings);
  }

  // Without a callback, knex resolves to the transaction once it has started.
  return knex.transaction(config).then(installHooks);
};

transaction.afterCommit = afterCommit;
transaction.afterRollback = afterRollback;

export { transaction, runInTransaction };
export type { TransactionConfig, TransactionSettings };
