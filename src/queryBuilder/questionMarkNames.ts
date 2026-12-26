// knex sends `$1`, `$2` and so on to PostgreSQL in place of each `?` of the
// SQL, also a `?` inside a quoted name: a column or an alias `a?b` became
// `a$1b`, and with a value in the query, the query failed. knex leaves a `\?`
// as a plain `?`, so objection makes the client quote a name with a `?` as
// `"a\?b"`, and knex sends `"a?b"`.
//
// The client quotes every name with `wrapIdentifierImpl()`, which knex calls
// without `this`, and objection replaces it on each client that its queries
// use, once: the client of a knex instance, and the one that knex makes for
// each transaction. A knex query that isn't objection's gets the same quoting
// once objection has used the client.

interface QuotingClient {
  wrapIdentifierImpl?: (value: string) => string;
  positionBindings?: (sql: string) => string;
  [ESCAPES]?: boolean;
}

// Whether objection has looked at the client: true when it quotes the `?` of
// names, false when the client doesn't need it.
const ESCAPES = Symbol('objectionEscapesQuestionMarksOfNames');

// Whether the clients of a class number a `?` inside quotes the way of
// PostgreSQL, and leave `\?` as `?`. Asked once per class.
const NUMBERS_ACROSS_NAMES = new WeakMap<object, boolean>();

const QUESTION_MARKS = /\?/g;

function escapeQuestionMarksOfNames(client: QuotingClient | undefined): void {
  if (client === undefined || client[ESCAPES] !== undefined) {
    return;
  }

  const escapes = numbersAcrossNames(client);

  if (escapes) {
    const quote = client.wrapIdentifierImpl!;

    client.wrapIdentifierImpl = (value: string): string => {
      const name = quote.call(client, value);
      return name.indexOf('?') === -1 ? name : name.replace(QUESTION_MARKS, '\\?');
    };
  }

  client[ESCAPES] = escapes;
}

function numbersAcrossNames(client: QuotingClient): boolean {
  const type = Object.getPrototypeOf(client) as object;
  let answer = NUMBERS_ACROSS_NAMES.get(type);

  if (answer === undefined) {
    answer = false;

    if (
      typeof client.positionBindings === 'function' &&
      typeof client.wrapIdentifierImpl === 'function'
    ) {
      try {
        answer = client.positionBindings('"?" \\?') === '"$1" ?';
      } catch {
        answer = false;
      }
    }

    NUMBERS_ACROSS_NAMES.set(type, answer);
  }

  return answer;
}

export { escapeQuestionMarksOfNames };
