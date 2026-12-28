const expect = require('expect.js');
const { Model } = require('../../../');

// `cursorPage()` by a column of every type: the pages must have every row once,
// in the order of the same query without pages. A cursor has the value of the
// last row as the driver reads it, which isn't always the value that the
// database sorts by.
const VALUES = {
  mysql: {
    tinyint: [-3, 0, 2, 7],
    bigint: ['-9007199254740995', '9007199254740993', '9007199254740994', '9007199254740995'],
    'bigint unsigned': [
      '1',
      '18446744073709551613',
      '18446744073709551614',
      '18446744073709551615',
    ],
    'decimal(10, 2)': ['-1.10', '0.10', '0.30', '19.99'],
    'decimal(30, 10)': ['0.1', '12345678901234567.0000000001', '12345678901234567.0000000002'],
    float: [-0.1, 0.1, 0.3, 1.2345678, 1.2345679, 16777216],
    double: [-0.1, 0.1, 0.30000000000000004, 1e300],
    boolean: [false, true],
    'varchar(20)': ['a', 'A', 'b', 'B ', 'é', 'z', '10', '9'],
    'varchar(20) character set utf8mb4 collate utf8mb4_bin': ['a', 'A', 'b', 'é', 'z', '10', '9'],
    text: ['a', 'A', 'b', ''],
    "enum('new', 'active', 'done')": ['new', 'active', 'done'],
    "set('new', 'active', 'done')": ['new', 'active', 'done', 'new,done'],
    date: ['2026-01-01', '2026-01-02', '2025-12-31'],
    datetime: ['2026-01-01 10:00:00', '2026-01-01 10:00:01'],
    'datetime(6)': ['2026-01-01 10:00:00.000001', '2026-01-01 10:00:00.000002'],
    'timestamp(6) null': ['2026-01-01 10:00:00.000001', '2026-01-01 10:00:00.000002'],
    time: ['-10:00:00', '09:00:00', '100:00:00'],
    'time(6)': ['09:00:00.000001', '09:00:00.000002'],
    year: [1999, 2026, 2030],
  },
  postgres: {
    smallint: [-3, 0, 2, 7],
    bigint: ['-9007199254740995', '9007199254740993', '9007199254740994', '9007199254740995'],
    'numeric(10, 2)': ['-1.10', '0.10', '0.30', '19.99'],
    'numeric(30, 10)': ['0.1', '12345678901234567.0000000001', '12345678901234567.0000000002'],
    real: [-0.1, 0.1, 0.3, 1.2345678, 1.2345679, 16777216],
    'double precision': [-0.1, 0.1, 0.30000000000000004, 1e300],
    boolean: [false, true],
    'varchar(20)': ['a', 'A', 'b', 'B ', 'é', 'z', '10', '9'],
    'char(3)': ['a', 'ab', 'abc'],
    text: ['a', 'A', 'b', ''],
    uuid: [
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002',
      'ffffffff-0000-4000-8000-000000000000',
    ],
    cpt_status: ['new', 'active', 'done'],
    date: ['2026-01-01', '2026-01-02', '2025-12-31'],
    timestamp: ['2026-01-01 10:00:00.000001', '2026-01-01 10:00:00.000002'],
    timestamptz: ['2026-01-01 10:00:00.000001+00', '2026-01-01 10:00:00.000002+00'],
    time: ['09:00:00.000001', '09:00:00.000002', '23:00:00'],
    inet: ['10.0.0.1', '10.0.0.10', '10.0.0.9'],
  },
  sqlite: {
    integer: [-3, 0, 2, 7],
    real: [-0.1, 0.1, 0.30000000000000004, 1e300],
    boolean: [0, 1],
    'varchar(20)': ['a', 'A', 'b', 'B ', 'é', 'z', '10', '9'],
    'text collate nocase': ['a', 'A', 'b', ''],
    datetime: ['2026-01-01 10:00:00', '2026-01-01 10:00:01'],
    numeric: [1, 1.5, 2, 'a', 'b'],
  },
};

module.exports = (session) => {
  describe('cursorPage() by a column of every type', () => {
    const { knex } = session;
    const dialect = session.isMySql() ? 'mysql' : session.isPostgres() ? 'postgres' : 'sqlite';
    const TABLE = 'cptItems';

    class Item extends Model {
      static tableName = TABLE;
    }

    const BoundItem = Item.bindKnex(knex);
    const drop = async () => {
      await knex.schema.dropTableIfExists(TABLE);

      if (dialect === 'postgres') {
        await knex.raw('drop type if exists cpt_status');
      }
    };

    before(async () => {
      await drop();

      if (dialect === 'postgres') {
        await knex.raw(`create type cpt_status as enum ('new', 'active', 'done')`);
      }
    });

    after(drop);

    for (const [type, values] of Object.entries(VALUES[dialect])) {
      it(type, async () => {
        await knex.schema.dropTableIfExists(TABLE);
        await knex.schema.createTable(TABLE, (table) => {
          table.integer('id').primary();
          table.specificType('value', type);
        });

        // Each value three times, and three nulls, in a mixed order (31 is a prime, and
        // more than the rows).
        const rows = [...values, null].flatMap((value) => [value, value, value]);
        await knex(TABLE).insert(rows.map((value, i) => ({ id: ((i * 11) % 31) + 1, value })));

        const failures = [];

        for (const direction of ['asc', 'desc']) {
          const query = () => BoundItem.query().orderBy('value', direction);
          const wanted = (await query().orderBy('id')).map((it) => it.id);

          for (const limit of [1, 2, 5]) {
            const ids = [];
            let after = null;

            do {
              const page = await query().cursorPage(limit, after);
              ids.push(...page.results.map((it) => it.id));
              after = page.next;
            } while (after !== null && ids.length <= rows.length);

            if (JSON.stringify(ids) !== JSON.stringify(wanted)) {
              failures.push({ direction, limit, ids: ids.join(), wanted: wanted.join() });
            }
          }
        }

        expect(failures).to.eql([]);
      });
    }
  });
};
