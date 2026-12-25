// Read replicas: `Model.replicas()` gives a model class the knex instances of
// read replicas of its database. A query that only reads runs on one of them,
// in turn. Everything else runs on the knex instance of the class, the
// primary:
//
// - queries that write, and the queries that they start, like the fetch of
//   `insertAndFetch()` or the reads of `upsertGraph()`;
// - queries that lock rows, like `forUpdate()`, which a replica can't lock;
// - queries of a transaction or with a knex instance of their own, like
//   `query(trx)` or `knex(knex)`, and those of a class bound to one;
// - queries of `usePrimary()`, inside `withPrimary()`, and the queries that
//   they start.

import { AsyncLocalStorage } from 'node:async_hooks';
import { isQuery } from './sqlTags';
import type { KnexInstance } from './operations/types';

// The replicas of a model class, and the one that the next read runs on.
interface ReplicaSet {
  readonly knexes: readonly KnexInstance[];
  next: number;
}

interface RoutedBuilder {
  internalContext(): { knex: KnexInstance | null | undefined; primary: boolean };
  modelClass(): { knex(): KnexInstance | undefined; $$replicas?: ReplicaSet | null };
  isFind(): boolean;
  has(selector: RegExp): boolean;
}

// Whether any model class was given replicas. Until then queries skip
// everything here.
let inUse = false;

// The scope of `withPrimary()`. Created by its first call, so that the reads of
// an app that doesn't use it don't look for it.
let storage: AsyncLocalStorage<true> | null = null;

// The operations of reads that run on the primary: the locks, and
// `upsertGraph()`, whose query is a read that writes the graph from a hook,
// which `isFind()` doesn't count as a write.
const ON_PRIMARY = /^(for(Update|Share|NoKeyUpdate|KeyShare)|upsertGraph(AndFetch)?)$/;

// The replicas of `Model.replicas(knexes)`: a knex instance or an array of them.
// null or an empty array removes them.
function createReplicaSet(knexes: unknown): ReplicaSet | null {
  const list = Array.isArray(knexes) ? knexes : knexes === null ? [] : [knexes];

  for (const knex of list) {
    if (typeof knex !== 'function' || typeof knex.client !== 'object' || knex.client === null) {
      throw new TypeError('replicas() expects a knex instance or an array of knex instances');
    }

    if (knex.isTransaction) {
      throw new TypeError("replicas() expects knex instances, a transaction can't be a replica");
    }
  }

  if (list.length === 0) {
    return null;
  }

  inUse = true;
  return { knexes: Object.freeze(list.slice()), next: 0 };
}

// Runs `fn` with every query that it runs on the primary, also in the promises
// and callbacks that it starts, like the reads right after a write, which a
// replica may not have yet.
function withPrimary<T>(fn: () => T): T {
  if (typeof fn !== 'function') {
    throw new TypeError('withPrimary() expects a function to run');
  }

  if (storage === null) {
    storage = new AsyncLocalStorage();
  }

  return storage.run(true, () => {
    const result = fn();

    // A query runs when it's awaited, which for a query that `fn` returns is
    // after `run()`, outside the scope. It's started here.
    return isQuery(result) ? (result.execute() as T) : result;
  });
}

function readsOnly(builder: RoutedBuilder): boolean {
  return builder.isFind() && !builder.has(ON_PRIMARY);
}

// Called by `execute()` before the hooks run: a query that writes or locks rows
// sends the queries that it starts to the primary too.
function sendStartedQueriesToPrimary(builder: RoutedBuilder): void {
  if (!inUse) {
    return;
  }

  const ctx = builder.internalContext();

  if (!ctx.primary && !readsOnly(builder)) {
    ctx.primary = true;
  }
}

// The replica that the query of `builder` runs on, or null for the primary.
function replicaFor(builder: RoutedBuilder): KnexInstance | null {
  if (!inUse) {
    return null;
  }

  const ctx = builder.internalContext();
  const replicas = builder.modelClass().$$replicas;

  if (
    replicas == null ||
    ctx.knex ||
    ctx.primary ||
    (storage !== null && storage.getStore() === true) ||
    !readsOnly(builder)
  ) {
    return null;
  }

  // A class whose own knex is a transaction, like one that `Model.knex(trx)`
  // set, reads in it.
  if ((builder.modelClass().knex() as { isTransaction?: boolean } | undefined)?.isTransaction) {
    return null;
  }

  const { knexes } = replicas;
  const knex = knexes[replicas.next % knexes.length];
  replicas.next = (replicas.next + 1) % knexes.length;

  return knex;
}

export { createReplicaSet, withPrimary, readsOnly, sendStartedQueriesToPrimary, replicaFor };
export type { ReplicaSet };
