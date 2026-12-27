const expect = require('expect.js');
const Knex = require('knex');
const { Model } = require('../../../');

// `upsertGraph()` leaves out the columns that already have their new value. The
// value of the row and the new one can be of different types, since the drivers
// read a DECIMAL as a string and a BOOLEAN of MySQL as a number. Here every
// change of a column is made with `patch()`, which always writes, and with
// `upsertGraph()`, and the rows must be the same afterwards.
module.exports = (session) => {
  describe('the values that upsertGraph() writes', () => {
    const TABLE = 'upsert_values';

    class Row extends Model {
      static get tableName() {
        return TABLE;
      }

      static get jsonAttributes() {
        return ['json'];
      }
    }

    // Like the `UTCDate` of date-fns.
    class OtherDate extends Date {}

    const DATES = ['2026-01-02T03:04:05.000Z', '2026-06-01T00:00:00.000Z'];
    // PostgreSQL doesn't take '1.0' for an integer, also when it's 1 already.
    const numbers = [0, 1, 2, '0', '1', '01', '', null, ...(session.isPostgres() ? [] : ['1.0'])];
    // The sqlite3 driver stores a BigInt as NULL.
    const bigInts = session.isMySql() || session.isPostgres() ? [1n, 9007199254740993n] : [];
    const booleans = session.isPostgres() ? [] : [true, false];
    // The better-sqlite3 driver writes the number 7 to a text column as '7.0'.
    const isBetterSqlite = session.knex.client.driverName === 'better-sqlite3';
    const digits = isBetterSqlite ? [] : ['0', '1', '7'];

    // The values that a column has first, and those that it's changed to.
    const COLUMNS = {
      text: {
        from: ['', ...digits, '007', '1e3', ' 5 ', '0x10', 'true', 'null', 'a', null],
        to: ['', '0', '7', 'a', 'A', 0, 1, 5, 7, 16, 1000, null, ...booleans],
      },
      // Not from '1', which a model reads as the number 1.
      json: {
        from: [{}, [], ['a'], [1], [[]], { a: 1 }, { a: '1' }, 0, 1, true, false, 'a', ''],
        to: [{}, [], ['a'], [1], ['1'], { a: 1 }, { a: '1' }, { b: 1 }, 0, 1, true, false, 'a', ''],
      },
      int: { from: [0, 1, 7, null], to: [...numbers, ...booleans] },
      big: {
        from: ['0', '1', '9007199254740993', null],
        to: [...numbers, 9007199254740992, '9007199254740993', ...bigInts],
      },
      decimal: {
        from: ['0.00', '1.00', '12.50', null],
        to: [...numbers, 12.5, 12.51, '12.5', '12.50'],
      },
      double: { from: [0, 0.1, 12.5, null], to: [...numbers, 0.1, '0.1', 12.5, '12.50'] },
      bool: { from: [true, false, null], to: [true, false, null] },
      date: {
        from: [new Date(DATES[0]), null],
        to: [...DATES.flatMap((it) => [new Date(it), new OtherDate(it)]), null],
      },
      blob: {
        from: [Buffer.from('ab'), Buffer.from([255]), Buffer.alloc(0), null],
        to: [Buffer.from('ab'), Buffer.from('b'), Buffer.from([254]), Buffer.alloc(0), 'ab', null],
      },
    };

    const SETTINGS = {
      'the settings of the tests': {},
      ...(session.isMySql() && {
        'strings for dates and large numbers': {
          dateStrings: true,
          supportBigNumbers: true,
          bigNumberStrings: true,
        },
        'numbers for decimals': { decimalNumbers: true, decimalAsNumber: true },
        'JSON as strings': { jsonStrings: true, autoJsonMap: false },
        'a typeCast that reads strings': {
          typeCast: (field, next) =>
            field.type === 'BLOB' || field.type === 'JSON' ? next() : field.string(),
        },
      }),
    };

    before(async () => {
      await session.knex.schema.dropTableIfExists(TABLE);
      await session.knex.schema.createTable(TABLE, (table) => {
        table.integer('id').primary();
        table.string('text');
        table.json('json');
        table.integer('int');
        table.bigInteger('big');
        table.decimal('decimal', 10, 2);
        table.double('double');
        table.boolean('bool');
        table.dateTime('date');
        table.binary('blob');
      });
    });

    after(() => session.knex.schema.dropTableIfExists(TABLE));
    beforeEach(() => session.knex(TABLE).delete());

    function show(value) {
      if (value instanceof Date) {
        return `${value.constructor.name} ${value.toISOString()}`;
      } else if (Buffer.isBuffer(value)) {
        return `buffer ${value.toString('hex')}`;
      } else if (value !== null && typeof value === 'object') {
        return JSON.stringify(value);
      } else {
        return `${typeof value} ${String(value)}`;
      }
    }

    // The error of `query`, or `null`.
    const errorOf = (query) =>
      query.then(
        () => null,
        (err) => err,
      );

    async function lostUpdates(db, column, { from, to }) {
      const cases = from.flatMap((first) => to.map((second) => ({ first, second })));
      const toRow = (value) => (column === 'json' ? JSON.stringify(value) : value);

      await session.knex(TABLE).insert(
        cases.flatMap(({ first }, i) => [
          { id: 2 * i, [column]: toRow(first) },
          { id: 2 * i + 1, [column]: toRow(first) },
        ]),
      );

      const differences = [];

      for (const [i, { first, second }] of cases.entries()) {
        const change = { [column]: second };
        const patchError = await errorOf(
          Row.query(db)
            .findById(2 * i)
            .patch(change),
        );
        const error = await errorOf(Row.query(db).upsertGraph({ id: 2 * i + 1, ...change }));
        const rows = await session
          .knex(TABLE)
          .whereIn('id', [2 * i, 2 * i + 1])
          .orderBy('id')
          .pluck(column);

        if (show(rows[0]) !== show(rows[1]) || (patchError === null) !== (error === null)) {
          differences.push(
            `${show(first)} to ${show(second)}: patch() ${
              patchError === null ? `stored ${show(rows[0])}` : 'failed'
            }, upsertGraph() ${error === null ? `left ${show(rows[1])}` : 'failed'}`,
          );
        }
      }

      return differences;
    }

    for (const [name, setting] of Object.entries(SETTINGS)) {
      describe(name, () => {
        let db;

        before(() => {
          const { connection } = session.opt.knexConfig;
          db =
            Object.keys(setting).length === 0
              ? session.knex
              : Knex({ ...session.opt.knexConfig, connection: { ...connection, ...setting } });
        });

        after(() => (db === session.knex ? undefined : db.destroy()));

        for (const [column, values] of Object.entries(COLUMNS)) {
          it(column, async () => {
            expect(await lostUpdates(db, column, values)).to.eql([]);
          });
        }
      });
    }
  });
};
