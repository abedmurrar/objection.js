const fc = require('fast-check');
const expect = require('expect.js');
const { Model, fn, ref } = require('../../../');

// Random aggregates with `filter()`, of groups and with `over()`, and random
// window functions, with random partitions, orders and frames. The values must
// be the ones computed here from the rows.
//
// QUERY_FUZZ_RUNS sets the number of runs (60 by default), and QUERY_FUZZ_SEED
// the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.QUERY_FUZZ_SEED || 2929);
const RUNS = Number(process.env.QUERY_FUZZ_RUNS || 60);

const TABLE = 'wf_items';

const rowsArb = fc.array(
  fc.record({
    g: fc.constantFrom(1, 2, null),
    m: fc.integer({ min: 0, max: 4 }),
    n: fc.option(fc.integer({ min: -5, max: 5 }), { freq: 4 }),
  }),
  { minLength: 1, maxLength: 8 },
);

const notNull = (values) => values.filter((value) => value !== null);
const sum = (values) => values.reduce((total, value) => total + value, 0);
const ifAny = (compute) => (values) => (values.length === 0 ? null : compute(values));

// The aggregates, of the values that aren't null.
const AGGREGATES = {
  count: (values) => values.length,
  countDistinct: (values) => new Set(values).size,
  sum: ifAny(sum),
  min: ifAny((values) => Math.min(...values)),
  max: ifAny((values) => Math.max(...values)),
  avg: ifAny((values) => sum(values) / values.length),
};

const FILTERS = {
  'm >= 2': { sql: () => ref('m').gte(2), js: (row) => row.m >= 2 },
  'n > 0': { sql: () => ref('n').gt(0), js: (row) => row.n !== null && row.n > 0 },
  'n is null': { sql: () => ref('n').isNull(), js: (row) => row.n === null },
};

const aggregateArb = (names) =>
  fc
    .record({
      name: fc.constantFrom('count(*)', ...names),
      column: fc.constantFrom('n', 'm'),
      filters: fc.uniqueArray(fc.constantFrom(...Object.keys(FILTERS)), { maxLength: 2 }),
    })
    .map(({ name, column, filters }) => ({
      name: `${name}(${column})`,
      filters,
      sql: () =>
        filters.reduce(
          (expression, filter) => expression.filter(FILTERS[filter].sql()),
          name === 'count(*)' ? fn.count() : fn[name](ref(column)),
        ),
      js: (rows) => {
        const kept = rows.filter((row) => filters.every((filter) => FILTERS[filter].js(row)));
        return name === 'count(*)'
          ? kept.length
          : AGGREGATES[name](notNull(kept.map((row) => row[column])));
      },
    }));

// The orders with the id give each row its own place. `rows` frames, and the
// functions that take the value of one row, need it.
const TOTAL_ORDERS = [
  ['id'],
  [['id', 'desc']],
  ['m', 'id'],
  [
    ['m', 'desc'],
    ['id', 'asc'],
  ],
];
const PEER_ORDERS = [['m'], [['m', 'desc']]];
const partitionArb = fc.constantFrom(undefined, 'g', ['g', 'm']);
const boundsArb = fc
  .tuple(
    fc.option(fc.integer({ min: -3, max: 3 }), { freq: 4 }),
    fc.option(fc.integer({ min: -3, max: 3 }), { freq: 4 }),
  )
  .map(([a, b]) => (a !== null && b !== null && a > b ? [b, a] : [a, b]));

const frameArb = fc.oneof(
  fc.record({ orderBy: fc.constantFrom(undefined, ...TOTAL_ORDERS, ...PEER_ORDERS) }),
  fc.record({ orderBy: fc.constantFrom(...TOTAL_ORDERS), rows: boundsArb }),
  // An offset of `range` is of the value of the only column of the order.
  fc.record({ orderBy: fc.constantFrom(...PEER_ORDERS), range: boundsArb }),
);

const orderKeys = (orderBy = []) =>
  orderBy.map((it) =>
    Array.isArray(it)
      ? { column: it[0], sign: it[1] === 'desc' ? -1 : 1 }
      : { column: it, sign: 1 },
  );

const compareBy = (orderBy) => (a, b) => {
  for (const { column, sign } of orderKeys(orderBy)) {
    if (a[column] !== b[column]) {
      return sign * (a[column] - b[column]);
    }
  }

  return 0;
};

// The sorted rows of the partition of `row`.
const partitionOf = (rows, row, { partitionBy, orderBy }) => {
  const columns = [partitionBy ?? []].flat();
  return rows
    .filter((other) => columns.every((column) => other[column] === row[column]))
    .sort(compareBy(orderBy));
};

const frameOf = (rows, row, window) => {
  const partition = partitionOf(rows, row, window);
  const compare = compareBy(window.orderBy);
  const index = partition.indexOf(row);

  if (window.rows) {
    const [start, end] = window.rows;
    return partition.filter(
      (_, i) => (start === null || i >= index + start) && (end === null || i <= index + end),
    );
  } else if (window.range) {
    const [start, end] = window.range;
    const [{ column, sign }] = orderKeys(window.orderBy);
    const distance = (other) => sign * (other[column] - row[column]);
    return partition.filter(
      (other) =>
        (start === null || distance(other) >= start) && (end === null || distance(other) <= end),
    );
  }

  // Without a frame: up to the rows that sort the same as this one.
  return partition.filter((other) => compare(other, row) <= 0);
};

const windowCall = (name, over, sql, js) => ({ name, over, sql, js });
const at = (rows, i, column) => (i >= 0 && i < rows.length ? rows[i][column] : null);

const aggregateOver = fc
  .tuple(aggregateArb(['count', 'sum', 'min', 'max', 'avg']), partitionArb, frameArb)
  .map(([aggregate, partitionBy, frame]) => {
    const over = { partitionBy, ...frame };
    return windowCall(
      `${aggregate.name} filter ${aggregate.filters}`,
      over,
      () => aggregate.sql().over(over),
      (rows, row) => aggregate.js(frameOf(rows, row, over)),
    );
  });

const valueOver = fc
  .tuple(
    fc.constantFrom('firstValue', 'lastValue', 'nthValue'),
    fc.integer({ min: 1, max: 3 }),
    partitionArb,
    frameArb.filter(({ orderBy }) => TOTAL_ORDERS.includes(orderBy)),
  )
  .map(([name, nth, partitionBy, frame]) => {
    const over = { partitionBy, ...frame };
    const args = name === 'nthValue' ? [nth] : [];
    return windowCall(
      `${name}(n, ${args})`,
      over,
      () => fn[name](ref('n'), ...args).over(over),
      (rows, row) => {
        const found = frameOf(rows, row, over);
        const i = { firstValue: 0, lastValue: found.length - 1, nthValue: nth - 1 }[name];
        return at(found, i, 'n');
      },
    );
  });

const offsetOver = fc
  .tuple(
    fc.constantFrom('lag', 'lead'),
    fc.integer({ min: 0, max: 3 }),
    partitionArb,
    fc.constantFrom(...TOTAL_ORDERS),
  )
  .map(([name, offset, partitionBy, orderBy]) => {
    const over = { partitionBy, orderBy };
    return windowCall(
      `${name}(n, ${offset})`,
      over,
      () => fn[name](ref('n'), offset).over(over),
      (rows, row) => {
        const partition = partitionOf(rows, row, over);
        const i = partition.indexOf(row) + (name === 'lag' ? -offset : offset);
        return at(partition, i, 'n');
      },
    );
  });

const RANKS = {
  rank: ({ before }) => before.length + 1,
  denseRank: ({ before }) => new Set(before.map((row) => row.m)).size + 1,
  percentRank: ({ before, size }) => (size === 1 ? 0 : before.length / (size - 1)),
  cumeDist: ({ upTo, size }) => upTo.length / size,
};

const rankOver = fc
  .tuple(fc.constantFrom(...Object.keys(RANKS)), partitionArb, fc.constantFrom(...PEER_ORDERS))
  .map(([name, partitionBy, orderBy]) => {
    const over = { partitionBy, orderBy };
    const compare = compareBy(orderBy);
    return windowCall(
      `${name}()`,
      over,
      () => fn[name]().over(over),
      (rows, row) => {
        const partition = partitionOf(rows, row, over);
        const before = partition.filter((other) => compare(other, row) < 0);
        const upTo = partition.filter((other) => compare(other, row) <= 0);
        return RANKS[name]({ before, upTo, size: partition.length });
      },
    );
  });

const placeOver = fc
  .tuple(
    fc.constantFrom('rowNumber', 'ntile'),
    fc.integer({ min: 1, max: 4 }),
    partitionArb,
    fc.constantFrom(...TOTAL_ORDERS),
  )
  .map(([name, buckets, partitionBy, orderBy]) => {
    const over = { partitionBy, orderBy };
    const args = name === 'ntile' ? [buckets] : [];
    return windowCall(
      `${name}(${args})`,
      over,
      () => fn[name](...args).over(over),
      (rows, row) => {
        const partition = partitionOf(rows, row, over);
        const index = partition.indexOf(row);

        if (name === 'rowNumber') {
          return index + 1;
        }

        // The first buckets have one row more when the rows don't divide.
        const size = Math.floor(partition.length / buckets);
        const larger = partition.length % buckets;
        return index < larger * (size + 1)
          ? Math.floor(index / (size + 1)) + 1
          : larger + Math.floor((index - larger * (size + 1)) / size) + 1;
      },
    );
  });

module.exports = (session) => {
  describe('random aggregates and window functions', function () {
    this.timeout(120000);

    const { knex } = session;
    const Item = Object.assign(class Item extends Model {}, { tableName: TABLE }).bindKnex(knex);

    let isMariaDb;

    before(async () => {
      isMariaDb = await session.isMariaDb();
      await knex.schema.dropTableIfExists(TABLE);
      await knex.schema.createTable(TABLE, (table) => {
        table.integer('id').primary();
        table.integer('g');
        table.integer('m').notNullable();
        table.integer('n');
      });
    });

    after(() => knex.schema.dropTableIfExists(TABLE));

    const writeRows = async (data) => {
      const rows = data.map((row, i) => ({ ...row, id: i + 1 }));
      await knex(TABLE).delete();
      await knex(TABLE).insert(rows);
      return rows;
    };

    // Averages have 4 decimals on MySQL, and some drivers give them as strings.
    const toNumber = (value) => (value === null ? null : Number(Number(value).toFixed(4)) + 0);

    // With `fn.count().over()` as the total, MariaDB counts `soFar` in the order
    // of `place`: 2 for the first row and 1 for the second.
    it('two windows and a total from a subquery, as in the docs of MariaDB', async () => {
      await writeRows([
        { g: 1, m: 0, n: 0 },
        { g: null, m: 0, n: null },
      ]);
      const found = await Item.query()
        .select(
          'id',
          fn
            .count()
            .over({ orderBy: 'id', rows: [null, 0] })
            .as('soFar'),
          fn
            .rowNumber()
            .over({ partitionBy: ['g', 'm'], orderBy: 'id' })
            .as('place'),
          Item.query().alias('all').count().as('total'),
        )
        .orderBy('id');

      expect(found.map(({ soFar, place, total }) => [soFar, place, total].map(Number))).to.eql([
        [1, 1, 2],
        [2, 1, 2],
      ]);
    });

    it('aggregates of groups, and having() of them', async () => {
      await fc.assert(
        fc.asyncProperty(
          rowsArb,
          fc.array(aggregateArb(Object.keys(AGGREGATES)), { minLength: 1, maxLength: 3 }),
          fc.integer({ min: 0, max: 3 }),
          async (data, aggregates, min) => {
            const rows = await writeRows(data);
            const found = await Item.query()
              .select('g', ...aggregates.map((it, i) => it.sql().as(`x${i}`)))
              .groupBy('g')
              .having(aggregates[0].sql().gte(min));

            const wanted = [1, 2, null]
              .map((g) => ({ g, rows: rows.filter((row) => row.g === g) }))
              .filter((group) => group.rows.length > 0)
              .map((group) => [group.g, ...aggregates.map((it) => toNumber(it.js(group.rows)))])
              .filter(([, first]) => first !== null && first >= min);
            const byGroup = (a, b) => (a[0] ?? 3) - (b[0] ?? 3);

            expect(
              found
                .map((row) => [row.g, ...aggregates.map((_, i) => toNumber(row[`x${i}`]))])
                .sort(byGroup),
            ).to.eql(wanted);
          },
        ),
        { numRuns: RUNS, seed: SEED, endOnFailure: false },
      );
    });

    for (const [name, call] of Object.entries({
      'aggregates over a window': aggregateOver,
      'the first, last and nth value': valueOver,
      'lag() and lead()': offsetOver,
      'ranks of rows that sort the same': rankOver,
      'rowNumber() and ntile()': placeOver,
    })) {
      it(name, async () => {
        await fc.assert(
          fc.asyncProperty(
            rowsArb,
            fc.array(call, { minLength: 1, maxLength: 3 }),
            async (data, allCalls) => {
              // MariaDB can compute a window in the order of another one of the
              // same select, also in plain SQL.
              const calls = isMariaDb ? allCalls.slice(0, 1) : allCalls;
              const rows = await writeRows(data);
              const found = await Item.query()
                .select('id', ...calls.map((it, i) => it.sql().as(`x${i}`)))
                .orderBy('id');

              expect(found.map((row) => calls.map((_, i) => toNumber(row[`x${i}`])))).to.eql(
                rows.map((row) => calls.map((it) => toNumber(it.js(rows, row)))),
              );
            },
          ),
          { numRuns: RUNS, seed: SEED, endOnFailure: false },
        );
      });
    }
  });
};
