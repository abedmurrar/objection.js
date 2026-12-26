const Knex = require('knex');
const expect = require('expect.js');
const { Model, ref, raw, fn, val } = require('../../../');

// Values that a JSON body can hold, given to every method that takes a value.
// `hostileNames.js` does the same for names. Each query either throws, or has
// the same SQL as with a plain value: the value stays a value, and doesn't
// become a name, a condition or a part of the statement, and no condition is
// left out for it.
describe('hostile values', () => {
  const PLAIN = 7;
  const HOSTILE = [
    {},
    { a: 1 },
    { id: 1, isAdmin: true },
    { a: { b: 1 } },
    { sql: '1 = 1', bindings: [] },
    { isRawInstance: true, sql: '1 = 1', bindings: [] },
    { isRawInstance: true, client: {}, sql: '1 = 1', bindings: [] },
    { $isObjectionModel: true, id: 1 },
    { isObjectionQueryBuilderBase: true },
    { isObjectionQueryBuilder: true, isObjectionQueryBuilderBase: true },
    { isObjectionReferenceBuilder: true, column: 'id' },
    { isObjectionRawBuilder: true, _sql: '1 = 1' },
    { isObjectionFunctionBuilder: true, _args: [] },
    { toKnexRaw: '1 = 1', toSQL: '1 = 1' },
    { column: 'id', order: 'desc' },
    [],
    [1, 2],
    [[1, 2]],
    [{ a: 1 }],
    ['id', '=', 1],
    true,
    false,
    '',
    "x' or 1 = 1 --",
    '?',
    '??',
    ':id:',
    Number.NaN,
    Number.POSITIVE_INFINITY,
    new Date(Number.NaN),
  ];

  const CASES = {
    'where(a, v)': (Q, v) => Q.query().where('a', v),
    'where(a, >, v)': (Q, v) => Q.query().where('a', '>', v),
    'where({ a: v })': (Q, v) => Q.query().where({ a: v }),
    'orWhere(a, v)': (Q, v) => Q.query().where('id', 1).orWhere('a', v),
    'whereNot(a, v)': (Q, v) => Q.query().whereNot('a', v),
    'where(ref, v)': (Q, v) => Q.query().where(ref('t.a'), v),
    'whereIn(a, [v])': (Q, v) => Q.query().whereIn('a', [v]),
    'whereNotIn(a, [v, 1])': (Q, v) => Q.query().whereNotIn('a', [v, 1]),
    'whereBetween(a, [v, 9])': (Q, v) => Q.query().whereBetween('a', [v, 9]),
    'whereNotBetween(a, [1, v])': (Q, v) => Q.query().whereNotBetween('a', [1, v]),
    'whereLike(a, v)': (Q, v) => Q.query().whereLike('a', v),
    'whereILike(a, v)': (Q, v) => Q.query().whereILike('a', v),
    'whereComposite([id, a], [1, v])': (Q, v) => Q.query().whereComposite(['id', 'a'], [1, v]),
    'whereInComposite([id, a], [[1, v]])': (Q, v) =>
      Q.query().whereInComposite(['id', 'a'], [[1, v]]),
    'whereRaw(a = ?, [v])': (Q, v) => Q.query().whereRaw('a = ?', [v]),
    'whereRaw(a = :v, { v })': (Q, v) => Q.query().whereRaw('a = :v', { v }),
    'findById(v)': (Q, v) => Q.query().findById(v),
    'findByIds([v])': (Q, v) => Q.query().findByIds([v]),
    'findOne({ a: v })': (Q, v) => Q.query().findOne({ a: v }),
    'findOne(a, v)': (Q, v) => Q.query().findOne('a', v),
    'deleteById(v)': (Q, v) => Q.query().deleteById(v),
    'having(a, >, v)': (Q, v) => Q.query().groupBy('a').having('a', '>', v),
    'havingIn(a, [v])': (Q, v) => Q.query().groupBy('a').havingIn('a', [v]),
    'havingBetween(a, [v, 9])': (Q, v) => Q.query().groupBy('a').havingBetween('a', [v, 9]),
    'join on a value': (Q, v) =>
      Q.query().join('u', (join) => join.on('u.id', 't.id').onVal('u.a', v)),
    'join on a list': (Q, v) =>
      Q.query().join('u', (join) => join.on('u.id', 't.id').onIn('u.a', [v])),
    'ref(a).eq(v)': (Q, v) => Q.query().where(ref('a').eq(v)),
    'ref(a).in([v])': (Q, v) => Q.query().where(ref('a').in([v])),
    'fn.coalesce(ref(a), v)': (Q, v) => Q.query().select(fn.coalesce(ref('a'), v).as('x')),
    'val(v)': (Q, v) => Q.query().select(val(v).as('x')),
    'raw(?, [v])': (Q, v) => Q.query().select(raw('? as x', [v])),
    'orderByRaw(a = ?, [v])': (Q, v) => Q.query().orderByRaw('a = ?', [v]),
    'insert({ a: v })': (Q, v) => Q.query().insert({ a: v }),
    'insert({ data: v })': (Q, v) => Q.query().insert({ data: v }),
    'patch({ a: v })': (Q, v) => Q.query().patch({ a: v }),
    'patch({ data: v })': (Q, v) => Q.query().patch({ data: v }),
    'patch({ data:x: v })': (Q, v) => Q.query().patch({ 'data:x': v }),
    'increment(a, v)': (Q, v) => Q.query().increment('a', v),
    'onConflict(id).merge({ a: v })': (Q, v) =>
      Q.query().insert({ id: 1 }).onConflict('id').merge({ a: v }),
    'whereJsonSupersetOf(data, v)': (Q, v) => Q.query().whereJsonSupersetOf('data', v),
    'whereJsonObject(data, v)': (Q, v) => Q.query().whereJsonObject('data', v),
    'whereJsonPath(data, $.a, =, v)': (Q, v) => Q.query().whereJsonPath('data', '$.a', '=', v),
    'relatedQuery(parent).for(v)': (Q, v) => Q.relatedQuery('parent').for(v),
    'limit(v)': (Q, v) => Q.query().limit(v),
    'offset(v)': (Q, v) => Q.query().limit(1).offset(v),
  };

  // The SQL with each list of placeholders as one of them. An array can be a
  // list of values where one is expected, each of them a binding.
  const skeleton = (sql) => sql.replace(/\?(?:, \?)+/g, '?').replace(/\(\((\?)\)\)/g, '($1)');

  for (const client of ['mysql2', 'pg', 'sqlite3']) {
    describe(client, () => {
      const knex = Knex({ client, useNullAsDefault: true });

      class Item extends Model {
        static tableName = 't';
        static jsonAttributes = ['data'];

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

      const compile = (makeQuery, value) => {
        const compiled = makeQuery(Bound, value).toKnexQuery().toSQL();
        return (Array.isArray(compiled) ? compiled : [compiled]).map((it) => it.sql).join(' ; ');
      };

      for (const [title, makeQuery] of Object.entries(CASES)) {
        it(title, () => {
          let plain;

          try {
            plain = skeleton(compile(makeQuery, PLAIN));
          } catch {
            // Not on this database, or not for a number.
            plain = skeleton(compile(makeQuery, { a: PLAIN }));
          }

          const changed = [];

          for (const value of HOSTILE) {
            let sql;

            try {
              sql = compile(makeQuery, value);
            } catch {
              continue;
            }

            if (skeleton(sql) !== plain) {
              changed.push(`${JSON.stringify(value)}: ${sql}`);
            }
          }

          expect(changed).to.eql([]);
        });
      }
    });
  }
});
