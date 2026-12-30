# Transactions

Transactions are atomic and isolated units of work in relational databases. If you are not familiar with transactions, I suggest you read up on them. [The wikipedia article](https://en.wikipedia.org/wiki/Database_transaction) is a good place to start.

## Creating a transaction

In objection, a transaction can be started by calling the [Model.transaction](/api/model/static-methods.html#static-transaction) function:

```js
try {
  const returnValue = await Person.transaction(async trx => {
    // Here you can use the transaction.

    // Whatever you return from the transaction callback gets returned
    // from the `transaction` function.
    return 'the return value of the transaction';
  });
  // Here the transaction has been committed.
} catch (err) {
  // Here the transaction has been rolled back.
}
```

The first argument is a callback that gets called with the transaction object as an argument once the transaction has been successfully started. The transaction object is actually just a [knex transaction object](https://knexjs.org/guide/transactions.html) and you can start the transaction just as well using [knex.transaction](https://knexjs.org/guide/transactions.html) function.

The transaction is committed if the promise returned from the callback is resolved successfully. If the returned Promise is rejected or an error is thrown inside the callback the transaction is rolled back.

The above example works if you have installed a knex instance globally using the `Model.knex()` method. If you haven't, you can pass the knex instance as the first argument to the `transaction` method

```js
const returnValue = await Person.transaction(knex, async trx => { ... })
```

Or just simply use `knex.transaction`

```js
const returnValue = await knex.transaction(async trx => { ... })
```

::: tip
Note: Even if you start a transaction using `Person.transaction` it doesn't mean that the transaction is just for `people`. It's just a normal knex transaction, no matter what model you use to start it. You can even use the `Model` base class if you want.
:::

An alternative way to start a transaction is to use the [Model.startTransaction()](/api/model/static-methods.html#static-starttransaction) method:

```js
const { transaction } = require('objection');

const trx = await Person.startTransaction();

try {
  // If you created the transaction using `Model.startTransaction`, you need
  // commit or rollback the transaction manually.
  await trx.commit();
} catch (err) {
  await trx.rollback();
  throw err;
}
```

The promise of `trx.commit()` rejects when the database fails the commit, and the transaction is rolled back. That happens when the connection is lost, when another node of a Galera cluster or of MySQL's Group Replication changed the same rows, or when a deferred constraint doesn't hold. A `trx.rollback()` after it does nothing. The `commit()` of a transaction from `knex.transaction()` resolves then, and only the promise in `trx.executionPromise` rejects.

A transaction that is neither committed nor rolled back keeps its connection and its locks: see [Transactions that are never finished](#transactions-that-are-never-finished).

There's also a third way to use transactions, which is described in detail [later](#binding-models-to-a-transaction).

## Using a transaction

After you have created a transaction, you need to tell objection which queries should be executed inside that transaction. There are two ways to do that:

1. [By passing the transaction object to each query](/guide/transactions.html#passing-around-a-transaction-object)
2. [By binding models to the transaction](/guide/transactions.html#binding-models-to-a-transaction)

### Passing around a transaction object

The most straightforward way to use a transaction is to explicitly give it to each query you start. [query](/api/model/static-methods.html#static-query), [\$query](/api/model/instance-methods.html#query) and [\$relatedQuery](/api/model/instance-methods.html#relatedquery) accept a transaction as their last argument.

```js
try {
  const theLongNight = await Person.transaction(async trx => {
    const ada = await Person.query(trx).insert({
      name: 'Ada Brook',
      birthDate: '1970-03-02'
    });

    const theLongNight = await ada
      .$relatedQuery('directedMovies', trx)
      .insert({ title: 'The Long Night' });

    return theLongNight;
  });

  console.log('Great success! Both Ada and The Long Night were inserted');
} catch (err) {
  console.log(
    'Something went wrong. Neither Ada nor The Long Night were inserted'
  );
}
```

Note that you can pass either a normal knex instance or a transaction to [query](/api/model/static-methods.html#static-query), [\$relatedQuery](/api/model/instance-methods.html#relatedquery) etc. allowing you to build helper functions and services that can be used with or without a transaction. When a transaction is not wanted, just pass in the normal knex instance (or nothing at all if you have installed the knex object globally using [Model.knex(knex)](/api/model/static-methods.html#static-knex)):

```js
// `db` can be either a transaction or a knex instance or even
// `null` or `undefined` if you have globally set the knex
// instance using `Model.knex(knex)`.
async function insertDirectorAndMovie(director, movie, db) {
  const insertedDirector = await Person.query(db).insert(director);

  return insertedDirector.$relatedQuery('directedMovies', db).insert(movie);
}

// All following four ways to call insertDirectorAndMovie work:

// 1.
const trx = await Person.startTransaction();
await insertDirectorAndMovie(director, movie, trx);
await trx.commit();

// 2.
await Person.transaction(async trx => {
  await insertDirectorAndMovie(director, movie, trx);
});

// 3.
await insertDirectorAndMovie(director, movie, Person.knex());

// 4.
await insertDirectorAndMovie(director, movie);
```

### Binding models to a transaction

The second way to use transactions avoids passing around a transaction object by "binding" model classes to a transaction. You pass all models you want to bind as arguments to the [objection.transaction](/api/objection/#transaction) method and as the last argument you provide a callback that receives **copies** of the models that have been bound to a newly started transaction. All queries started through the bound copies take part in the transaction and you don't need to pass around a transaction object. Note that the models passed to the callback are actual copies of the models passed as arguments to [objection.transaction](/api/objection/#transaction) and starting a query through any other object will **not** be executed inside a transaction.

```js
const { transaction } = require('objection');

try {
  const theLongNight = await transaction(Person, Movie, async (Person, Movie) => {
    // Person and Movie inside this function are bound to a newly
    // created transaction. The Person and Movie outside this function
    // are not! Even if you do `require('./models/Person')` inside this
    // function and start a query using the required `Person` it will
    // NOT take part in the transaction. Only the actual objects passed
    // to this function are bound to the transaction.

    await Person.query().insert({
      name: 'Ada Brook',
      birthDate: '1970-03-02'
    });

    return Movie.query().insert({ title: 'The Long Night' });
  });
} catch (err) {
  console.log(
    'Something went wrong. Neither Ada nor The Long Night were inserted'
  );
}
```

You only need to give the [objection.transaction](/api/objection/#transaction) function the model classes you use explicitly. All the related model classes are implicitly bound to the same transaction:

```js
const { transaction } = require('objection');

try {
  const theLongNight = await transaction(Person, async Person => {
    const ada = await Person.query().insert({
      name: 'Ada Brook',
      birthDate: '1970-03-02'
    });

    // This creates a query using the `Movie` model class but we
    // don't need to give `Movie` as one of the arguments for the
    // transaction function because `ada` is an instance of
    // the `Person` that is bound to a transaction.
    return ada.$relatedQuery('directedMovies').insert({ title: 'The Long Night' });
  });
} catch (err) {
  console.log(
    'Something went wrong. Neither Ada nor The Long Night were inserted'
  );
}
```

The only way you can mess up with the transactions is if you _explicitly_ start a query using a model class that is not bound to the transaction:

```js
const { transaction } = require('objection');
const Person = require('./models/Person');
const Movie = require('./models/Movie');

await transaction(Person, async BoundPerson => {
  // This will be executed inside the transaction.
  const ada = await BoundPerson.query().insert({
    name: 'Ada Brook',
    birthDate: '1970-03-02'
  });

  // OH NO! This query is executed outside the transaction
  // since the `Movie` class is not bound to the transaction.
  await Movie.query().insert({ title: 'The Long Night' });

  // OH NO! This query is executed outside the transaction
  // since the `Person` class is not bound to the transaction.
  // BoundPerson !== Person.
  await Person.query().insert({ name: 'Theo Grant' });
});
```

The transaction object is always passed as the last argument to the callback:

```js
const { transaction } = require('objection');

await transaction(Person, async (Person, trx) => {
  // `trx` is the knex transaction object.
  // It can be passed to `transacting`, `query` etc.
  // methods, or used as a knex query builder.

  const ada = await trx('people').insert({
    name: 'Ada Brook',
    birthDate: '1970-03-02'
  });

  const theLongNight = await Movie.query(trx).insert({
    title: 'The Long Night'
  });

  const northernLights = await Movie.query()
    .transacting(trx)
    .insert({
      title: 'Northern Lights'
    });

  return {
    ada,
    theLongNight,
    northernLights
  };
});
```

Originally we advertised this way of doing transactions as a remedy to the transaction passing plague but it has turned out to be pretty error-prone. This approach is handy for single inline functions that do a handful of operations, but becomes tricky when you have to call services and helper methods that also perform database queries. To get the helpers and service functions to participate in the transaction you need to pass around the bound copies of the model classes. If you `require` the same models in the helpers and start queries through them, they will **not** be executed in the transaction since the required models are not the bound copies, but the original models from which the copies were taken.

## Setting the isolation level

Give knex's config of the transaction after the callback:

```js
const theLongNight = await Person.transaction(
  async (trx) => {
    const ada = await Person.query(trx).insert({ name: 'Ada Brook', birthDate: '1970-03-02' });
    return ada.$relatedQuery('directedMovies', trx).insert({ title: 'The Long Night' });
  },
  { isolationLevel: 'serializable' }
);
```

Every way to start a transaction takes it: `Person.transaction(knex, callback, config)`, `transaction(Person, Movie, callback, config)`, `transaction(knex, callback, config)`, `Person.startTransaction(config)`, `Person.startTransaction(knex, config)` and `transaction.start(Person, config)`.

| Option           | Values                                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `isolationLevel` | `'read uncommitted'`, `'read committed'`, `'repeatable read'`, `'serializable'`, and `'snapshot'` on SQL Server |
| `readOnly`       | `true`: the transaction can read, and its writes fail with an error like "cannot execute INSERT in a read-only transaction" |

The level is set when the transaction starts: knex sends `SET TRANSACTION ISOLATION LEVEL serializable` before `BEGIN` on MySQL and MariaDB, and `BEGIN TRANSACTION ISOLATION LEVEL serializable` on Postgres. So a transaction started in a transaction, which is a savepoint of the outer one and runs at its level, throws when it's given a level or `readOnly`. A `SET TRANSACTION` with `trx.raw()` in the callback fails on MySQL and MariaDB with "Transaction characteristics can't be changed while a transaction is in progress".

What the databases do:

| Database       | Default level     | Notes |
| -------------- | ----------------- | ----- |
| MySQL, MariaDB | `repeatable read` | A transaction can't take both `isolationLevel` and `readOnly`, and throws: knex 3.3 sends them without the comma that MySQL needs. At `serializable`, InnoDB reads the rows of plain selects with shared locks ([InnoDB's levels](https://dev.mysql.com/doc/refman/8.4/en/innodb-transaction-isolation-levels.html)), so transactions wait for each other more, and deadlocks fail one of them with `ER_LOCK_DEADLOCK`. |
| Postgres       | `read committed`  | `read uncommitted` runs as `read committed`. At `serializable`, a transaction that conflicts with another fails with a serialization failure, code `40001` ([Postgres's levels](https://www.postgresql.org/docs/current/transaction-iso.html)). |
| SQLite         | `serializable`    | SQLite has no other level: knex ignores `isolationLevel` and `readOnly`, with a warning, so the same code runs on every database. |
| SQL Server     | `read committed`  | The only database with `'snapshot'`, which throws on the others. Not tested in this fork's CI. |

A transaction that failed with a deadlock or a serialization failure can run again from the start, with `attempts`: see the next section.

## Running again after a deadlock

`attempts` in the config runs the callback again when the database rolled the transaction back to end a deadlock, or because it couldn't serialize it:

```js
const theLongNight = await Person.transaction(
  async (trx) => {
    const ada = await Person.query(trx).findOne({ name: 'Ada Brook' }).forUpdate();
    return ada.$relatedQuery('directedMovies', trx).insert({ title: 'The Long Night' });
  },
  { isolationLevel: 'serializable', attempts: 3 }
);
```

- The callback runs at most `attempts` times, each time in a new transaction, with the model classes bound to it. The default is 1.
- It runs again after these errors only: `ER_LOCK_DEADLOCK` on MySQL and MariaDB, where InnoDB also fails `serializable` transactions with it, `ER_CHECKREAD` on MariaDB (since 5.18.1, see below), `ER_TRANSACTION_ROLLBACK_DURING_COMMIT` on MySQL (since 5.18.1), which fails a commit when another member of a Group Replication group changed the same rows, and `40P01` (deadlock) and `40001` (serialization failure) on Postgres. It reads the code of objection's `DBError` (`err.nativeError.code`) or of the error itself, as for the errors of the commit. On Postgres, every query after the conflict fails with `25P02`, and so does the commit when the callback caught the error. Those count as the conflict too (since 5.22.0). Any other error rejects at once, and so does the conflict of the last attempt.
- Between attempts it waits a few milliseconds, a random time that grows with each attempt, so that the transactions in the conflict don't meet again at once.
- `afterRollback()` callbacks run after each failed attempt, and `afterCommit()` callbacks once, after the commit.
- MariaDB 11.6.2 and newer fail a transaction with `ER_CHECKREAD`, "Record has changed since last read", when it writes or locks a row that another transaction changed after its first read. That's its `innodb_snapshot_isolation` setting, which is on by default there. MySQL and older versions of MariaDB write the row, over a change that the transaction never saw. So code that reads and then writes can start to fail after an upgrade of MariaDB: give its transaction `attempts`, or read the rows with `forUpdate()` in its first query.
- On MySQL and MariaDB, objection sends the writes of the transaction one at a time (since 5.21.0), also those of a `Promise.all()`: the server would run the ones behind a deadlock outside of the transaction, and could keep them. When the callback catches the deadlock, its next queries and the commit fail with the same code, so it runs again too. See [Writes of a transaction are sent one at a time](/fork/mysql.md#writes-of-a-transaction-are-sent-one-at-a-time), also for the transactions of `knex.transaction()`.
- Everything in the callback runs again, so keep emails and calls to other services out of it, or in `afterCommit()`.
- Every way to run a callback takes it: `Person.transaction(knex, callback, config)`, `transaction(Person, Movie, callback, config)`, `transaction(knex, callback, config)` and `$transaction()`. `Person.startTransaction()` and `transaction.start()` reject it: a transaction that you commit yourself has no callback to run again. So does a transaction in a transaction with `attempts` above 1, since the conflict rolls back the outer transaction too.

## Stopping a transaction

`signal` in the config takes an [AbortSignal](https://nodejs.org/api/globals.html#class-abortsignal), and an abort rolls the transaction back. `AbortSignal.timeout()` gives a transaction a time limit, so that it can't hold its connection and its locks for longer:

```js
const paperTrain = await Person.transaction(
  async (trx) => {
    const mia = await Person.query(trx).insert({ name: 'Mia Lund' });
    return mia.$relatedQuery('directedMovies', trx).insert({ title: 'Paper Train' });
  },
  { signal: AbortSignal.timeout(5000) }
);
```

- Every query of the transaction, and of the transactions in it, gets the signal, as with [signal()](/api/query-builder/other-methods.md#signal): on MySQL, MariaDB and PostgreSQL an abort cancels the running query in the database, and the next ones don't run. A query can have a `signal()` of its own too, and stops with the first of the two.
- The transaction rejects with the reason of the signal, and rolls back, also when the callback handled the error of its query, or when the abort came after its last query. An abort after the callback has ended changes nothing.
- A transaction that waits for a connection stops waiting, and its callback never runs.
- The callback itself can't be stopped. If it waits for something else, the transaction ends after that, so give the same signal to `fetch()` and the like. knex's own queries, like `trx.raw()`, finish first too.
- With `attempts`, the signal is one limit for all the attempts.
- Every way to run a callback takes it, also for a transaction in a transaction, where only the inner one rolls back. `Person.startTransaction()` and `transaction.start()` reject it: give the signal to the queries, with `signal()`.

See [Cancelling queries](/recipes/cancelling-queries.md) for a request whose client went away.

## Settings for one transaction

On PostgreSQL, `settings` in the config sets settings of the database for this transaction only, like the tenant that a row-level security policy reads, or a timeout:

```js
const movies = await Movie.transaction(
  (trx) => Movie.query(trx).where('releaseYear', '>', 1980),
  { settings: { 'app.tenant_id': req.user.tenantId, statement_timeout: '5s' } }
);
```

```sql
alter table movies enable row level security;

-- No rows outside a transaction that sets the tenant.
create policy tenant_movies on movies
  using ("tenantId" = nullif(current_setting('app.tenant_id', true), '')::int);
```

- objection sends `select set_config(name, value, true)` for the settings, in one query, after `BEGIN` and before the callback. `true` ends them with the transaction, like `SET LOCAL`, whether it commits or rolls back, so the connection goes back to the pool without them and the next transaction on it doesn't get the tenant.
- The names and the values are bound, not written into the SQL. A value is a string, a number or a boolean, and it reaches PostgreSQL as text. A custom setting needs a dot in its name, like `app.tenant_id`.
- A setting that PostgreSQL rejects, like `statement_timeout: 'soon'`, rolls the transaction back and rejects, before the callback runs.
- Every way to start a transaction takes it: `Person.transaction(callback, config)`, `transaction(knex, callback, config)`, `$transaction()`, `Person.startTransaction(config)` and `transaction.start(knex, config)`, which resolve once the settings are set. With `attempts`, each attempt sets them again.
- Not on a transaction in a transaction: it's a savepoint, and the settings would last until the outer transaction ends.
- PostgreSQL only. MySQL and MariaDB have no setting that ends with the transaction, so it throws there and on the other databases.
- A table owner and a superuser skip row-level security unless the table has `force row level security`, so connect as a role that the policies apply to.

## Immediate transactions on SQLite

knex starts a transaction on SQLite with `BEGIN`, which takes the write lock at the first write, not at the start. A transaction that reads and then writes fails with `SQLITE_BUSY` at its write when another connection wrote in between, at once: waiting can't help, since what it read is out of date. `immediate: true` starts it with `BEGIN IMMEDIATE`, which takes the write lock at the start, so the other writer waits for it, or it waits for the other writer:

```js
const movie = await Movie.transaction(
  async (trx) => {
    const movie = await Movie.query(trx).findById(1);
    return movie.$query(trx).patchAndFetch({ releaseYear: movie.releaseYear + 1 });
  },
  { immediate: true }
);
```

- A transaction waits for the lock up to the driver's busy timeout: 1 second by default with `sqlite3`, and 5 seconds with `better-sqlite3`, whose waits also block the Node.js process. After that, `BEGIN IMMEDIATE` fails with `SQLITE_BUSY` before the callback runs.
- Readers aren't blocked in WAL mode (`PRAGMA journal_mode = WAL`). In the default rollback journal mode, readers can't read while a transaction writes its changes to the file, at the commit.
- Every way to start a transaction takes it: `Person.transaction(callback, config)`, `transaction(knex, callback, config)`, `$transaction()`, `Person.startTransaction(config)` and `transaction.start(knex, config)`, and `attempts` with it.
- Not on a transaction in a transaction: it's a savepoint, which can't take the lock earlier than the transaction it's in.
- SQLite only, so it throws on the other databases. There a transaction waits for the rows that another one writes, and [forUpdate()](/api/query-builder/find-methods.md#forupdate) locks the rows that it reads. `immediate: false` is the default on every database.


## After commit and after rollback

Some work must only happen once the data is really in the database: sending an email, putting a job on a queue, telling a cache. Done inside the transaction callback, it also happens when the transaction rolls back later, and a job that runs at once may not see the rows yet. `trx.afterCommit(callback)` runs the callback after the transaction commits, and `trx.afterRollback(callback)` after it rolls back:

```js
const ada = await Person.transaction(async (trx) => {
  const ada = await Person.query(trx).insert({ name: 'Ada Brook' });

  trx.afterCommit(() => mailer.sendWelcome(ada.email));
  trx.afterRollback(() => uploads.remove(ada.avatarPath));

  await ada.$relatedQuery('directedMovies', trx).insert({ title: 'The Long Night' });

  return ada;
});
// Here the transaction has been committed and the welcome email sent.
```

- The callbacks run one by one, in the order they were registered, and each one is awaited. The promise of `Person.transaction()`, `transaction()`, `trx.commit()` and `trx.rollback()` settles after them.
- A callback that throws or rejects doesn't stop the other callbacks, and doesn't change how the transaction ended: a committed transaction still resolves with its result, and a rolled back one rejects with its own error. The error goes to the `error` function of knex's [log option](https://knexjs.org/guide/#log), wrapped in an error whose `cause` is the original error. Without that option, knex prints it. Catch the error in the callback to handle it yourself.
- The transactions of `Model.transaction()`, `Model.startTransaction()`, `transaction()` and `transaction.start()` have the methods, and so do the nested transactions they start with `trx.transaction()` or `trx.savepoint()`. A transaction from `knex.transaction()` doesn't: use `transaction.afterCommit(trx, callback)` for it (below).
- Registering on a transaction that has already committed or rolled back throws.

### Nested transactions

A nested transaction runs in a savepoint, which only commits with the outermost transaction. So the `afterCommit()` callbacks of a nested transaction run when the outermost transaction commits. If the savepoint rolls back, its `afterCommit()` callbacks are dropped, and its `afterRollback()` callbacks run right away:

```js
await Person.transaction(async (trx) => {
  await Person.query(trx).insert({ name: 'Ada Brook' });
  trx.afterCommit(() => console.log('1. Ada'));

  try {
    await trx.transaction(async (inner) => {
      await Person.query(inner).insert({ name: 'Sam Reed' });
      inner.afterCommit(() => console.log('never: the savepoint rolled back'));
      inner.afterRollback(() => console.log('Sam rolled back'));
      throw new Error('no Sam');
    });
  } catch {}

  await trx.transaction(async (inner) => {
    await Person.query(inner).insert({ name: 'Lia Park' });
    inner.afterCommit(() => console.log('2. Lia'));
  });
});
// Sam rolled back
// 1. Ada
// 2. Lia
```

When the outermost transaction rolls back, the `afterRollback()` callbacks of the nested transactions that were released into it run too, since their rows are rolled back with it.

### Code that may or may not run in a transaction

`transaction.afterCommit(trxOrKnex, callback)` and `transaction.afterRollback(trxOrKnex, callback)` take the transaction as an argument. They work with any knex transaction, also one that knex started, and with code that gets a transaction or a knex instance:

```js
const { transaction } = require('objection');

async function createPerson(attrs, trxOrKnex) {
  const person = await Person.query(trxOrKnex).insert(attrs);
  await transaction.afterCommit(trxOrKnex, () => mailer.sendWelcome(person.email));
  return person;
}
```

Outside a transaction, the insert has already been written: `transaction.afterCommit()` runs the callback right away, and its promise settles with the callback, so an error rejects it. `transaction.afterRollback()` never runs its callback outside a transaction, since there is nothing to roll back. In a transaction, both register the callback like the methods do and resolve right away.

::: tip
With a transaction from `knex.transaction(callback)`, the callbacks still run after the commit, but the promise of `knex.transaction()` doesn't wait for them. `trx.commit()` and `trx.rollback()` do.
:::

## Going on after a query that failed

On MySQL, MariaDB and SQLite, a transaction can go on after most errors of a query, like a unique key that exists, and commit the rest. PostgreSQL can't: every query after the one that failed fails too, and a commit saves nothing. It doesn't call that an error, so objection does. A transaction whose callback caught the error of a query rejects with "The transaction was rolled back instead of committed", with the error of the query as its `cause`. A `trx.commit()` rejects the same way. Since 5.23.0, a transaction of `knex.transaction()` does too, from its first query of a model on; without a callback, only its `trx.executionPromise` rejects. The queries after the one that failed get "current transaction is aborted, commands ignored until end of transaction block" (`25P02`) from PostgreSQL. Since 5.22.0, their `err.nativeError.cause` is the error of the query that failed.

Run a query whose error you handle in a nested transaction, which is a savepoint. That works on every database:

```js
await Person.transaction(async (trx) => {
  try {
    await trx.transaction((nested) => Person.query(nested).insert({ id: 1, name: 'Ada Brook' }));
  } catch (err) {
    if (!(err instanceof UniqueViolationError)) {
      throw err;
    }
  }

  // Still works, and is saved.
  await Person.query(trx).insert({ name: 'Sam Ortiz' });
});
```

Await the nested transaction before the next query of the outer one, as here, and don't run the two in one `Promise.all()`. A savepoint that rolls back undoes everything that the transaction did since the savepoint started, on every database. That includes the queries of the outer transaction that ran meanwhile, although their promises resolved.

A deadlock is different: MySQL and MariaDB roll back the whole transaction for it, also when it happens in a nested one, and so does MariaDB 11.6.2 and newer for `ER_CHECKREAD`. Since 5.21.0, the queries after it fail with "The query didn't run", and the commit rejects with "The transaction was rolled back instead of committed". Both have the deadlock as their `cause`. Before, the commit succeeded without the rows from before the deadlock. Let the error reach the transaction, and use [`attempts`](#running-again-after-a-deadlock) to run it again from the start.

## Transactions that are never finished

A transaction holds a connection of the pool from its start to its commit or rollback, and its row locks too. `Person.transaction(callback)` always ends it: it commits when the callback resolves, and rolls back when it throws. A transaction from `Person.startTransaction()` ends only when the code calls `trx.commit()` or `trx.rollback()`, so a path that returns or throws before them leaves it open:

- **The pool runs out.** Each open transaction keeps one connection. When all of them are taken, every other query waits, and fails after `acquireConnectionTimeout` (60 seconds by default) with `KnexTimeoutError: Knex: Timeout acquiring a connection. The pool is probably full.` On SQLite, knex's pool has one connection, so one open transaction stops every other query of the app.
- **Other writers wait.** The rows it changed stay locked. On MySQL and MariaDB, another transaction that writes them fails after `innodb_lock_wait_timeout`, 50 seconds by default, with "Lock wait timeout exceeded". PostgreSQL waits as long as it takes, unless `lock_timeout` is set. On SQLite, another process can still read, and its writes fail after its busy timeout.
- **A query without `trx` waits for itself.** A query inside the callback that leaves out `trx` runs on another connection of the pool. With one connection left, it waits for the one its own transaction holds, and fails with the same `KnexTimeoutError`. Pass `trx` to every query, or [bind the models](#binding-models-to-a-transaction).

So with `startTransaction()`, end the transaction at the [end of the block](#rolling-back-at-the-end-of-a-block), or in a `finally`. `trx.isCompleted()` tells whether it's already over:

```js
const trx = await Person.startTransaction();

try {
  await Person.query(trx).findById(1).patch({ name: 'Ada' });
  await trx.commit();
} finally {
  if (!trx.isCompleted()) {
    await trx.rollback();
  }
}
```

### Rolling back at the end of a block

With `await using` in place of `const`, a transaction from `startTransaction()` that is still open at the end of the block is rolled back, also after a `return` or an error:

<!-- doc-test: skip: needs Node.js 24 -->

```js
async function rename(id, name) {
  await using trx = await Person.startTransaction();
  const person = await Person.query(trx).findById(id).forUpdate();

  if (person === undefined) {
    return null; // Rolls back.
  }

  await person.$query(trx).patch({ name });
  await trx.commit();
  return person;
}
```

`await using` is part of JavaScript since Node.js 24. TypeScript 5.2 and newer compile it for older versions. It works for `Person.startTransaction()`, `transaction.start()`, the nested `await trx.transaction()`, and [stream()](/api/query-builder/other-methods.md#stream). A transaction with a callback doesn't need it, as it always ends with its callback.

### Finding open transactions

To find transactions that stay open:

- MySQL and MariaDB list them in `information_schema.innodb_trx`, with `trx_started`, the number of locked rows, and the connection id in `trx_mysql_thread_id`.
- On PostgreSQL, their connections have the state `idle in transaction` in `pg_stat_activity`. `idle_in_transaction_session_timeout` makes the server end them after a while. The app still counts the connection as taken until it calls `trx.rollback()`, which then frees it: the queries of the ended transaction fail with "Client has encountered a connection error and is not queryable", and the rest of the pool's queries time out. The `finally` above rolls it back.

## Locks and deadlocks

A transaction alone doesn't stop two users from overwriting each other's changes. See [locking and concurrent updates](/recipes/locking-and-concurrent-updates.md) for version columns, row locks, job queues and retrying after a deadlock.
