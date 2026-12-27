import { getDialect, isMariaDb, isMySql, isPostgres, isSqlite } from '../utils/knexUtils';

// `explain()`: the plan of a query, from the database. The query is compiled
// as usual, and its SQL runs after the `EXPLAIN` of the database, with the same
// bindings, connection and transaction.

interface ExplainOptions {
  // Runs the query and adds what happened: `EXPLAIN ANALYZE` on MySQL and
  // PostgreSQL, `ANALYZE` on MariaDB.
  analyze?: boolean;
  format?: string;
}

// The formats of each database. Only these names reach the SQL.
const FORMATS: Record<string, readonly string[]> = {
  mysql: ['tree', 'json', 'traditional'],
  mariadb: ['json'],
  postgres: ['text', 'json', 'yaml', 'xml'],
};

function explainPrefix(knex: unknown, options: ExplainOptions, isFind: boolean): string {
  const { analyze = false, format } = options;

  for (const key of Object.keys(options)) {
    if (key !== 'analyze' && key !== 'format') {
      throw new Error(`explain(): unknown option "${key}". Use analyze and format.`);
    }
  }

  if (analyze && !isFind) {
    throw new Error(
      'explain({ analyze: true }) runs the query, so it only takes selects, not writes.',
    );
  }

  if (isSqlite(knex)) {
    if (analyze || format !== undefined) {
      throw new Error('explain() on SQLite is EXPLAIN QUERY PLAN, which has no analyze or format.');
    }

    return 'EXPLAIN QUERY PLAN ';
  }

  const database = isMariaDb(knex)
    ? 'mariadb'
    : isMySql(knex)
      ? 'mysql'
      : isPostgres(knex)
        ? 'postgres'
        : null;

  if (database === null) {
    throw new Error(
      `explain() works on MySQL, MariaDB, PostgreSQL and SQLite, not ${getDialect(knex)}.`,
    );
  }

  const formats = FORMATS[database];

  if (format !== undefined && !formats.includes(format)) {
    throw new Error(
      `explain(): the format on ${database} is one of ${formats.join(', ')}, not ${format}.`,
    );
  }

  // A plain `EXPLAIN` is a tree since MySQL 9.5, and was rows before it. Naming
  // the format gives the rows on every version. `EXPLAIN ANALYZE` has no such
  // format.
  const name = format ?? (database === 'mysql' && !analyze ? 'traditional' : null);
  const FORMAT = name === null ? null : name.toUpperCase();

  if (database === 'postgres') {
    const parts = [analyze ? 'ANALYZE' : null, FORMAT && `FORMAT ${FORMAT}`].filter(Boolean);
    return parts.length === 0 ? 'EXPLAIN ' : `EXPLAIN (${parts.join(', ')}) `;
  }

  const keyword = !analyze ? 'EXPLAIN' : database === 'mariadb' ? 'ANALYZE' : 'EXPLAIN ANALYZE';
  return FORMAT === null ? `${keyword} ` : `${keyword} FORMAT=${FORMAT} `;
}

export { explainPrefix, type ExplainOptions };
