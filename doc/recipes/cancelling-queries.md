# Cancelling queries

A query that nobody waits for anymore still holds a connection and keeps the database busy: the client of a request went away, or the request ran out of time. [signal()](/api/query-builder/other-methods.md#signal) takes an [AbortSignal](https://nodejs.org/api/globals.html#class-abortsignal), the same one that `fetch()` takes, and stops the query when the signal is aborted. On MySQL, MariaDB and PostgreSQL the query is cancelled in the database too.

## When the client goes away

Abort a controller when the request closes before its response is sent, and give its signal to the queries of the request. The examples use the [example schema](/guide/example-schema.md):

```js
// With Express: `router.get('/people', (req, res) => listPeople(req, res))`.
async function listPeople(req, res) {
  const controller = new AbortController();
  res.on('close', () => controller.abort());

  const people = await Person.query()
    .withGraphFetched('actedIn.reviews')
    .orderBy('id')
    .signal(controller.signal);

  res.json(people);
}
```

<!-- doc-test: run
const { EventEmitter } = require('node:events');
const res = Object.assign(new EventEmitter(), { json(body) { this.body = body; } });
await listPeople({}, res);
if (res.body.length !== 6 || !Array.isArray(res.body[0].actedIn)) {
  throw new Error(`unexpected response: ${JSON.stringify(res.body).slice(0, 200)}`);
}
-->

The signal reaches every query that the query starts: here the queries of `actedIn` and of their `reviews`. A query that hasn't started when the signal is aborted doesn't run, and the one that runs is stopped. The query rejects with `signal.reason`, an `AbortError` unless `abort()` was given a reason of its own.

## A time limit

`AbortSignal.timeout()` aborts after a time, and `AbortSignal.any()` aborts with the first of several signals, so a request can stop at its deadline or when the client goes away, whichever comes first:

```js
const signal = AbortSignal.any([AbortSignal.timeout(5000), new AbortController().signal]);
const movies = await Movie.query().where('releaseYear', '>', 2000).signal(signal);
```

The reason of `AbortSignal.timeout()` is a `TimeoutError`. A slow query on MySQL, MariaDB or PostgreSQL is cancelled in the database when the time is up:

<!-- doc-test: only mysql postgres -->
```js
const sleep = knex.client.dialect === 'postgresql' ? 'pg_sleep(2)' : 'sleep(2)';

const timedOut = await Movie.query()
  .select('*', raw(`${sleep} as slow`))
  .first()
  .signal(AbortSignal.timeout(100))
  .catch((err) => err);

console.log(timedOut.name); // TimeoutError
```

<!-- doc-test: run
if (typeof timedOut !== 'undefined' && timedOut.name !== 'TimeoutError') {
  throw new Error(`expected a TimeoutError, got ${timedOut}`);
}
-->

[timeout()](/api/query-builder/other-methods.md#timeout) gives each query its own time instead. A signal is one deadline for all the queries that share it.

## Telling an abort from an error

The reason of the signal is what the query rejects with, so compare with it, or with `signal.aborted`:

```js
const controller = new AbortController();
controller.abort();

try {
  await Person.query().signal(controller.signal);
} catch (err) {
  if (controller.signal.aborted && err === controller.signal.reason) {
    // Nobody waits for the result: nothing to report.
  } else {
    throw err;
  }
}
```

## Writes

A cancelled write may have been done already: the database could have finished it before the cancel arrived. Writes that must happen together go in a transaction. With the signal in its config, the signal reaches every query of the transaction, and an abort [rolls it back](/guide/transactions.md#stopping-a-transaction):

```js
const controller = new AbortController();

try {
  await Person.transaction(
    async (trx) => {
      const person = await Person.query(trx).insert({ name: 'Mia Lund' });
      controller.abort();
      await person.$relatedQuery('actedIn', trx).relate(1);
    },
    { signal: controller.signal }
  );
} catch (err) {
  console.log(err.name); // AbortError
}

console.log(await Person.query().where('name', 'Mia Lund').resultSize()); // 0
```

<!-- doc-test: run
if ((await Person.query().where('name', 'Mia Lund').resultSize()) !== 0) {
  throw new Error('the aborted transaction left a row');
}
-->

## Streams

[stream()](/api/query-builder/other-methods.md#stream) ends its query when the signal is aborted, and the loop rejects with the reason, also for the models it has read and not yet given:

```js
const controller = new AbortController();
const names = [];

try {
  for await (const person of Person.query().orderBy('id').signal(controller.signal).stream()) {
    names.push(person.name);

    if (names.length === 2) {
      controller.abort();
    }
  }
} catch (err) {
  console.log(err.name, names.length); // AbortError 2
}
```

<!-- doc-test: run
if (names.length !== 2) {
  throw new Error(`the stream gave ${names.length} people`);
}
-->

## What happens to the connection

When every connection of the pool is in use, a query waits for one. An abort ends that wait too: the query rejects right away and never runs, so the requests that were given up don't add to the load of a busy database.

On MySQL and MariaDB the cancel is `KILL QUERY`, on PostgreSQL `pg_cancel_backend()`, each sent on a connection of its own. The connection of the cancelled query is closed afterwards instead of being lent again, because a cancel that reaches the database late could stop the next query on it. knex logs a line when its pool closes it:

```
Connection Error: objection cancelled a query on this connection because its AbortSignal was aborted
```

The line of a `stream()` ends with "because its stream() ended before its last row". A loop that [stops early](/recipes/streaming.html#stopping-early) can cause it too, without a signal.

The `log.warn` option of the knex config receives these lines, to send them elsewhere or leave them out.

SQLite and the other databases can't cancel a running query: it finishes, and then the query rejects with the reason. The queries that haven't started still don't run.
