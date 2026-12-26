const Knex = require('knex');
const expect = require('expect.js');
const { Model, ref, raw, knexSnakeCaseMappers } = require('../../../');

// On PostgreSQL, knex sends `$1`, `$2` and so on in place of each `?` of the
// SQL, also a `?` inside a quoted name. objection makes the client quote a
// name with a `?` as `"a\?b"`, which knex sends as `"a?b"`.
describe('a ? in a name', () => {
  class Item extends Model {
    static tableName = 'items';
  }

  // The SQL as knex sends it.
  function sent(query) {
    return query.toKnexQuery().toSQL().toNative().sql;
  }

  describe('on PostgreSQL', () => {
    const pg = Knex({ client: 'pg' });

    it('keeps the ? of an alias, and numbers the values', () => {
      expect(sent(Item.query(pg).select('name as n?x').where('id', 1))).to.equal(
        'select "name" as "n?x" from "items" where "id" = $1',
      );
    });

    it('keeps the ? of a column in where(), orderBy(), insert() and patch()', () => {
      expect(
        sent(Item.query(pg).where('a?b', 'x').orWhereIn('a??b', ['y', 'z']).orderBy('a?b')),
      ).to.equal(
        'select "items".* from "items" where "a?b" = $1 or "a??b" in ($2, $3) order by "a?b" asc',
      );
      expect(sent(Item.query(pg).insert({ 'a?b': 'x', id: 1 }))).to.equal(
        'insert into "items" ("a?b", "id") values ($1, $2) returning "id"',
      );
      expect(sent(Item.query(pg).patch({ 'a?b': 'x' }).where('id', 1))).to.equal(
        'update "items" set "a?b" = $1 where "id" = $2',
      );
    });

    it('keeps the ? of a name in ref(), in a ?? of raw() and with a doubled quote', () => {
      expect(
        sent(
          Item.query(pg)
            .select(ref('t?.a"b'))
            .where(raw('?? = ?', ['c?d', 1])),
        ),
      ).to.equal('select "t?"."a""b" from "items" where "c?d" = $1');
    });

    it('keeps it with the wrapIdentifier of the knex config', () => {
      const snake = Knex({ client: 'pg', ...knexSnakeCaseMappers() });
      expect(sent(Item.query(snake).select('firstName?').where('id', 1))).to.equal(
        'select "first_name?" from "items" where "id" = $1',
      );
    });

    it('leaves a ? of a name written in raw SQL to knex, which takes \\? for it', () => {
      expect(() => sent(Item.query(pg).whereRaw('"a?b" = ?', [1]))).to.throwError(
        /Expected 1 bindings, saw 2/,
      );
      expect(sent(Item.query(pg).whereRaw('"a\\?b" = ?', [1]))).to.equal(
        'select "items".* from "items" where "a?b" = $1',
      );
    });

    it('shows the escape in toSQL(), and the name in toString()', () => {
      const query = Item.query(pg).select('a?b').where('id', 1).toKnexQuery();
      expect(query.toSQL().sql).to.equal('select "a\\?b" from "items" where "id" = ?');
      expect(query.toString()).to.equal('select "a?b" from "items" where "id" = 1');
    });

    it('quotes the names of other knex queries of the client the same way', () => {
      const own = Knex({ client: 'pg' });
      Item.query(own).toKnexQuery();
      expect(own('items').select('a?b').where('id', 1).toSQL().toNative().sql).to.equal(
        'select "a?b" from "items" where "id" = $1',
      );
    });
  });

  for (const client of ['mysql2', 'sqlite3']) {
    it(`leaves the names of ${client} as they are`, () => {
      const knex = Knex({ client, useNullAsDefault: true });
      expect(sent(Item.query(knex).select('name as n?x').where('id', 1))).to.equal(
        'select `name` as `n?x` from `items` where `id` = ?',
      );
    });
  }
});
