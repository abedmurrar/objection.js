import type { Readable, Transform } from 'node:stream';
import type { KnexLike } from './QueryBuilderOperationSupport';
import { canCancel, type CancellingClient, type KnexQueryLike } from './abortSignal';
import { freeConnection, holdConnection, warnIfStuck, type StreamLoop } from './heldConnections';

// How many milliseconds the server gets to finish a query whose stream ended
// early, before the query is cancelled. A short result has arrived by then, and
// its connection can be used again. A cancelled one costs a new connection.
const TIME_TO_FINISH = 50;

// The text that knex logs when its pool closes the connection, as in
// `runWithSignal()`.
const DISPOSED_BY_STREAM =
  'objection cancelled a query on this connection because its stream() ended before its last row';

interface StreamingClient extends CancellingClient {
  // Set for the client of a transaction.
  transacting?: boolean;
  stream(connection: object, sql: unknown, rows: KnexStream, options: unknown): unknown;
  // Calls the `postProcessResponse` of the knex config.
  postProcessResponse(row: unknown, queryContext: unknown): unknown;
}

// The stream that knex returns, which it pipes the one of the driver to.
type KnexStream = Transform;

// The part of the connections of the drivers that is used here.
interface Connection {
  once(event: string, listener: (err?: Error) => void): unknown;
  removeListener(event: string, listener: (err?: Error) => void): unknown;
}

// The rows of a knex query, as a stream that gives its connection back once,
// after the server has answered the whole query.
//
// knex gives it back as soon as the stream is closed. When a loop stops early,
// the server still sends the rest of the rows then, and the next query of the
// connection waits for them: forever with the `mariadb` driver, which stops
// reading for a closed stream. pg 9 rejects that query. knex also gives the
// connection back a second time, when the query settles. When another query got
// it in between, the pool lent it to two queries at once.
//
// The rows are read from the stream of the driver. knex would copy each of them
// to `rows`, which only tells here how the query ends.
class RowStream {
  declare readonly rows: KnexStream;
  declare readonly client: StreamingClient;
  declare readonly signal: AbortSignal | null;

  // Whether the connection is the one of knex's `connection()`, which is given
  // back by whoever took it.
  declare readonly isConnectionGiven: boolean;
  declare connection: object | null;
  declare loop: StreamLoop | null;

  // The stream of the driver, which knex pipes to `rows`. SQLite has none: knex
  // writes its rows to `rows`.
  declare source: Readable | null;

  // Whether the rows are read from `source`, and not from `rows`.
  declare readsSource: boolean;
  declare readonly queryContext: unknown;

  // Called when there may be rows to read.
  declare onRows: () => void;
  declare readonly notify: () => void;

  // Whether the server has ended the query with an error, or the connection is
  // lost. Resolves `whenFailed`.
  declare failed: boolean;
  declare whenFailed: Promise<void>;
  declare fail: () => void;
  declare ending: Promise<void> | null;
  declare releasing: Promise<unknown> | null;

  constructor(knexQuery: KnexLike, options: object | undefined, signal: AbortSignal | null) {
    const query = knexQuery as unknown as KnexQueryLike;
    const client = query.client as StreamingClient;

    this.client = client;
    this.signal = signal;
    this.isConnectionGiven = query._connection !== undefined;
    this.connection = null;
    this.loop = null;
    this.source = null;
    this.readsSource = false;
    this.queryContext = query.queryContext();
    this.onRows = () => {};
    this.notify = () => this.onRows();
    this.failed = false;
    this.whenFailed = new Promise((resolve) => {
      this.fail = () => {
        this.failed = true;
        resolve();
      };
    });
    this.ending = null;
    this.releasing = null;

    // The runner of the query keeps the client that the query has now.
    query.client = this.createClient();
    this.rows = knexQuery.stream(options) as KnexStream;
    query.client = client;

    // With the connection of `connection()`, the query has started already.
    if (!this.readsSource) {
      this.rows.on('readable', this.notify);
    }
  }

  // The rows that have arrived. There are none before the next `onRows()`, when
  // it returns none.
  read(): unknown[] {
    const { client, queryContext, readsSource } = this;
    const stream = readsSource ? (this.source as Readable) : this.rows;
    const result: unknown[] = [];
    // Not the rows that come meanwhile, so that a batch stays small.
    let left = stream.readableLength;

    // `read()` returns null at the end, and has to be called for the end to come.
    while (!this.rows.destroyed) {
      const row = stream.read();

      if (row === null) {
        break;
      }

      const processed = readsSource ? client.postProcessResponse(row, queryContext) : row;

      // knex leaves out the rows that `postProcessResponse` returns nothing for.
      if (processed !== null && processed !== undefined) {
        result.push(processed);
      }

      // No event comes for the rows that are left, so an empty result has to
      // mean that there are none.
      if (--left <= 0 && result.length > 0) {
        break;
      }
    }

    return result;
  }

  // Reads the rows from the stream of the driver, instead of `rows`. Called
  // while knex pipes it, before any row has come.
  readFrom(source: Readable, rows: KnexStream): void {
    this.readsSource = true;
    source.unpipe(rows);
    rows.removeListener('readable', this.notify);
    source.on('readable', this.notify);

    // The promise of knex settles after the end of `rows`.
    source.once('end', () => {
      if (!rows.destroyed) {
        rows.end();
        rows.resume();
      }
    });
  }

  // Resolves when the connection can take its next query. Never rejects. The
  // rows must have been read to the end, or `rows` destroyed.
  end(): Promise<void> {
    if (this.ending === null) {
      this.ending = this.finish();
    }

    return this.ending;
  }

  // The client of the query, with other ways to start the stream and to give the
  // connection back.
  createClient(): StreamingClient {
    const { client } = this;
    const streaming: StreamingClient = Object.create(client);

    streaming.stream = (connection, sql, rows, options) => {
      // The loop can end, or the signal be aborted, while the query waits for a
      // connection. knex would run it for the closed stream.
      if (rows.destroyed) {
        ignoreErrors(rows);
        throw new Error('stream(): the stream was closed before its query had a connection.');
      }

      this.connection = connection;

      if (isMySqlClient(client)) {
        // knex destroys the stream of the driver when `rows` is closed. The
        // mariadb driver never reads the rest of the rows then, and with mysql2
        // an error in the rest of the rows fails the next query.
        rows.removeAllListeners('pipe');
      }

      rows.once('pipe', (source: Readable) => {
        this.source = source;
        source.once('error', this.fail);
        this.watchConnection(connection as Connection, source, rows);

        if (source.readableObjectMode) {
          this.readFrom(source, rows);
        }
      });

      // Before the stream is sent, whose answer comes with its end.
      const holds = !client.transacting || holdConnection(connection, this);
      const result = client.stream(connection, sql, rows, options) as PromiseLike<unknown>;

      // knex takes it that the driver has told the stream of every error. But it refuses
      // the queries of a transaction that is over by itself, and the loop would wait for
      // a row forever.
      let hasError = false;
      rows.once('error', () => {
        hasError = true;
      });
      result.then(undefined, (err) => {
        if (!hasError) {
          rows.destroy(err);
        }
      });

      return holds ? result : warnIfStuck(connection, result);
    };

    streaming.releaseConnection = (connection) => {
      if (this.releasing === null) {
        this.releasing = this.end().then(() => {
          freeConnection(connection, this);
          return this.isConnectionGiven ? undefined : client.releaseConnection(connection);
        });
      }

      return this.releasing;
    };

    return streaming;
  }

  // Fails the rows when the connection is lost. The drivers only say so on the
  // connection: mysql2 has no other place for a query without a callback, and
  // the stream of PostgreSQL waits for the server to close its cursor.
  watchConnection(connection: Connection, source: Readable, rows: KnexStream): void {
    const lose = (err?: Error): void => {
      this.fail();
      // PostgreSQL may have said why before it closed the connection.
      rows.destroy(source.errored ?? err);
    };

    connection.once('error', lose);
    rows.once('close', () => {
      this.end().then(() => connection.removeListener('error', lose));
    });
  }

  async finish(): Promise<void> {
    const { client, connection, rows, source } = this;

    // Other drivers have no `source` here: SQLite reads every row first.
    if (connection === null || source === null || this.failed || source.readableEnded) {
      return;
    }

    ignoreErrors(rows);
    source.removeListener('readable', this.notify);

    const answered = Promise.race([
      this.whenFailed,
      isMySqlClient(client) ? skipRows(source) : closeCursor(source, connection as Connection),
    ]);

    if (this.mayCancel() && !(await settlesWithin(answered, TIME_TO_FINISH))) {
      await client.cancelQuery(connection).catch(() => {});

      // A cancel that reaches the server after the query has ended could stop
      // the next query of the connection, so the pool doesn't lend it again.
      if (!this.isConnectionGiven) {
        (connection as { __knex__disposed?: string }).__knex__disposed = DISPOSED_BY_STREAM;
      }
    }

    await answered;
  }

  // A transaction goes on after a loop that stops, on the same connection, and
  // PostgreSQL would fail it after a cancel. An abort cancels there too, like
  // that of any other query.
  mayCancel(): boolean {
    if (!canCancel(this.client)) {
      return false;
    }

    return this.signal?.aborted || !(this.client.transacting || this.isConnectionGiven);
  }
}

function isMySqlClient(client: StreamingClient): boolean {
  return client.dialect === 'mysql' || client.dialect === 'mysql2';
}

// knex emits the errors of the query on `rows`, like that of a cancel, also when
// the loop has ended and nobody reads them any more.
function ignoreErrors(rows: Readable): void {
  rows.removeAllListeners('error');
  rows.on('error', () => {});
}

// Reads the rest of the rows without keeping them, also those that the server
// sends before it notices a cancel.
function skipRows(source: Readable): Promise<void> {
  return new Promise((resolve) => {
    source.once('end', resolve);
    source.once('close', resolve);
    source.unpipe();
    source.on('data', () => {});
    source.resume();
  });
}

// The stream of PostgreSQL reads a cursor. It's closed when the server has
// closed the cursor, but not when the connection has ended.
function closeCursor(source: Readable, connection: Connection): Promise<void> {
  return new Promise((resolve) => {
    const settle = (): void => {
      connection.removeListener('end', settle);
      resolve();
    };

    if (!('cursor' in source) || source.closed) {
      resolve();
      return;
    }

    connection.once('end', settle);
    source.once('close', settle);
    source.destroy();
  });
}

function settlesWithin(promise: Promise<void>, milliseconds: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), milliseconds);

    promise.then(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

export { RowStream };
