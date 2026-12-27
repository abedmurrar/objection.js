const Knex = require('knex');
const expect = require('expect.js');
const { explainPrefix } = require('../../../lib/queryBuilder/explain');

describe('explain() SQL', () => {
  const mysql = Knex({ client: 'mysql2' });
  const mariadb = Knex({ client: 'mysql2', version: '10.6.28-MariaDB' });
  const pg = Knex({ client: 'pg' });
  const sqlite = Knex({ client: 'sqlite3', useNullAsDefault: true });

  it('is the EXPLAIN of each database', () => {
    const cases = [
      [mysql, {}, 'EXPLAIN FORMAT=TRADITIONAL '],
      [mariadb, {}, 'EXPLAIN '],
      [mysql, { format: 'tree' }, 'EXPLAIN FORMAT=TREE '],
      [mysql, { analyze: true }, 'EXPLAIN ANALYZE '],
      [mysql, { analyze: true, format: 'json' }, 'EXPLAIN ANALYZE FORMAT=JSON '],
      [pg, {}, 'EXPLAIN '],
      [pg, { analyze: true, format: 'json' }, 'EXPLAIN (ANALYZE, FORMAT JSON) '],
      [pg, { format: 'yaml' }, 'EXPLAIN (FORMAT YAML) '],
      [sqlite, {}, 'EXPLAIN QUERY PLAN '],
    ];

    for (const [knex, options, prefix] of cases) {
      expect(explainPrefix(knex, options, true)).to.equal(prefix);
    }
  });

  it('MariaDB has ANALYZE and FORMAT=JSON, and no tree', () => {
    expect(explainPrefix(mariadb, { analyze: true, format: 'json' }, true)).to.equal(
      'ANALYZE FORMAT=JSON ',
    );
    expect(() => explainPrefix(mariadb, { format: 'tree' }, true)).to.throwException(
      /^explain\(\): the format on mariadb is one of json, not tree\.$/,
    );
  });

  it('only names from the list reach the SQL', () => {
    for (const format of ['x; drop table movies', 'TREE', 'json ']) {
      expect(() => explainPrefix(mysql, { format }, true)).to.throwException(
        /^explain\(\): the format on mysql is one of /,
      );
    }

    expect(() => explainPrefix(mysql, { analyse: true }, true)).to.throwException(
      /unknown option "analyse"/,
    );
    expect(() => explainPrefix(sqlite, { analyze: true }, true)).to.throwException(
      /EXPLAIN QUERY PLAN/,
    );
    expect(() => explainPrefix(Knex({ client: 'mssql' }), {}, true)).to.throwException(/not mssql/);
  });

  it('analyze takes only selects', () => {
    expect(() => explainPrefix(pg, { analyze: true }, false)).to.throwException(
      /only takes selects/,
    );
    expect(explainPrefix(pg, {}, false)).to.equal('EXPLAIN ');
  });
});
