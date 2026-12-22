import { isFunction } from './utils/objectUtils';
import { isModelClass } from './utils/resolveModel';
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
    return runInTransaction(knex, [
      async (trx: Knex.Transaction) => {
        const args = new Array(modelClasses.length + 1);

        for (let i = 0; i < modelClasses.length; ++i) {
          args[i] = modelClasses[i].bindTransaction(trx);
        }

        args[args.length - 1] = trx;

        return callback.apply(trx, args);
      },
    ]);
  }
}

// `knex.transaction(...args)` of `transaction(knex, ...)` and
// `Model.transaction()`, with `afterCommit()` and `afterRollback()` on the
// transaction.
function runInTransaction(knex: Knex, args: unknown[]): Promise<unknown> {
  const start = knex.transaction as (...args: unknown[]) => PromiseLike<unknown>;
  const [callback, ...rest] = args;

  if (typeof callback === 'function') {
    return startWithHooks(
      (container) => start.call(knex, container, ...rest),
      callback as (trx: Knex.Transaction) => unknown,
    );
  }

  // `knex.transaction(config)` resolves to the transaction.
  return Promise.resolve(start.apply(knex, args)).then((trx) =>
    installHooks(trx as Knex.Transaction),
  );
}

transaction.start = function (modelClassOrKnex: ModelClass | Knex): Promise<Knex.Transaction> {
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

  // Without a callback, knex resolves to the transaction once it has started.
  return knex.transaction().then(installHooks);
};

transaction.afterCommit = afterCommit;
transaction.afterRollback = afterRollback;

export { transaction, runInTransaction };
