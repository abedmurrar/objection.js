# Locking and concurrent updates

Two people open the same movie, both save, and the first one's change is gone. This page shows how to prevent that, from the cheapest way to the strictest, and how to share a queue of jobs between workers. The examples use the [example schema](/guide/example-schema.md).

| You want to | Use |
| --- | --- |
| add to a number, or flip a status | [one update](#let-the-database-do-it) |
| save a form that was open for a while | [a version column](#a-version-column) |
| read a row, decide, then write it | [forUpdate()](#locking-the-row) |
| hand out jobs to several workers | [skipLocked()](#a-queue-of-jobs) |
| run a task on one server at a time, where there's no row to lock | [an advisory lock](#advisory-locks) |

## Let the database do it

Reading a value, changing it in JavaScript and writing it back loses updates that happen in between. An expression in the `patch()` doesn't:

```js
// Wrong: another request can change the runtime between the two queries.
const movie = await Movie.query().findById(1);
await movie.$query().patch({ runtimeMinutes: movie.runtimeMinutes + 13 });

// Right: one query, and the database adds.
await Movie.query()
  .findById(1)
  .patch({ runtimeMinutes: Movie.ref('runtimeMinutes').plus(13) });
```

A condition works the same way. Only one of two requests at the same time gets the free slot, and the other one gets a count of 0:

```js
const updated = await Movie.query().findById(3).whereNull('releaseYear').patch({ releaseYear: 2027 });

if (updated === 0) {
  console.log('Somebody else has set the year');
}
```

## A version column

A lock can't stay open while a person fills in a form. Instead, count the changes of each row, and only save when the row still has the version that the form was opened with. This is called optimistic locking:

```js
await knex.schema.alterTable('movies', (table) => {
  table.integer('version').notNullable().defaultTo(1);
});

async function saveMovie({ id, version, ...changes }) {
  const updated = await Movie.query()
    .findById(id)
    .where('version', version)
    .patch({ ...changes, version: Movie.ref('version').plus(1) });

  if (updated === 0) {
    // Changed by someone else since it was read, or deleted.
    const error = new Error('The movie was changed by someone else. Reload it and try again.');
    error.statusCode = 409;
    throw error;
  }
}
```

The client gets the `version` with the movie, and sends it back when it saves:

```js
const { id, version } = await Movie.query().findById(1);

await saveMovie({ id, version, title: 'The Longest Night' }); // the first one saves

try {
  await saveMovie({ id, version, title: 'A Long Night' }); // the second one is told
} catch (err) {
  console.log(err.statusCode); // 409
}
```

This only protects writes that check the version, so make every write of the table go through `saveMovie()`.

The plugin [@abedmurrar/objection-optimistic-lock](/guide/plugins.md#objection-optimistic-lock) does this for every write of a model: each update raises the version, and a write that gives the version it read, like `movie.$query().patch()` or a patch with `version` in its data, rejects with an `OptimisticLockError` whose `statusCode` is 409. `upsertGraph()` checks each row that it patches.

## Locking the row

When code has to read a row and decide before it writes, lock the row in a transaction. [forUpdate()](/api/query-builder/find-methods.html#forupdate) makes others who want to lock or change the row wait until the transaction ends:

```js
const maxReviews = 3;

async function addReview(movieId, review) {
  return Movie.transaction(async (trx) => {
    const movie = await Movie.query(trx).findById(movieId).forUpdate().throwIfNotFound();
    const count = await movie.$relatedQuery('reviews', trx).resultSize();

    if (count >= maxReviews) {
      throw new Error('This movie has enough reviews');
    }

    return movie.$relatedQuery('reviews', trx).insert(review);
  });
}

await addReview(1, { score: 8 });
```

Without the lock, two requests could both count 2 reviews and both insert one. The lock on the movie makes them take turns.

- Pass `trx` to every query. A lock without a transaction is released as soon as its query ends.
- Lock first, and read after it. On MySQL and MariaDB, the first plain read of a transaction decides what its later plain reads see, so a count from before the lock stays old.
- Everybody who adds reviews has to lock the movie. A plain read doesn't wait for a lock.
- Keep the transaction short, and don't call another service inside it: the others are waiting.
- `forUpdate()` locks the rows of the main query, not the relations that `withGraphFetched()` loads.
- SQLite has no row locks, as it allows one writer at a time. `forUpdate()` does nothing there.

`noWait()` fails right away instead of waiting, for a user who'd rather hear "somebody is editing this":

<!-- doc-test: only postgres mysql -->

```js
await Movie.transaction(async (trx) => {
  const movie = await Movie.query(trx).findById(1).forUpdate().noWait();
  await movie.$query(trx).patch({ runtimeMinutes: 130 });
});
```

## A queue of jobs

[skipLocked()](/api/query-builder/find-methods.html#skiplocked) passes over the rows that others have locked. Several workers can then take jobs from one table, and no two of them get the same job:

```js
await knex.schema.createTable('jobs', (table) => {
  table.increments('id').primary();
  table.string('task').notNullable();
  table.string('status').notNullable().defaultTo('waiting');
  table.index(['status', 'id']);
});

class Job extends Model {
  static tableName = 'jobs';
}

await Job.query().insert([{ task: 'resize poster 1' }, { task: 'resize poster 2' }]);
```

<!-- doc-test: only postgres mysql -->

```js
async function takeJob() {
  return Job.transaction(async (trx) => {
    const job = await Job.query(trx)
      .where('status', 'waiting')
      .orderBy('id')
      .limit(1)
      .first()
      .forUpdate()
      .skipLocked();

    if (job) {
      await job.$query(trx).patch({ status: 'running' });
    }

    return job;
  });
}

const jobs = await Promise.all([takeJob(), takeJob()]);
console.log(jobs[0].id !== jobs[1].id); // true
```

Keep the `limit(1)`. `first()` only picks the first row of the result, so without the limit, one worker locks every waiting job, and the others get nothing.

MySQL can end one of two `takeJob()` calls with a deadlock when many workers ask at once, so [retry it](#retrying-after-a-deadlock).

The transaction only marks the job. The work itself comes after it, so that a slow job doesn't hold a lock and a connection. A worker that crashes leaves its job `running`: store when it started, and put old ones back to `waiting`.

`skipLocked()` needs MySQL 8, MariaDB 10.6 or Postgres, and knex throws on SQLite. It works after `forShare()` too, which on MySQL compiles to `for share skip locked`.

## Advisory locks

An advisory lock is a lock on a name instead of a row, for work that has no row to lock: a nightly report that only one server builds, or an import that mustn't run twice. The database only checks the lock when code asks for it, so every server that runs the task has to take it.

### MySQL and MariaDB

`GET_LOCK(name, seconds)` takes the lock, waiting up to that many seconds for it. It returns 1 when it has the lock and 0 when the wait ran out. `RELEASE_LOCK(name)` gives it back:

<!-- doc-test: only mysql -->

```js
async function withLock(name, work) {
  return Movie.transaction(async (trx) => {
    const [[{ locked }]] = await trx.raw('select get_lock(?, 0) as locked', [name]);

    if (locked !== 1) {
      throw new Error(`${name} is running somewhere else`);
    }

    try {
      return await work(trx);
    } finally {
      await trx.raw('select release_lock(?)', [name]);
    }
  });
}

const results = await Promise.allSettled([
  withLock('app:nightly-report', () => new Promise((resolve) => setTimeout(resolve, 200))),
  withLock('app:nightly-report', () => new Promise((resolve) => setTimeout(resolve, 200))),
]);

// [ 'fulfilled', 'rejected' ]
console.log(results.map((result) => result.status).sort());
```

<!-- doc-test: run
if (typeof results !== 'undefined') {
  require('node:assert/strict').deepEqual(
    results.map((result) => result.status).sort(),
    ['fulfilled', 'rejected'],
  );
}
-->

- **The lock belongs to the connection, not to the transaction.** It stays after the commit, held by the connection that went back to the pool, until `RELEASE_LOCK()` or until that connection closes. Release it in a `finally`. The transaction is only there to run both statements on one connection: two `knex.raw()` calls can get two connections of the pool, and `RELEASE_LOCK()` on the other one returns 0 and frees nothing.
- **Don't call it in a model query.** `Movie.query().select(raw('get_lock(?, 0)', [name]))` runs it once per row. A connection can take a lock it already has, and each time counts, so 3 rows take it 3 times, and it's free after 3 `RELEASE_LOCK()` calls. Call it with `trx.raw()`, as above.
- **The names are shared by the whole server**, by every database on it. Start them with the name of the app. MySQL throws for a name longer than 64 characters.
- A negative number of seconds waits as long as it takes. `GET_LOCK()` returns `NULL` on an error, so compare with 1, as above.

### PostgreSQL

`pg_advisory_xact_lock(key)` takes a lock that ends with the transaction, at its commit or rollback, so it can't stay behind on a connection of the pool. `pg_try_advisory_xact_lock(key)` doesn't wait: it returns `false` when somebody else has the lock. The key is a number, and `hashtextextended(name, 0)` turns a name into one:

<!-- doc-test: only postgres -->

```js
const built = await Movie.transaction(async (trx) => {
  const {
    rows: [{ locked }],
  } = await trx.raw('select pg_try_advisory_xact_lock(hashtextextended(?, 0)) as locked', [
    'app:nightly-report',
  ]);

  if (!locked) {
    return false;
  }

  // Build the report here, with trx.
  return true;
});
```

<!-- doc-test: run
if (typeof built !== 'undefined') {
  require('node:assert/strict').equal(built, true);
}
-->

Two names can get the same key, which with 64 bits is rare. `pg_advisory_lock()` without `xact` belongs to the connection, like `GET_LOCK()`, and stays on a connection of the pool until `pg_advisory_unlock()`.

SQLite has no advisory locks: it allows one writer at a time, and a transaction that writes waits for the others.

## Retrying after a deadlock

Two transactions that wait for each other's locks are a deadlock. The database ends it by failing one of them, and rolls that one back, so it's safe to run again from the start. `attempts` does that: the callback runs again in a new transaction, up to 3 times in all here:

```js
await Movie.transaction(
  async (trx) => {
    await Movie.query(trx).findById(1).patch({ runtimeMinutes: 128 });
    await Movie.query(trx).findById(2).patch({ runtimeMinutes: 102 });
  },
  { attempts: 3 }
);
```

<!-- doc-test: run
let runs = 0;
const result = await Movie.transaction(
  async () => {
    if (++runs < 3) {
      throw Object.assign(new Error('deadlock'), { nativeError: { code: 'ER_LOCK_DEADLOCK' } });
    }
    return 'done';
  },
  { attempts: 3 }
);
if (runs !== 3 || result !== 'done') {
  throw new Error('attempts should have run the callback 3 times');
}
-->

It runs again after a deadlock on MySQL and MariaDB (`ER_LOCK_DEADLOCK`, also how InnoDB fails a `serializable` transaction), after a write of a row that another transaction changed on MariaDB 11.6.2 and newer (`ER_CHECKREAD`), and after a deadlock (`40P01`) or a serialization failure (`40001`) on Postgres. Any other error is thrown at once, and so is the conflict of the last attempt. Between the attempts it waits a few milliseconds, a random time, so that the two transactions don't meet again at once. See [Running again after a deadlock](/guide/transactions.md#running-again-after-a-deadlock).

The whole callback runs again, not only the query that failed, since its earlier queries were rolled back. On MySQL and MariaDB that needs one write at a time: queries that a `Promise.all()` has already sent run after the rollback, and may stay, see [Running again after a deadlock](/guide/transactions.md#running-again-after-a-deadlock). Don't send emails or call other services inside, as they'd happen twice: use [`trx.afterCommit()`](/guide/transactions.md#after-commit-and-after-rollback), which runs once, after the commit that succeeded.

Deadlocks get rare when every transaction locks its rows in the same order, for example by id.

## Related recipes

- [Transactions](/guide/transactions.md)
- [Error handling](/recipes/error-handling.md): the error classes and their properties
- [Upserts and bulk writes](/recipes/upserts-and-bulk-writes.md): counters without locks
