const Knex = require('knex');
const expect = require('expect.js');
const { Model, ref, raw, fn, val } = require('../../../');

// Names and other strings that a request could fill, given to every method
// that writes them into the SQL. Each query either throws or keeps the whole
// string where it belongs: inside the quotes of a name, a string literal, a
// binding or a comment. In the week of 5.14.1, four knex injections came this
// way: the `nulls` of `orderBy()`, `$` patterns in `:name:` bindings, `?` in
// names with older MySQL drivers, and empty `havingIn()` lists.
//
// The check compiles each query with a plain name and with each hostile one,
// and compares the two after masking every quoted name, string literal and
// comment. A string that got out of its quotes changes what's left.
describe('hostile names and strings', () => {
  const PLAIN = 'zzname';
  const HOSTILE = [
    'a"b',
    'a`b',
    "a'b",
    'a?b',
    'a??b',
    "a$'b",
    'a$&b',
    'a$`b',
    'a--b',
    'a#b',
    'a/*b',
    'a*/b',
    'a*/ select 1 /*b',
    'a\\b',
    'a;b',
    'a)b',
    'a(b',
    'a,b',
    'a\nb',
    'last, (select 1)',
    "b$'  , (select 1) --",
  ];

  // A direction or `nulls` value that isn't plain stands for the plain one.
  const or = (n, plain) => (n === PLAIN ? plain : n);

  const CASES = {
    'select(n)': (Q, n) => Q.query().select(n),
    'select([n])': (Q, n) => Q.query().select([n]),
    'select(t.n)': (Q, n) => Q.query().select(`t.${n}`),
    'select(id as n)': (Q, n) => Q.query().select(`id as ${n}`),
    'select({ n: id })': (Q, n) => Q.query().select({ [n]: 'id' }),
    'select({ x: n })': (Q, n) => Q.query().select({ x: n }),
    'columns(n)': (Q, n) => Q.query().columns(n),
    'first(n)': (Q, n) => Q.query().first(n),
    'distinct(n)': (Q, n) => Q.query().distinct(n),
    'count(n)': (Q, n) => Q.query().count(n),
    'count(id as n)': (Q, n) => Q.query().count(`id as ${n}`),
    'count({ n: id })': (Q, n) => Q.query().count({ [n]: 'id' }),
    'sum(n)': (Q, n) => Q.query().sum(n),
    'max(n)': (Q, n) => Q.query().max(n),
    'where(n, 1)': (Q, n) => Q.query().where(n, 1),
    'where({ n: 1 })': (Q, n) => Q.query().where({ [n]: 1 }),
    'where(id, operator n, 1)': (Q, n) => Q.query().where('id', or(n, '='), 1),
    'whereIn(n)': (Q, n) => Q.query().whereIn(n, [1, 2]),
    'whereNotIn(n)': (Q, n) => Q.query().whereNotIn(n, [1]),
    'whereNull(n)': (Q, n) => Q.query().whereNull(n),
    'whereBetween(n)': (Q, n) => Q.query().whereBetween(n, [1, 2]),
    'whereLike(n)': (Q, n) => Q.query().whereLike(n, 'x%'),
    'whereColumn(n, id)': (Q, n) => Q.query().whereColumn(n, 'id'),
    'whereComposite([n, id])': (Q, n) => Q.query().whereComposite([n, 'id'], [1, 2]),
    'whereInComposite([n, id])': (Q, n) => Q.query().whereInComposite([n, 'id'], [[1, 2]]),
    'orderBy(n)': (Q, n) => Q.query().orderBy(n),
    'orderBy(n, desc, last)': (Q, n) => Q.query().orderBy(n, 'desc', 'last'),
    'orderBy(id, direction n)': (Q, n) => Q.query().orderBy('id', or(n, 'desc')),
    'orderBy(id, desc, nulls n)': (Q, n) => Q.query().orderBy('id', 'desc', or(n, 'last')),
    'orderBy([{ column: n }])': (Q, n) => Q.query().orderBy([{ column: n, order: 'desc' }]),
    'orderBy([{ order: n }])': (Q, n) =>
      Q.query().orderBy([{ column: 'id', order: or(n, 'desc') }]),
    'groupBy(n)': (Q, n) => Q.query().groupBy(n),
    'having(n)': (Q, n) => Q.query().groupBy('id').having(n, '>', 1),
    'having(id, operator n, 1)': (Q, n) => Q.query().groupBy('id').having('id', or(n, '>'), 1),
    'havingIn(n)': (Q, n) => Q.query().groupBy('id').havingIn(n, [1]),
    'havingIn(n, [])': (Q, n) => Q.query().groupBy('id').havingIn(n, []),
    'join(n)': (Q, n) => Q.query().join(n, `${n}.id`, 't.id'),
    'leftJoin(u, u.n, t.id)': (Q, n) => Q.query().leftJoin('u', `u.${n}`, 't.id'),
    'joinRelated(parent, { alias: n })': (Q, n) => Q.query().joinRelated('parent', { alias: n }),
    'joinRelated(parent as n)': (Q, n) => Q.query().joinRelated(`parent as ${n}`),
    'from(n)': (Q, n) => Q.query().from(n),
    'withSchema(n)': (Q, n) => Q.query().withSchema(n),
    'alias(n)': (Q, n) => Q.query().alias(n),
    'forUpdate(n)': (Q, n) => Q.query().forUpdate(n),
    'insert({ n })': (Q, n) => Q.query().insert({ [n]: 1 }),
    'patch({ n })': (Q, n) => Q.query().patch({ [n]: 1 }),
    'increment(n)': (Q, n) => Q.query().increment(n, 1),
    'returning(n)': (Q, n) => Q.query().patch({ id: 1 }).returning(n),
    'onConflict(n).merge()': (Q, n) => Q.query().insert({ id: 1 }).onConflict(n).merge(),
    'onConflict(id).merge([n])': (Q, n) =>
      Q.query()
        .insert({ id: 1, [n]: 2 })
        .onConflict('id')
        .merge([n]),
    'ref(n)': (Q, n) => Q.query().where(ref(n), 1),
    'ref(t.n)': (Q, n) => Q.query().select(ref(`t.${n}`)),
    'ref(id).as(n)': (Q, n) => Q.query().select(ref('id').as(n)),
    'ref(data:n)': (Q, n) => Q.query().select(ref(`data:${n}`)),
    'where(data:n, 1)': (Q, n) => Q.query().where(`data:${n}`, 1),
    'patch({ data:n })': (Q, n) => Q.query().patch({ [`data:${n}`]: 1 }),
    'whereJsonHasAny(n)': (Q, n) => Q.query().whereJsonHasAny(n, 'a'),
    'whereJsonHasAll(t.n)': (Q, n) => Q.query().whereJsonHasAll(`t.${n}`, ['a', 'b']),
    'whereJsonSupersetOf(n)': (Q, n) => Q.query().whereJsonSupersetOf(n, { a: 1 }),
    'whereJsonSubsetOf(data, n)': (Q, n) => Q.query().whereJsonSubsetOf('data', n),
    'whereJsonNotObject(n)': (Q, n) => Q.query().whereJsonNotObject(n),
    'whereJsonHasAny(data, n)': (Q, n) => Q.query().whereJsonHasAny('data', n),
    'whereJsonSupersetOf(data:n)': (Q, n) => Q.query().whereJsonSupersetOf(`data:${n}`, { a: 1 }),
    'castTo(n)': (Q, n) => Q.query().select(ref('id').castTo(or(n, 'text'))),
    "raw('??', [n])": (Q, n) => Q.query().select(raw('??', [n])),
    "raw(':c:', { c: n })": (Q, n) => Q.query().select(raw(':c:', { c: n })),
    'fn(count, ref(n)).as(n)': (Q, n) => Q.query().select(fn('count', ref(n)).as(n)),
    'val(1).as(n)': (Q, n) => Q.query().select(val(1).as(n)),
    'subquery.as(n)': (Q, n) => Q.query().select(Q.query().count().as(n)),
    'whereExists(subquery alias n)': (Q, n) =>
      Q.query().whereExists(Q.query().alias(n).where('id', 1)),
    'modify(n)': (Q, n) => Q.query().modify(or(n, 'byId')),
    'comment(n)': (Q, n) => Q.query().comment(n),
    'hintComment(n)': (Q, n) => Q.query().hintComment(n),
  };

  const QUOTES = { mysql2: '`', pg: '"', sqlite3: '`' };

  // The SQL with each quoted name, string literal and comment masked. A value
  // is a literal or a binding, and a direction is either one.
  function skeleton(sql, client) {
    let out = '';

    for (let i = 0; i < sql.length; ) {
      const char = sql[i];

      if (char === QUOTES[client] || char === "'" || (client === 'sqlite3' && char === '"')) {
        let j = i + 1;

        while (j < sql.length) {
          if (char === "'" && client === 'mysql2' && sql[j] === '\\') {
            j += 2;
          } else if (sql[j] !== char) {
            j++;
          } else if (sql[j + 1] === char) {
            j += 2;
          } else {
            break;
          }
        }

        out += char === "'" ? 'S' : 'Q';
        i = j + 1;
      } else if (char === '/' && sql[i + 1] === '*') {
        const end = sql.indexOf('*/', i + 2);
        out += 'C';
        i = end === -1 ? sql.length : end + 2;
      } else {
        out += char;
        i++;
      }
    }

    return out.replace(/E?S/g, '?').replace(/\b(asc|desc)\b/g, 'DIR');
  }

  for (const client of ['mysql2', 'pg', 'sqlite3']) {
    describe(client, () => {
      const knex = Knex({ client, useNullAsDefault: true });

      class Item extends Model {
        static tableName = 't';
        static jsonAttributes = ['data'];
        static modifiers = { byId: (query) => query.where('id', 1) };

        static get relationMappings() {
          return {
            parent: {
              relation: Model.BelongsToOneRelation,
              modelClass: Item,
              join: { from: 't.parentId', to: 't.id' },
            },
          };
        }
      }

      const Bound = Item.bindKnex(knex);

      const compile = (makeQuery, name) => {
        const compiled = makeQuery(Bound, name).toKnexQuery().toSQL();
        return (Array.isArray(compiled) ? compiled : [compiled]).map((it) => it.sql).join(' ; ');
      };

      for (const [title, makeQuery] of Object.entries(CASES)) {
        it(title, () => {
          let plain;

          try {
            plain = skeleton(compile(makeQuery, PLAIN), client);
          } catch (err) {
            // Not on this database, like a share lock on SQLite.
            return;
          }

          const escaped = [];

          for (const name of HOSTILE) {
            let sql;

            try {
              sql = compile(makeQuery, name);
            } catch (err) {
              continue;
            }

            if (skeleton(sql, client) !== plain) {
              escaped.push(`${JSON.stringify(name)}: ${sql}`);
            }
          }

          expect(escaped).to.eql([]);
        });
      }
    });
  }
});
