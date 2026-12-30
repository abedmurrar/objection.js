const fc = require('fast-check');
const expect = require('expect.js');
const { Model, fn, ref, val } = require('../../../');
const { recordOfSome } = require('../../../testUtils/randomRecords');

// Random expressions of `ref()`, `val()` and `fn()` with the comparison, logic
// and arithmetic methods, nested in each other, on columns and on fields of a
// JSON column. Each one is selected, is the where clause of a find and of its
// `whereNot()`, and is the value of a patch. The results must be the ones
// computed here from the rows, where a comparison with `null` is `null`.
//
// QUERY_FUZZ_RUNS sets the number of runs (60 by default), and QUERY_FUZZ_SEED
// the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.QUERY_FUZZ_SEED || 2828);
const RUNS = Number(process.env.QUERY_FUZZ_RUNS || 60);

const TABLE = 'ef_items';

const number = fc.integer({ min: -3, max: 3 });
const text = fc.constantFrom('', 'a', 'ab', 'b');
const orNull = (arb) => fc.option(arb, { freq: 3 });

const rowsArb = fc.array(
  fc.record({
    a: orNull(number),
    b: orNull(number),
    s: orNull(text),
    // Only used by `isBlank()`: the databases don't agree on the order of spaces.
    blank: fc.constantFrom(null, '', ' ', '  ', 'x', ' x '),
    // The fields can be missing, and so can the whole column.
    data: orNull(
      recordOfSome({ n: number, s: text, t: fc.boolean(), in: recordOfSome({ n: number }) }),
    ),
  }),
  { minLength: 1, maxLength: 5 },
);

// An expression is `{ sql, js, text }`: `sql()` makes the expression, and `js(row)`
// its value. `text` is for the message of a failure.
const node = (text, sql, js) => ({ text, sql, js, toString: () => text });

const column = (name) =>
  node(
    name,
    () => ref(name),
    (row) => row[name],
  );
const field = (path, cast) =>
  node(
    `data:${path}.${cast}`,
    () => ref(`data:${path}`)[cast](),
    (row) => path.split('.').reduce((value, key) => value?.[key], row.data) ?? null,
  );
// The left side of a method: a value, that isn't enough for Postgres to know
// the types, is only an argument.
const numberRef = fc.constantFrom(
  column('a'),
  column('b'),
  field('n', 'castInt'),
  field('in.n', 'castInt'),
);
const textRef = fc.constantFrom(column('s'), field('s', 'castText'));
const boolRef = fc.constantFrom(field('t', 'castBool'));

const plainValue = (value) =>
  node(
    JSON.stringify(value),
    () => value,
    () => value,
  );
const boundValue = (value) =>
  node(
    `val(${JSON.stringify(value)})`,
    () => val(value),
    () => value,
  );
const valueOf = (arb) => fc.oneof(arb.map(plainValue), arb.map(boundValue));

// `null` if one of the values is, as in SQL.
const strict =
  (compute) =>
  (...values) =>
    values.some((value) => value === null) ? null : compute(...values);

const method = (name, args, compute) => {
  const [left, ...rest] = args;
  return node(
    `${left}.${name}(${rest.join(', ')})`,
    () => left.sql()[name](...rest.map((it) => it.sql())),
    (row) => compute(...args.map((it) => it.js(row))),
  );
};
const func = (name, args, compute) =>
  node(
    `fn.${name}(${args.join(', ')})`,
    () => fn[name](...args.map((it) => it.sql())),
    (row) => compute(...args.map((it) => it.js(row))),
  );

const and = (...values) => (values.includes(false) ? false : values.includes(null) ? null : true);
const or = (...values) => (values.includes(true) ? true : values.includes(null) ? null : false);
const isIn = (value, list) => {
  if (list.length === 0) {
    return false;
  }

  return or(...list.map((it) => strict((a, b) => a === b)(value, it)));
};
const not = (value) => (value === null ? null : !value);
const zero = (value) => (value === 0 ? 0 : value);

const COMPARE = {
  eq: (a, b) => a === b,
  ne: (a, b) => a !== b,
  gt: (a, b) => a > b,
  gte: (a, b) => a >= b,
  lt: (a, b) => a < b,
  lte: (a, b) => a <= b,
};

const LIKE = {
  'a%': (it) => it.startsWith('a'),
  '%b': (it) => it.endsWith('b'),
  _: (it) => it.length === 1,
  '%': () => true,
  ab: (it) => it === 'ab',
};

const { number: numberExpr, bool: boolExpr } = fc.letrec((tie) => {
  const num = tie('number');
  const str = tie('text');
  const numArg = fc.oneof({ maxDepth: 3 }, valueOf(number), num);
  const strArg = fc.oneof({ maxDepth: 3 }, valueOf(text), str);

  const compare = (left, right) =>
    fc
      .tuple(fc.constantFrom(...Object.keys(COMPARE)), left, right)
      .map(([name, a, b]) => method(name, [a, b], strict(COMPARE[name])));
  const distinct = (left, right) =>
    fc
      .tuple(fc.boolean(), left, right)
      .map(([isDistinct, a, b]) =>
        method(isDistinct ? 'isDistinctFrom' : 'isNotDistinctFrom', [a, b], (x, y) =>
          isDistinct ? x !== y : x === y,
        ),
      );
  const inList = (left, value) =>
    fc
      .tuple(fc.boolean(), left, fc.array(orNull(value), { maxLength: 3 }))
      .map(([isNot, a, list]) =>
        node(
          `${a}.${isNot ? 'notIn' : 'in'}(${JSON.stringify(list)})`,
          () => a.sql()[isNot ? 'notIn' : 'in'](list),
          (row) => (isNot ? not(isIn(a.js(row), list)) : isIn(a.js(row), list)),
        ),
      );
  const between = (left, right) =>
    fc
      .tuple(left, right, right)
      .map(([a, min, max]) =>
        method('between', [a, min, max], (x, low, high) =>
          and(strict(COMPARE.gte)(x, low), strict(COMPARE.lte)(x, high)),
        ),
      );
  const isNull = (left) =>
    fc
      .tuple(fc.constantFrom('isNull', 'isNotNull', 'eq', 'ne'), left)
      .map(([name, a]) =>
        name === 'eq' || name === 'ne'
          ? method(name, [a, plainValue(null)], (x) => (x === null) === (name === 'eq'))
          : method(name, [a], (x) => (x === null) === (name === 'isNull')),
      );

  return {
    number: fc.oneof(
      { maxDepth: 3, withCrossShrink: true },
      numberRef,
      fc.tuple(fc.constantFrom('plus', 'minus', 'times'), num, numArg).map(([name, a, b]) =>
        method(
          name,
          [a, b],
          strict((x, y) => (name === 'plus' ? x + y : name === 'minus' ? x - y : zero(x * y))),
        ),
      ),
      fc.tuple(num, numArg).map((args) => func('coalesce', args, (x, y) => x ?? y)),
      fc.tuple(num, numArg).map((args) => func('nullIf', args, (x, y) => (x === y ? null : x))),
      fc.tuple(num).map((args) => func('abs', args, strict(Math.abs))),
      fc.tuple(tie('bool'), num, numArg).map(([condition, a, b]) =>
        node(
          `case(${condition} ? ${a} : ${b})`,
          () => fn.case().when(condition.sql(), a.sql()).else(b.sql()),
          (row) => (condition.js(row) ? a.js(row) : b.js(row)),
        ),
      ),
    ),
    text: fc.oneof(
      { maxDepth: 3, withCrossShrink: true },
      textRef,
      fc.tuple(str, strArg).map((args) => func('coalesce', args, (x, y) => x ?? y)),
      fc.tuple(str, strArg).map((args) => func('nullIf', args, (x, y) => (x === y ? null : x))),
    ),
    bool: fc.oneof(
      { maxDepth: 4, withCrossShrink: true },
      boolRef,
      compare(num, numArg),
      compare(str, strArg),
      distinct(num, numArg),
      distinct(str, strArg),
      inList(num, number),
      inList(str, text),
      between(num, numArg),
      between(str, strArg),
      isNull(num),
      isNull(str),
      isNull(tie('bool')),
      fc
        .boolean()
        .map((isBlank) =>
          method(
            isBlank ? 'isBlank' : 'isNotBlank',
            [column('blank')],
            (it) => ((it ?? '').trim() === '') === isBlank,
          ),
        ),
      fc.tuple(str, fc.constantFrom(...Object.keys(LIKE))).map(([a, pattern]) =>
        method(
          'like',
          [a, plainValue(pattern)],
          strict((it) => LIKE[pattern](it)),
        ),
      ),
      fc
        .array(tie('bool'), { minLength: 2, maxLength: 3 })
        .map((conditions) => method('and', conditions, and)),
      fc
        .array(tie('bool'), { minLength: 2, maxLength: 3 })
        .map((conditions) => method('or', conditions, or)),
      fc.tuple(tie('bool')).map((args) => method('not', args, not)),
    ),
  };
});

module.exports = (session) => {
  describe('random expressions', function () {
    this.timeout(120000);

    const { knex } = session;

    class Item extends Model {
      static tableName = TABLE;
      static jsonAttributes = ['data'];
    }

    const BoundItem = Item.bindKnex(knex);

    before(async () => {
      await knex.schema.dropTableIfExists(TABLE);
      await knex.schema.createTable(TABLE, (table) => {
        table.integer('id').primary();
        table.integer('a');
        table.integer('b');
        table.string('s', 10);
        table.string('blank', 10);
        table.jsonb('data');
      });
    });

    after(() => knex.schema.dropTableIfExists(TABLE));

    const writeRows = async (rows) => {
      const all = rows.map((row, i) => ({ ...row, id: i + 1 }));
      await knex(TABLE).delete();
      await knex(TABLE).insert(
        all.map((row) => ({ ...row, data: row.data && JSON.stringify(row.data) })),
      );
      return all;
    };

    // The databases without booleans give 1 and 0, and some drivers return a
    // number of an expression as a string.
    const toNumber = (value) => (value === null ? null : Number(value));
    const query = () => BoundItem.query().orderBy('id');
    const ids = (rows) => rows.map((row) => row.id);

    it('a JSON null is null in a cast, except on MySQL and MariaDB', async () => {
      const value = () => ref('data:n').castInt();
      const values = async (expression) =>
        (await query().select('id', expression.as('x'))).map((row) => row.x);
      const row = { a: 1, b: null, s: null, blank: null };
      await writeRows([{ n: null }, {}, { n: 0 }].map((data) => ({ ...row, data })));

      expect(await values(value())).to.eql([session.isMySql() ? 0 : null, null, 0]);
      expect(ids(await query().where(value(), 0))).to.eql(session.isMySql() ? [1, 3] : [3]);
      expect(
        ids(await query().where(value(), 0).whereJsonPath('data', '$.n', 'is not', null)),
      ).to.eql([3]);

      if (session.isMySql()) {
        const nullable = () =>
          fn.case().when(fn.jsonType(ref('data:n')).ne('NULL'), ref('data:n').castInt());

        expect(await values(nullable())).to.eql([null, null, 0]);
        await query().patch({ a: nullable() });
        expect((await query()).map((it) => it.a)).to.eql([null, null, 0]);
      }
    });

    it('selects the value of every row', async () => {
      await fc.assert(
        fc.asyncProperty(
          rowsArb,
          fc.array(fc.oneof(numberExpr, boolExpr), { minLength: 1, maxLength: 3 }),
          async (data, expressions) => {
            const rows = await writeRows(data);
            const found = await query().select(
              'id',
              ...expressions.map((it, i) => it.sql().as(`x${i}`)),
            );

            expect(found.map((row) => expressions.map((_, i) => toNumber(row[`x${i}`])))).to.eql(
              rows.map((row) => expressions.map((it) => toNumber(it.js(row)))),
            );
          },
        ),
        { numRuns: RUNS, seed: SEED, endOnFailure: false },
      );
    });

    it('finds the rows of a condition, and of the opposite one', async () => {
      await fc.assert(
        fc.asyncProperty(rowsArb, boolExpr, async (data, condition) => {
          const rows = await writeRows(data);
          const found = await query().where(condition.sql());
          const others = await query().whereNot(condition.sql());

          expect(ids(found)).to.eql(ids(rows.filter((row) => condition.js(row) === true)));
          expect(ids(others)).to.eql(ids(rows.filter((row) => condition.js(row) === false)));
        }),
        { numRuns: RUNS, seed: SEED, endOnFailure: false },
      );
    });

    it('patches a column with the value', async () => {
      await fc.assert(
        fc.asyncProperty(rowsArb, numberExpr, boolExpr, async (data, value, condition) => {
          const rows = await writeRows(data);
          const matches = (row) => condition.js(row) === true;
          const count = await BoundItem.query().patch({ a: value.sql() }).where(condition.sql());

          expect(count).to.equal(rows.filter(matches).length);
          expect((await query()).map((row) => row.a)).to.eql(
            rows.map((row) => (matches(row) ? value.js(row) : row.a)),
          );
        }),
        { numRuns: RUNS, seed: SEED, endOnFailure: false },
      );
    });
  });
};
