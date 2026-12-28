import { warnOnce } from '../utils/warning';

// Warns when a query of a transaction can never run, because it waits for a `stream()`
// of the same transaction, whose loop waits for the query. A transaction has one
// connection, and the stream holds it until its last row.
//
// With few rows, they have all arrived before the query, and it works. So the code
// passes its tests, and hangs with the rows of production.
//
// It isn't an error: a query that starts in the loop and is awaited after it runs when
// the stream has ended.

const TIME_WITHOUT_ROW = 5000;

// The loop over a stream. While it runs its body, `models` and `index` stay the same,
// and nobody waits for a row.
interface StreamLoop {
  readonly modelName: string;
  readonly models: unknown[];
  readonly index: number;
  readonly waiting: unknown[];
}

// The connections of transactions that a stream holds. The loop is null until it starts.
const holders = new WeakMap<object, { loop: StreamLoop | null }>();

// False when another stream holds the connection already.
function holdConnection(connection: object, holder: { loop: StreamLoop | null }): boolean {
  if (holders.has(connection)) {
    return false;
  }

  holders.set(connection, holder);
  return true;
}

function freeConnection(connection: object, holder: { loop: StreamLoop | null }): void {
  if (holders.get(connection) === holder) {
    holders.delete(connection);
  }
}

// Returns `answer`, the one of a query that was sent on `connection`.
function warnIfStuck<T extends PromiseLike<unknown>>(connection: unknown, answer: T): T {
  const holder = holders.get(connection as object);
  const loop = holder?.loop;

  if (holder && loop) {
    const { models, index } = loop;

    const timer = setTimeout(() => {
      const isStuck =
        holders.get(connection as object) === holder &&
        loop.waiting.length === 0 &&
        loop.models === models &&
        loop.index === index;

      if (isStuck) {
        warnOnce(
          `A query waits for the end of the stream() of ${loop.modelName} in the same transaction, and the loop over the stream has taken no row for ${TIME_WITHOUT_ROW / 1000} seconds. A transaction has one connection, so when the loop awaits the query, both wait forever. Read the rows before the query, or run one of the two outside of the transaction. See https://abedmurrar.github.io/objection.js/recipes/streaming.html#in-a-transaction`,
          'OBJECTION_QUERY_BEHIND_STREAM',
        );
      }
    }, TIME_WITHOUT_ROW);

    timer.unref();
    const stop = () => clearTimeout(timer);
    answer.then(stop, stop);
  }

  return answer;
}

export { freeConnection, holdConnection, warnIfStuck };
export type { StreamLoop };
