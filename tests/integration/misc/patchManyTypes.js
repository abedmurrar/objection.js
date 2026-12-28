const expect = require('expect.js');
const fc = require('fast-check');
const Knex = require('knex');
const { Model } = require('../../../');

// `patchMany()` and `upsertGraph()` write the values of many rows with one
// `case` per column, which has one type for all of its values and compares the
// ids with one of its own. They must leave the rows as one `patch()` for each
// row does, for ids and values of every type.
const buffer = (...bytes) => Buffer.from(bytes);
const BIG = ['9007199254740993', '9007199254740994', '9007199254740995', '9007199254740992'];

// Neighbours that a conversion to another type could take for the same.
const IDS = {
  all: {
    integer: [1, 2, 3, 10],
    'integer, as strings': ['1', '2', '3', '10'],
    'varchar(20)': ['1', '01', '1.0', 'a', '1e0', 'é'],
    'bigint, as strings': BIG,
  },
  mysql: {
    'bigint, as BigInts': BIG.map(BigInt),
    'bigint, as strings and numbers': ['9007199254740993', '9007199254740994', 5, 9007199254740992],
    'bigint unsigned, as strings': [
      '18446744073709551613',
      '18446744073709551614',
      '18446744073709551615',
    ],
    'decimal(30, 0), as strings': ['12345678901234567890123', '12345678901234567890124', '1'],
    'decimal(10, 2)': [0.1, 0.3, 1.25, '1.26'],
    'binary(2)': [buffer(255, 1), buffer(254, 1), buffer(1, 255), buffer(1, 254), buffer(97, 98)],
    'varchar(20) character set utf8mb4 collate utf8mb4_bin': ['a', 'A', 'á', '1', '01'],
    date: ['2026-01-01', '2026-01-02', '2026-01-03'],
    'datetime(6)': [
      '2026-01-01 10:00:00.000001',
      '2026-01-01 10:00:00.000002',
      '2026-01-01 10:00:00.000003',
    ],
    'datetime(3), as Dates': [1, 2, 3].map((ms) => new Date(1767261600000 + ms)),
    "enum('2', '1', 'a')": ['2', '1', 'a'],
  },
  postgres: {
    'numeric(30, 0), as strings': ['12345678901234567890123', '12345678901234567890124', '1'],
    uuid: [
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002',
      '00000000-0000-4000-8000-000000000003',
    ],
    bytea: [buffer(255, 1), buffer(254, 1), buffer(1, 255), buffer(97, 98)],
    date: ['2026-01-01', '2026-01-02', '2026-01-03'],
    timestamptz: [
      '2026-01-01 10:00:00.000001+00',
      '2026-01-01 10:00:00.000002+00',
      '2026-01-01 10:00:00.000003+00',
    ],
    'timestamptz, as Dates': [1, 2, 3].map((ms) => new Date(1767261600000 + ms)),
  },
  sqlite: {
    blob: [buffer(255, 1), buffer(254, 1), buffer(1, 255), buffer(97, 98)],
  },
};

const DATE = new Date('2026-01-01T10:00:00.123Z');
const VALUES = {
  all: {
    integer: [0, 7, -3, '12', null],
    'varchar(40)': ['a', '', '1', '01', 1, 0, 1.5, 1e21, null],
    text: ['a', 'é', '1.50', 1.5, 100, null],
    boolean: [true, false, null],
  },
  mysql: {
    bigint: [...BIG, 9007199254740993n, 5, -5, null],
    'bigint unsigned': [
      '18446744073709551615',
      '18446744073709551614',
      18446744073709551613n,
      1,
      null,
    ],
    'decimal(10, 2)': [0.1, 12.345, '12.34', 1e-7, 10, null],
    'decimal(30, 10)': [
      '12345678901234567.0000000001',
      '12345678901234567.0000000002',
      1.5,
      3,
      null,
    ],
    float: [0.1, 1.2345678, '1.2345678', 16777216, '0.3', null],
    double: [0.1, 0.30000000000000004, '0.1', 1e300, 5, null],
    date: [DATE, '2026-01-02', null],
    datetime: [DATE, '2026-01-02 11:12:13', null],
    'datetime(6)': [DATE, '2026-01-02 11:12:13.123456', null],
    'timestamp(3) null': [DATE, '2026-01-02 11:12:13.123', null],
    'time(3)': ['10:00:00.123', '-100:00:00', null],
    year: [2026, '1999', null],
    // Not the numbers 1 and 2: next to strings, they're the labels here.
    "enum('2', '1', 'a')": ['2', '1', 'a', null],
    "set('a', 'b', 'c')": ['a', 'a,c', '', 3, null],
    json: ['{"a":1}', '[1,2.50,"x"]', '"é"', '1', 'null', null],
    'binary(3)': [buffer(255, 1), buffer(1, 2, 3), 'ab', null],
    blob: [buffer(255, 1), buffer(), 'aé', null],
    'bit(8)': [1, 255, true, null],
    'varchar(40) character set latin1': ['é', 'a', 1.5, null],
    'varchar(40) character set utf8mb4 collate utf8mb4_bin': ['A', 'a', '😀', null],
  },
  postgres: {
    bigint: [...BIG, 5, null],
    'numeric(10, 2)': [0.1, '12.34', 10, null],
    real: [0.1, 1.2345678, '0.3', null],
    'double precision': [0.1, 0.30000000000000004, '0.1', 1e300, null],
    date: ['2026-01-02', null],
    timestamptz: [DATE, '2026-01-02 11:12:13.123456+00', null],
    timestamp: ['2026-01-02 11:12:13.123456', null],
    json: ['{"a": 1}', '[1,2.50,"x"]', null],
    jsonb: ['{"a":1}', '1', 'null', null],
    bytea: [buffer(255, 1), buffer(), null],
    uuid: ['00000000-0000-4000-8000-000000000001', null],
    'integer[]': [[1, 2], [], null],
  },
  sqlite: {
    float: [0.1, 1, '1.5', 'x', null],
    datetime: ['2026-01-01 10:00:00', 1767261600123, null],
    blob: [buffer(255, 1), 'a', 1, null],
  },
};

module.exports = (session) => {
  describe('patchMany() with ids and values of every type', function () {
    this.timeout(120000);

    const { knex } = session;
    const dialect = session.isMySql() ? 'mysql' : session.isPostgres() ? 'postgres' : 'sqlite';
    // The tables of `patch()` and of `patchMany()`. Each test has its own, as
    // objection remembers the types of the columns of a table.
    let tables = [];
    let numTests = 0;
    let One;
    let Many;

    const drop = async () => {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }

      tables = [];
    };

    const nextTables = async () => {
      await drop();
      numTests += 1;
      tables = [`pmt_one_${numTests}`, `pmt_many_${numTests}`];
      [One, Many] = tables.map((tableName) =>
        Object.assign(class Row extends Model {}, { tableName }).bindKnex(knex),
      );
    };

    const create = async (idType, valueType) => {
      await nextTables();

      for (const table of tables) {
        await knex.schema.createTable(table, (builder) => {
          builder.specificType('id', idType).notNullable().primary();
          builder.specificType('item_value', valueType);
          builder.string('name', 40);
        });
      }
    };

    // The rows as text that has all of each value.
    const rowsOf = async ({ tableName }, valueType) => {
      const text = {
        mysql: /^(float|bit)/.test(valueType)
          ? 'item_value + 0e0'
          : /^(binary|blob)/.test(valueType)
            ? 'hex(item_value)'
            : 'cast(item_value as char)',
        postgres: 'item_value::text',
        sqlite: 'quote(item_value)',
      };
      const rows = await knex(tableName)
        .select('name', knex.raw(`${text[dialect]} as value_text`))
        .orderBy('name');
      return rows.map((row) => `${row.name}: ${row.value_text}`);
    };

    const show = (value) =>
      Buffer.isBuffer(value) ? `0x${value.toString('hex')}` : `${typeof value} ${String(value)}`;

    const bigNumbersAsStrings = () => {
      const { connection } = session.opt.knexConfig;
      return Knex({
        ...session.opt.knexConfig,
        connection: {
          ...connection,
          supportBigNumbers: true,
          bigNumberStrings: true,
          bigIntAsNumber: false,
        },
      });
    };

    after(drop);

    for (const [type, ids] of Object.entries({ ...IDS.all, ...IDS[dialect] })) {
      it(`ids: ${type}`, async () => {
        await create(type.replace(/, as .*/, ''), 'integer');

        for (const table of tables) {
          for (const [i, id] of ids.entries()) {
            await knex(table).insert({ id, item_value: 0, name: `row ${i}` });
          }
        }

        // The last row, a neighbour of the others, must stay as it is.
        const rows = ids.slice(0, -1).map((id, i) => ({ id, item_value: i + 1 }));

        for (const { id, item_value } of rows) {
          expect(await One.query().findById(id)).to.have.property('item_value', 0);
          expect(await One.query().findById(id).patch({ item_value })).to.equal(1);
        }

        const found = await Many.query().findByIds(rows.map((row) => row.id));
        const count = await Many.query().patchMany(rows);
        expect(await rowsOf(Many, 'integer')).to.eql(await rowsOf(One, 'integer'));
        expect(count).to.equal(rows.length);
        expect(found).to.have.length(rows.length);
      });
    }

    describe('ids from 2^53 on, as strings', () => {
      const names = BIG.map((_, i) => `name ${i}`);

      it('of a composite key', async () => {
        await nextTables();

        for (const table of tables) {
          await knex.schema.createTable(table, (builder) => {
            builder.bigInteger('id').notNullable();
            builder.bigInteger('part').notNullable();
            builder.string('name', 40);
            builder.primary(['id', 'part']);
          });
        }

        const Pair = Object.assign(class Pair extends Model {}, {
          tableName: Many.tableName,
          idColumn: ['id', 'part'],
        }).bindKnex(knex);
        const pairs = BIG.flatMap((id) => BIG.map((part) => ({ id, part })));
        await knex(Many.tableName).insert(pairs);
        await Pair.query().patchMany(
          pairs.slice(0, -1).map((pair, i) => ({ ...pair, name: `name ${i}` })),
        );

        for (const [i, { id, part }] of pairs.entries()) {
          const { name } = await Pair.query().findById([id, part]);
          expect(name).to.equal(i === pairs.length - 1 ? null : `name ${i}`);
        }
      });

      it('of upsertGraph() with an updateBatchSize', async () => {
        await create('bigint', 'integer');
        // As the drivers return them to apps with such ids.
        const text = session.isPostgres() ? knex : session.isMySql() ? bigNumbersAsStrings() : null;

        if (text === null) {
          // sqlite3 returns them rounded.
          return;
        }

        try {
          await knex(Many.tableName).insert(BIG.map((id) => ({ id, item_value: 0, name: 'old' })));
          await Many.bindKnex(text)
            .query()
            .upsertGraph(
              BIG.map((id, i) => ({ id, name: names[i] })),
              { updateBatchSize: 10 },
            );

          for (const [i, id] of BIG.entries()) {
            expect((await Many.query().findById(id)).name).to.equal(names[i]);
          }
        } finally {
          if (text !== knex) {
            await text.destroy();
          }
        }
      });
    });

    for (const [type, values] of Object.entries({ ...VALUES.all, ...VALUES[dialect] })) {
      it(`values: ${type}`, async () => {
        await create('integer', type);

        // The values that the database stores: `patch()` fails with the others.
        const stored = [];
        await knex(One.tableName).insert({ id: 0, name: 'probe' });

        for (const item_value of values) {
          await One.query()
            .findById(0)
            .patch({ item_value })
            .then(
              () => stored.push(item_value),
              () => undefined,
            );
        }

        expect(stored.length).to.be.greaterThan(1);
        const value = fc.constantFrom(...stored);

        await fc.assert(
          fc.asyncProperty(
            fc.array(
              // A row without `to` leaves the column out.
              fc.record({ from: value, to: value }, { requiredKeys: ['from'] }),
              { minLength: 1, maxLength: 5 },
            ),
            async (changes) => {
              for (const table of tables) {
                await knex(table).delete();

                for (const [id, { from }] of changes.entries()) {
                  await knex(table).insert({ id, item_value: from });
                }
              }

              const rows = changes.map(({ to }, id) => ({
                id,
                name: `row ${id}`,
                ...(to !== undefined && { item_value: to }),
              }));

              for (const { id, ...patch } of rows) {
                await One.query().findById(id).patch(patch);
              }

              const error = await Many.query()
                .patchMany(rows)
                .then(
                  () => null,
                  (err) => err.message.slice(-300),
                );
              const result = {
                changes: changes.map(({ from, to }) => `${show(from)} to ${show(to)}`),
                error,
                rows: await rowsOf(Many, type),
              };

              expect(result).to.eql({
                ...result,
                error: null,
                rows: await rowsOf(One, type),
              });
            },
          ),
          { numRuns: 40 },
        );
      });
    }
  });
};
