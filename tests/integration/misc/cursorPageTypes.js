const expect = require('expect.js');
const fc = require('fast-check');
const Knex = require('knex');
const { Model, snakeCaseMappers } = require('../../../');
const { recordOfSome } = require('../../../testUtils/randomRecords');

// `cursorPage()` by a column of every type: the pages must have every row once,
// in the order of the same query without pages. A cursor has the value of the
// last row as the driver reads it, which isn't always the value that the
// database sorts by: MySQL sorts an `enum` by the position of its value, and
// the drivers round a `float` and a large `bigint`.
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
    // Labels that look like positions, in another order.
    "enum('10', '2', '1')": ['10', '2', '1'],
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

const BIG_IDS = Array.from({ length: 9 }, (_, i) => `900719925474099${i + 1}`);

// How the drivers of MySQL and MariaDB can return large numbers and dates.
const SETTINGS = {
  'large numbers as strings': { supportBigNumbers: true, bigIntAsNumber: false },
  'all large integers and dates as strings': {
    supportBigNumbers: true,
    bigNumberStrings: true,
    dateStrings: true,
  },
  'decimals as numbers': { decimalNumbers: true, decimalAsNumber: true },
  'a typeCast that reads strings': {
    typeCast: (field, next) => (field.type === 'BLOB' ? next() : field.string()),
  },
};

module.exports = (session) => {
  describe('cursorPage() by a column of every type', function () {
    this.timeout(120000);

    const { knex } = session;
    const dialect = session.isMySql() ? 'mysql' : session.isPostgres() ? 'postgres' : 'sqlite';
    const types = Object.entries(VALUES[dialect]);
    const tableOf = (i) => `cpt_items_${i}`;
    const created = new Set();

    const drop = async () => {
      for (const table of created) {
        await knex.schema.dropTableIfExists(table);
      }

      if (dialect === 'postgres') {
        await knex.raw('drop type if exists cpt_status');
      }
    };

    // A table with each of the values three times, and three nulls, in a mixed
    // order: 31 is a prime, and more than the rows.
    const createItems = async (table, type, values) => {
      created.add(table);
      await knex.schema.dropTableIfExists(table);
      await knex.schema.createTable(table, (builder) => {
        builder.integer('id').notNullable().primary();
        builder.specificType('item_value', type);
      });
      const rows = [...values, null].flatMap((value) => [value, value, value]);
      await knex(table).insert(
        rows.map((value, i) => ({ id: ((i * 11) % 31) + 1, item_value: value })),
      );
    };

    const modelOf = (table, props, db = knex) =>
      Object.assign(class Item extends Model {}, { tableName: table, ...props }).bindKnex(db);

    // Compares the ids of all pages with the ids of the query without pages.
    const check = async (query, limits = [1, 2, 5]) => {
      const failures = [];

      for (const limit of limits) {
        for (const direction of ['asc', 'desc']) {
          const wanted = (await query(direction).orderBy('id', direction)).map((it) => it.id);
          const ids = [];
          let after = null;

          do {
            const page = await query(direction).cursorPage(limit, after);
            ids.push(...page.results.map((it) => it.id));
            after = page.next;
          } while (after !== null && ids.length <= wanted.length);

          expect(wanted).not.to.be.empty();

          if (ids.join() !== wanted.join()) {
            failures.push({ direction, limit, ids: ids.join(), wanted: wanted.join() });
          }
        }
      }

      expect(failures).to.eql([]);
    };

    before(async () => {
      await drop();

      if (dialect === 'postgres') {
        await knex.raw(`create type cpt_status as enum ('new', 'active', 'done')`);
      }
    });

    after(drop);

    const checkType = (i, db) => {
      const Item = modelOf(tableOf(i), {}, db);
      return check((direction) => Item.query().orderBy('item_value', direction));
    };

    // The texts of the ids of all pages, as a number can't have them.
    const pagesOfBigIds = async (db) => {
      const Item = modelOf('cpt_big_ids', {}, db);
      const textType = dialect === 'mysql' ? 'char' : 'text';
      const seen = [];
      let after = null;

      do {
        const page = await Item.query()
          .select('id', db.raw(`cast(id as ${textType}) as id_text`))
          .cursorPage(2, after);
        seen.push(...page.results.map((it) => it.id_text));
        after = page.next;
      } while (after !== null && seen.length <= BIG_IDS.length);

      return seen;
    };

    before(async () => {
      for (const [i, [type, values]] of types.entries()) {
        await createItems(tableOf(i), type, values);
      }

      created.add('cpt_big_ids');
      await knex.schema.dropTableIfExists('cpt_big_ids');
      await knex.schema.createTable('cpt_big_ids', (builder) => {
        builder.bigInteger('id').notNullable().primary();
      });

      for (const id of BIG_IDS) {
        // As SQL: sqlite3 has no way to bind them.
        await knex.raw(`insert into cpt_big_ids (id) values (${id})`);
      }
    });

    types.forEach(([type], i) => {
      it(type, () => checkType(i, knex));
    });

    it('a bigint id from 2^53 on', async () => {
      expect(await pagesOfBigIds(knex)).to.eql(BIG_IDS);
    });

    // Orders of up to three columns with nulls, of which many rows have the same
    // value, with the nulls where the database or the query puts them.
    it('random orders', async () => {
      const table = 'cpt_orders';
      const label = { mysql: "enum('new', 'active', 'done')", postgres: 'cpt_status' };
      const columns = {
        label: [label[dialect] ?? 'text', ['new', 'active', 'done', null]],
        amount: [dialect === 'postgres' ? 'real' : 'float', [0.1, 0.3, 1.2345678, null]],
        rank: ['integer', [1, 2, null]],
        name: ['varchar(20)', ['a', 'b', null]],
      };
      created.add(table);
      await knex.schema.dropTableIfExists(table);
      await knex.schema.createTable(table, (builder) => {
        builder.integer('id').notNullable().primary();

        for (const [name, [type]] of Object.entries(columns)) {
          builder.specificType(name, type);
        }
      });
      await knex(table).insert(
        Array.from({ length: 60 }, (_, i) => ({
          id: ((i * 11) % 61) + 1,
          label: columns.label[1][i % 4],
          amount: columns.amount[1][(i >> 1) % 4],
          rank: columns.rank[1][i % 3],
          name: columns.name[1][(i >> 2) % 3],
        })),
      );

      const Item = modelOf(table);
      const order = recordOfSome(
        {
          column: fc.constantFrom(...Object.keys(columns)),
          order: fc.constantFrom('asc', 'desc'),
          nulls: fc.constantFrom('first', 'last'),
        },
        ['column', 'order'],
      );

      await fc.assert(
        fc.asyncProperty(
          fc.uniqueArray(order, { minLength: 1, maxLength: 3, selector: (it) => it.column }),
          fc.integer({ min: 1, max: 25 }),
          fc.option(fc.constantFrom('new', 'done')),
          async (orders, limit, without) => {
            const query = () => {
              const items = Item.query().orderBy(orders);
              return without === null ? items : items.whereNot('label', without);
            };
            const wanted = (await query().orderBy('id', orders.at(-1).order)).map((it) => it.id);
            const ids = [];
            let after = null;

            do {
              const page = await query().cursorPage(limit, after);
              // Only the last page isn't full.
              expect(page.results.length === limit || page.next === null).to.equal(true);
              ids.push(...page.results.map((it) => it.id));
              after = page.next;
            } while (after !== null && ids.length <= wanted.length);

            expect(ids).to.eql(wanted);
          },
        ),
        { numRuns: 60 },
      );
    });

    if (!session.isMySql()) {
      return;
    }

    for (const [name, setting] of Object.entries(SETTINGS)) {
      describe(`with ${name}`, () => {
        let db;

        before(() => {
          const { connection } = session.opt.knexConfig;
          db = Knex({ ...session.opt.knexConfig, connection: { ...connection, ...setting } });
        });

        after(() => db.destroy());

        types.forEach(([type], i) => {
          it(type, () => checkType(i, db));
        });

        it('a bigint id from 2^53 on', async () => {
          expect(await pagesOfBigIds(db)).to.eql(BIG_IDS);
        });
      });
    }

    describe('the types of the columns', () => {
      const ENUM = "enum('new', 'active', 'done')";
      const values = ['new', 'active', 'done'];
      const queries = [];
      const onQuery = ({ sql }) => queries.push(sql);
      const table = 'cpt_enum_items';

      before(() => createItems(table, ENUM, values));

      beforeEach(() => {
        queries.length = 0;
        knex.on('query', onQuery);
      });

      afterEach(() => {
        knex.off('query', onQuery);
      });

      it('are read once for a table and its sort columns', async () => {
        const Item = modelOf(table);
        const { next } = await Item.query().orderBy('item_value').cursorPage(3);
        expect(queries).to.have.length(2);
        expect(queries[0]).to.match(/^select `item_value` from `cpt_enum_items` limit \?$/);

        await Item.query().orderBy('item_value').cursorPage(3, next);
        await Item.query().orderBy('item_value').cursorPage(3);
        await knex.transaction((trx) =>
          Item.query(trx).orderBy('item_value', 'desc').cursorPage(3),
        );
        expect(
          queries.filter((sql) => /limit \?$/.test(sql) && !/cast\(/.test(sql)),
        ).to.have.length(1);
      });

      it('are not read for the order of the ids', async () => {
        await modelOf(table).query().cursorPage(3);
        expect(queries).to.have.length(1);
      });

      it('are read with an alias', () =>
        check(
          (direction) => modelOf(table).query().alias('i').orderBy('i.item_value', direction),
          [2],
        ));

      it('are read from a subquery and a with()', async () => {
        const Item = modelOf(table);
        const items = () => Item.query().whereNot('item_value', 'done');

        await check(
          (direction) => Item.query().from(items().as(table)).orderBy('item_value', direction),
          [2],
        );
        await check(
          (direction) =>
            Item.query()
              .with('some', items())
              .from(`some as ${table}`)
              .orderBy('item_value', direction),
          [2],
        );
      });

      it('are read for renamed columns', () =>
        check(
          (direction) =>
            modelOf(table, { columnNameMappers: snakeCaseMappers() })
              .query()
              .orderBy('item_value', direction),
          [2],
        ));

      it('are read for an orderBy() of a runBefore() hook', async () => {
        const Item = modelOf(table);
        const query = () =>
          Item.query().runBefore((_, builder) => {
            builder.orderBy('item_value', 'desc');
          });
        const wanted = await Item.query().orderBy('item_value', 'desc').orderBy('id', 'desc');
        const first = await query().cursorPage(4);
        const second = await query().cursorPage(20, first.next);

        expect([...first.results, ...second.results]).to.eql(wanted);
      });

      it('are the position of an enum value in the cursor', async () => {
        const { next } = await modelOf(table).query().orderBy('item_value').cursorPage(4);
        const cursor = JSON.parse(Buffer.from(next, 'base64url').toString());

        // The first row of 'new' follows three nulls.
        expect(cursor.v[0]).to.eql({ $number: '1', $text: 'new' });
      });

      // MySQL and MariaDB have no ranges of an enum or a set, so a page asks for
      // the rows with the value of the cursor first. `index` would be a scan of
      // the index from its start.
      for (const [type, values] of [
        [ENUM, ['new', 'active', 'done']],
        ["set('new', 'active')", ['new', 'active', 'new,active']],
        ['float', [0.1, 0.3, 1.2345678]],
        ['bigint', ['9007199254740993', '9007199254740994', '9007199254740995']],
      ]) {
        it(`find the rows of a page with an index on the column: ${type}`, async () => {
          const indexed = `cpt_indexed_${type.slice(0, 3)}`;
          await createItems(indexed, type, values);
          await knex.schema.alterTable(indexed, (builder) => {
            builder.index(['item_value', 'id'], 'cpt_index');
          });
          const query = () =>
            modelOf(indexed).query().forceIndex('cpt_index').orderBy('item_value');
          // After the nulls and the first row of the second value.
          const { next } = await query().cursorPage(7);
          const pages = [];
          const onPage = (page) => pages.push(page);

          knex.on('query', onPage);
          const { results } = await query().cursorPage(1, next);
          knex.off('query', onPage);

          expect(results).to.have.length(1);
          expect(pages).to.have.length(1);
          const [[plan]] = await knex.raw(
            `explain format=traditional ${pages[0].sql}`,
            pages[0].bindings,
          );
          expect(plan.type).to.equal('range');
          expect(plan.key).to.equal('cpt_index');
          expect(plan.Extra ?? '').not.to.contain('filesort');
        });
      }
    });
  });
};
