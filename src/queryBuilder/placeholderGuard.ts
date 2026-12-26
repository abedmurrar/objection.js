import type { KnexLike } from './QueryBuilderOperationSupport';

interface CompiledSql {
  sql: string;
  bindings?: readonly unknown[];
}

interface MySqlClientLike {
  dialect?: string;
  driver?: { format?: (sql: string, values: unknown[]) => string };
}

// Whether a knex client's driver puts the values into the SQL itself without
// skipping quoted names: the `mysql` driver and mysql2 before 3.17.0, which
// use `sqlstring`. Asked once per client.
const FORMATS_ACROSS_NAMES = new WeakMap<object, boolean>();

function formatsAcrossNames(client: MySqlClientLike): boolean {
  let answer = FORMATS_ACROSS_NAMES.get(client);

  if (answer === undefined) {
    const format = client.driver?.format;
    answer = false;

    if (typeof format === 'function') {
      try {
        answer = format.call(client.driver, '`?`', [1]) !== '`?`';
      } catch {
        answer = false;
      }
    }

    FORMATS_ACROSS_NAMES.set(client, answer);
  }

  return answer;
}

// knex leaves a `?` of a name in its quotes, like `` `a?b` `` (knex #6632).
// A driver that formats the SQL across quoted names puts the first value
// there instead: with `select('a?b').where('id', value)` and a value from a
// request, the value is SQL. On those drivers, the SQL of each query is
// checked when knex compiles it, before it is sent: `sqlstring` takes each
// run of one or two `?` for a value, in order, and knex writes one `?` for
// each value, so a run more than the values is a `?` that isn't one.
function guardPlaceholders(knexQuery: KnexLike): void {
  const client = (knexQuery as { client?: MySqlClientLike }).client;

  if (client === undefined || client.dialect !== 'mysql' || !formatsAcrossNames(client)) {
    return;
  }

  const query = knexQuery as { toSQL(...args: unknown[]): CompiledSql | CompiledSql[] };
  const toSQL = query.toSQL;

  query.toSQL = function (this: unknown, ...args: unknown[]) {
    const compiled = toSQL.apply(this, args);

    for (const statement of Array.isArray(compiled) ? compiled : [compiled]) {
      assertPlaceholders(statement);
    }

    return compiled;
  };
}

function assertPlaceholders({ sql, bindings }: CompiledSql): void {
  const values = bindings?.length ?? 0;
  let runs = 0;

  for (let i = sql.indexOf('?'); i !== -1; ) {
    let end = i + 1;

    while (sql.charCodeAt(end) === 63) {
      end++;
    }

    if (end - i <= 2) {
      runs++;
    }

    i = sql.indexOf('?', end);
  }

  if (runs !== values) {
    throw new Error(
      `The SQL has a "?" that isn't a value, like in a column name such as "a?b". This MySQL driver puts the values into the SQL itself and doesn't skip quoted names, so it would put a value in its place. Leave "?" out of names, or use mysql2 3.17.0 or newer.`,
    );
  }
}

export { guardPlaceholders };
