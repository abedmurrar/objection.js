const Knex = require('knex');
const expect = require('expect.js');
const { guardPlaceholders } = require('../../../lib/queryBuilder/placeholderGuard');

// On PostgreSQL, knex numbers every `?` of the SQL before it sends it, also
// one inside a quoted name. objection gives each `?` of a quoted name a
// backslash when the query runs, which knex takes away again.
describe('a ? in a name on PostgreSQL', () => {
  const pg = Knex({ client: 'pg' });

  // The SQL as knex sends it, after objection's guard and knex's numbering.
  function sent(knex, sql, bindings) {
    const query = { client: knex.client, toSQL: () => ({ sql, bindings }) };
    guardPlaceholders(query);
    return knex.client.positionBindings(query.toSQL().sql);
  }

  it('keeps the ? of a name', () => {
    expect(sent(pg, 'select "name" as "a?b" from "t" where "id" = ?', [1])).to.equal(
      'select "name" as "a?b" from "t" where "id" = $1',
    );
  });

  it('keeps ?? and a doubled quote in a name', () => {
    expect(sent(pg, 'select "a""??b" from "t" where "id" = ?', [1])).to.equal(
      'select "a""??b" from "t" where "id" = $1',
    );
  });

  it('keeps a backslash at the end of a name, which PostgreSQL reads as a character', () => {
    expect(sent(pg, 'select "a\\" as "b?c" from "t" where "id" = ?', [1])).to.equal(
      'select "a\\" as "b?c" from "t" where "id" = $1',
    );
  });

  it('leaves a ? that was escaped already', () => {
    expect(sent(pg, 'select "a\\?b" from "t" where "id" = ?', [1])).to.equal(
      'select "a?b" from "t" where "id" = $1',
    );
  });

  it('leaves the SQL alone when every ? is a value', () => {
    const sql = 'select "a" from "t" where "id" = ? and "b" = ?';
    expect(sent(pg, sql, [1, 2])).to.equal('select "a" from "t" where "id" = $1 and "b" = $2');
  });

  describe('reads strings and comments the way PostgreSQL does', () => {
    // A `"` in these doesn't start a name, and a `?` in them is numbered by
    // knex as before: knex's rule is `\\?` for a `?` that isn't a value.
    const cases = {
      'a string': [
        `select 'x"?' as "a?b" where "id" = ?`,
        `select 'x"$1' as "a?b" where "id" = $2`,
      ],
      'a doubled quote in a string': [
        `select 'it''s "' as "a?b" where "id" = ?`,
        `select 'it''s "' as "a?b" where "id" = $1`,
      ],
      'an E string with an escaped quote': [
        `select E'\\'"' as "a?b" where "id" = ?`,
        `select E'\\'"' as "a?b" where "id" = $1`,
      ],
      'a backslash at the end of a plain string': [
        `select 'a\\' as "b?c" where "id" = ?`,
        `select 'a\\' as "b?c" where "id" = $1`,
      ],
      'a dollar-quoted string': [
        `select $$ " $$ as "a?b" where "id" = ?`,
        `select $$ " $$ as "a?b" where "id" = $1`,
      ],
      'a tagged dollar-quoted string': [
        `select $q$ "$$ $q$ as "a?b" where "id" = ?`,
        `select $q$ "$$ $q$ as "a?b" where "id" = $1`,
      ],
      'a line comment': [
        `select 1 -- "\n as "a?b" where "id" = ?`,
        `select 1 -- "\n as "a?b" where "id" = $1`,
      ],
      'nested block comments': [
        `select 1 /* /* " */ " */ as "a?b" where "id" = ?`,
        `select 1 /* /* " */ " */ as "a?b" where "id" = $1`,
      ],
    };

    for (const [title, [sql, expected]] of Object.entries(cases)) {
      it(title, () => {
        expect(sent(pg, sql, [1])).to.equal(expected);
      });
    }
  });

  it('leaves the SQL of MySQL and SQLite alone', () => {
    for (const client of ['mysql2', 'sqlite3']) {
      const knex = Knex({ client, useNullAsDefault: true });
      const sql = 'select `a?b` from `t` where `id` = ?';
      const query = { client: knex.client, toSQL: () => ({ sql, bindings: [1] }) };
      guardPlaceholders(query);
      expect(query.toSQL().sql).to.equal(sql);
    }
  });
});
