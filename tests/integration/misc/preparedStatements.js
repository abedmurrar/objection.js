const expect = require('expect.js');
const Knex = require('knex');
const { Model, UniqueViolationError } = require('../../../');

// `Model.usePreparedStatements`: the queries that the SQL cache runs again go
// through the driver's `execute()` on MySQL and MariaDB.
module.exports = (session) => {
  describe('Model.usePreparedStatements', () => {
    const knex = session.knex;
    const driverName = knex.client.driverName;
    const prepares = driverName === 'mysql2' || driverName === 'mariadb';

    class Item extends Model {
      static get tableName() {
        return 'prepared_items';
      }

      static get useSqlCache() {
        return true;
      }

      static get usePreparedStatements() {
        return true;
      }
    }

    class TextItem extends Model {
      static get tableName() {
        return 'prepared_items';
      }

      static get useSqlCache() {
        return true;
      }

      static get usePreparedStatements() {
        return false;
      }
    }

    // The statements that the server ran with `execute()`, for every session.
    async function executeCount() {
      const result = await knex.raw(`show global status like 'Com_stmt_execute'`);
      return Number(result[0][0].Value);
    }

    // The statements that `run` made the server execute.
    async function executesOf(run) {
      const before = await executeCount();
      await run();
      return (await executeCount()) - before;
    }

    before(async () => {
      await knex.schema.dropTableIfExists('prepared_items');
      await knex.schema.createTable('prepared_items', (table) => {
        table.integer('id').primary();
        table.string('name').unique();
        table.integer('num');
        table.decimal('price', 10, 2);
        table.dateTime('seenAt');
      });
    });

    after(async () => {
      await knex.schema.dropTableIfExists('prepared_items');
    });

    beforeEach(async () => {
      await knex('prepared_items').delete();
      await knex('prepared_items').insert([
        { id: 1, name: 'a', num: 10, price: '12.50', seenAt: new Date('2026-01-02T03:04:05Z') },
        { id: 2, name: 'b', num: 20, price: '1.00', seenAt: new Date('2026-06-01T00:00:00Z') },
        { id: 3, name: 'c', num: 30, price: '0.10', seenAt: null },
      ]);
    });

    const plain = (it) => (Array.isArray(it) ? it.map(plain) : it && { ...it });

    it('should return what the text protocol returns', async () => {
      const queries = [
        (M) => M.query(knex).findById(1),
        (M) => M.query(knex).findById(3),
        (M) => M.query(knex).findById(99),
        (M) => M.query(knex).where('num', '>', 10).orderBy('id', 'desc'),
        (M) => M.query(knex).where('name', 'like', 'b%'),
        (M) => M.query(knex).select('id', 'price').orderBy('price').limit(2).offset(1),
        (M) => M.query(knex).findByIds([1, 2, 3]),
        (M) => M.query(knex).where('num', '10'),
      ];

      for (const query of queries) {
        // The first run of each shape compiles it, the second comes from the
        // cache.
        await query(Item);
        await query(TextItem);
        expect(plain(await query(Item))).to.eql(plain(await query(TextItem)));
      }
    });

    if (!prepares) {
      // Other databases run the queries as without the option, which the test
      // above checks.
      return;
    }

    it('should run the queries of the cache with execute()', async () => {
      await Item.query(knex).findById(1);

      const executes = await executesOf(async () => {
        for (let id = 1; id <= 5; ++id) {
          await Item.query(knex).findById(id);
        }
      });

      expect(executes).to.equal(5);
    });

    it('should use the text protocol for the first run of a shape and without the option', async () => {
      const first = await executesOf(() => Item.query(knex).where('num', '<', 25));
      expect(first).to.equal(0);

      await TextItem.query(knex).where('num', '<', 25);
      const text = await executesOf(() => TextItem.query(knex).where('num', '<', 25));
      expect(text).to.equal(0);
    });

    it('patch() and delete() should write with execute()', async () => {
      await Item.query(knex).patch({ num: 11 }).where('id', 99);
      await Item.query(knex).deleteById(99);

      const executes = await executesOf(async () => {
        expect(await Item.query(knex).patch({ num: 12 }).where('id', 1)).to.equal(1);
        expect(await Item.query(knex).deleteById(3)).to.equal(1);
      });

      expect(executes).to.equal(2);
      expect(await knex('prepared_items').orderBy('id').pluck('num')).to.eql([12, 20]);
    });

    it('insert() should write with execute(), and set the id', async () => {
      await Item.query(knex).insert({ id: 10, name: 'j', num: 100, price: null });

      const executes = await executesOf(async () => {
        const item = await Item.query(knex).insert({ price: '2.50', num: 110, name: 'k', id: 11 });
        expect(item.id).to.equal(11);
      });

      expect(executes).to.equal(0);

      // The price of the first two was `null` and a string, which are two shapes.
      const cached = await executesOf(async () => {
        await Item.query(knex).insert({ id: 12, name: 'l', num: 120, price: '3.50' });
        await Item.query(knex).insert({ id: 13, name: 'm', num: 130, price: null });
      });

      expect(cached).to.equal(2);
      expect(
        await knex('prepared_items')
          .where('id', '>', 9)
          .orderBy('id')
          .select('name', 'num', 'price'),
      ).to.eql([
        { name: 'j', num: 100, price: null },
        { name: 'k', num: 110, price: '2.50' },
        { name: 'l', num: 120, price: '3.50' },
        { name: 'm', num: 130, price: null },
      ]);
    });

    // `Number('oops')` is NaN. In the text protocol it is a name, `num >= NaN`,
    // which the server rejects. A prepared statement would send it as a double,
    // and every number is `>=` and `!=` that one on MySQL and MariaDB, so the
    // delete below would delete every row.
    it('NaN and Infinity should never be sent with execute()', async () => {
      const queries = {
        '=': (num) => Item.query(knex).where('num', num),
        '!=': (num) => Item.query(knex).where('num', '!=', num),
        '<': (num) => Item.query(knex).where('num', '<', num),
        '>=': (num) => Item.query(knex).where('num', '>=', num),
        whereIn: (num) => Item.query(knex).whereIn('num', [num, 1]),
        whereBetween: (num) => Item.query(knex).whereBetween('num', [num, num]),
        findById: (num) => Item.query(knex).findById(num),
        delete: (num) => Item.query(knex).delete().where('num', '>=', num),
        'patch by it': (num) => Item.query(knex).patch({ price: '9.00' }).where('num', '!=', num),
        'patch to it': (num) => Item.query(knex).findById(99).patch({ num }),
      };
      const before = await knex('prepared_items').orderBy('id');

      for (const [name, query] of Object.entries(queries)) {
        for (const num of [NaN, Infinity, -Infinity]) {
          // The shape is in the cache, and ran as a prepared statement.
          const trx = await knex.transaction();
          await query(1000).transacting(trx);
          await query(1000).transacting(trx);
          await trx.rollback();

          const outcomes = [];
          const executes = await executesOf(async () => {
            try {
              const result = await query(num);
              outcomes.push(`${name} ${num}: ${JSON.stringify(result)}`);
            } catch (err) {
              expect(err.message).to.contain('Unknown column');
            }
          });

          expect(outcomes).to.eql([]);
          expect(executes).to.equal(0);
        }
      }

      expect(await knex('prepared_items').orderBy('id')).to.eql(before);
    });

    it('a string should be compared as a string after a number', async () => {
      // On one connection, whose statement MySQL keeps the types of.
      await Item.transaction(knex, async (trx) => {
        const idsOf = async (name) =>
          (await Item.query(trx).where('name', name).orderBy('id')).map((item) => item.id);

        for (let run = 0; run < 3; ++run) {
          // MySQL compares a text column with a number as numbers, and 'a' is 0.
          expect(await idsOf(0)).to.eql([1, 2, 3]);
          expect(await idsOf('b')).to.eql([2]);
          expect(await idsOf('zzz')).to.eql([]);
          expect(await idsOf('0')).to.eql([]);
        }

        // The strict mode rejects a write that compares 'a' with a number.
        await trx.raw("set @sqlMode = @@sql_mode, session sql_mode = ''");

        try {
          for (let run = 0; run < 3; ++run) {
            expect(await Item.query(trx).patch({ num: run }).where('name', 0)).to.equal(3);
            expect(await Item.query(trx).patch({ num: 50 }).where('name', 'zzz')).to.equal(0);
            expect(await Item.query(trx).delete().where('name', 'zzz')).to.equal(0);
          }
        } finally {
          await trx.raw('set session sql_mode = @sqlMode');
        }

        expect(await trx('prepared_items').orderBy('id').pluck('num')).to.eql([2, 2, 2]);
      });
    });

    it('a where() should find what the text protocol finds, in any order of the types', async () => {
      const VALUES = [
        10,
        10.4,
        0,
        -1,
        12.5,
        1e15,
        true,
        false,
        10n,
        'b',
        'zzz',
        '',
        '10',
        '10.4',
        '12.50',
        '1e1',
        new Date('2026-01-02T03:04:05Z'),
        '2026-06-01',
      ];
      const differences = [];

      await Item.transaction(knex, async (trx) => {
        const found = async (M, column, operator, value) => {
          try {
            const items = await M.query(trx).where(column, operator, value).orderBy('id');
            return items.map((item) => item.id).join(',');
          } catch (err) {
            return err.nativeError?.code ?? err.message;
          }
        };

        for (const column of ['id', 'name', 'num', 'price']) {
          for (const operator of ['=', '>=', '<']) {
            // The second and the third time, the statements have run before, the
            // third time in the other order.
            for (const values of [VALUES, VALUES, VALUES.toReversed()]) {
              for (const value of values) {
                const text = await found(TextItem, column, operator, value);
                const prepared = await found(Item, column, operator, value);

                if (prepared !== text) {
                  differences.push(
                    `${column} ${operator} ${typeof value} ${String(value)}: ${text} became ${prepared}`,
                  );
                }
              }
            }
          }
        }
      });

      expect(differences).to.eql([]);
    });

    // The drivers send the values of a prepared statement with types, a number
    // as a double, which a column can store in another way than the same number
    // in the SQL.
    describe('the values of a write', () => {
      const VALUES = {
        int: [7, -1, 0, true, false, '7', 7n, null],
        bigint: [7, 9007199254740991, 9007199254740993n, '9007199254740993', null],
        decimal: [7, 0.1, 1234567.8912, 1e15, '0.10', 10n, null],
        double: [7, 0.1, 1e21, 1.7976931348623157e308, '0.1', null],
        float: [7, 0.1, 16777217, null],
        varchar: [7, 0.1, 1.5, 1e15, 123456789012345680, 1e21, 1e-7, true, 10n, 'text', '', null],
        json: [7, 0.1, 1e15, 1e21, true, false, 10n, '7', '"x"', '{"a":[1,2.0,null]}', null],
        bit: [7, 0, 255, true, 7n, null],
        year: [2026, 0, 26, '26', null],
        enum: [1, 2, '1', 'b', null],
        datetime: [
          new Date('2026-01-02T03:04:05.678Z'),
          '2026-01-02 03:04:05',
          20260102030405,
          null,
        ],
        time: ['12:34:56', 123456, null],
      };

      before(async () => {
        await knex.schema.dropTableIfExists('prepared_values');
        await knex.raw(`
          create table prepared_values (
            id int primary key auto_increment, \`int\` int, \`bigint\` bigint,
            \`decimal\` decimal(20, 4), \`double\` double, \`float\` float,
            \`varchar\` varchar(100), \`json\` json, \`bit\` bit(8), \`year\` year,
            \`enum\` enum('a', '1', 'b'), \`datetime\` datetime(3), \`time\` time
          )`);
      });

      after(() => knex.schema.dropTableIfExists('prepared_values'));

      class Value extends Item {
        static get tableName() {
          return 'prepared_values';
        }
      }

      class TextValue extends TextItem {
        static get tableName() {
          return 'prepared_values';
        }
      }

      // What the column has after `write`, or the code of its error.
      async function stored(column, write) {
        try {
          const id = await write();
          const [rows] = await knex.raw('select hex(??) as h, ?? as v from ?? where id = ?', [
            column,
            column,
            'prepared_values',
            id,
          ]);
          return `${rows[0].h} ${rows[0].v instanceof Date ? rows[0].v.toISOString() : JSON.stringify(rows[0].v)}`;
        } catch (err) {
          return `${(err.nativeError ?? err).code}`;
        }
      }

      async function insertedRow() {
        return (await knex('prepared_values').insert({ id: null }))[0];
      }

      // The differences that the recipe of the SQL cache lists: MySQL doesn't read
      // two digits as a year, and orders JSON in another way against a boolean.
      const differsOnMySql = (column, operator, value) =>
        (column === 'year' && String(value) === '26') ||
        (column === 'json' && typeof value === 'boolean' && operator !== '=' && operator !== '<>');

      it('a where() should find what the text protocol finds', async () => {
        const differences = [];
        await knex('prepared_values').delete();

        for (const [column, values] of Object.entries(VALUES)) {
          for (const value of values) {
            // Some values aren't valid JSON.
            await knex('prepared_values')
              .insert({ [column]: value })
              .catch(() => {});
          }
        }

        const found = async (M, column, operator, value) => {
          try {
            const rows = await M.query(knex).where(column, operator, value).orderBy('id');
            return rows.map((row) => row.id).join(',');
          } catch (err) {
            return `${(err.nativeError ?? err).code}`;
          }
        };

        for (const [column, values] of Object.entries(VALUES)) {
          for (const operator of ['=', '>=', '<', '<>']) {
            for (const value of [...values, ...values]) {
              if (value === null || differsOnMySql(column, operator, value)) {
                continue;
              }

              const text = await found(TextValue, column, operator, value);
              // The first run of the shape uses the text protocol.
              await found(Value, column, operator, value);
              const prepared = await found(Value, column, operator, value);

              if (prepared !== text) {
                differences.push(
                  `${column} ${operator} ${show(value)}: ${text} became ${prepared}`,
                );
              }
            }
          }
        }

        expect(differences).to.eql([]);
      });

      const show = (value) =>
        value instanceof Date ? value.toISOString() : `${typeof value} ${String(value)}`;

      const WRITES = {
        'insert()': (column, value) => async () =>
          (await Value.query(knex).insert({ [column]: value })).id,
        'patch()': (column, value) => async () => {
          const id = await insertedRow();
          await Value.query(knex)
            .findById(id)
            .patch({ [column]: value });
          return id;
        },
      };

      for (const [name, write] of Object.entries(WRITES)) {
        it(`${name} should store what the text protocol stores`, async () => {
          const differences = [];

          for (const [column, values] of Object.entries(VALUES)) {
            for (const value of values) {
              const text = await stored(
                column,
                async () => (await knex('prepared_values').insert({ [column]: value }))[0],
              );
              // The first run of the shape uses the text protocol.
              await stored(column, write(column, value));
              const prepared = await stored(column, write(column, value));

              if (prepared !== text) {
                differences.push(`${column} ${show(value)}: ${text} became ${prepared}`);
              }
            }
          }

          expect(differences).to.eql([]);
        });
      }
    });

    // The drivers read the rows of the two protocols with different code, which
    // these settings change.
    describe('the rows with each setting of the connection', () => {
      const COLUMNS = {
        tiny1: 'tinyint(1)',
        tiny: 'tinyint unsigned',
        small: 'smallint',
        medium: 'mediumint',
        int: 'int',
        big: 'bigint',
        ubig: 'bigint unsigned',
        decimal: 'decimal(20, 4)',
        float: 'float',
        double: 'double',
        year: 'year',
        date: 'date',
        datetime: 'datetime',
        datetime3: 'datetime(3)',
        timestamp6: 'timestamp(6) null',
        time: 'time',
        time3: 'time(3)',
        varchar: 'varchar(100)',
        text: 'text',
        blob: 'blob',
        bit: 'bit(8)',
        enum: "enum('a', 'b')",
        set: "set('a', 'b')",
        json: 'json',
        // After every other one: a column that is read wrong moves it.
        last: 'varchar(100)',
      };

      const ROWS = [
        {
          tiny1: 1,
          tiny: 200,
          small: -300,
          medium: 70000,
          int: 123456789,
          big: 1234567890,
          ubig: 42,
          decimal: '12.5000',
          float: 0.1,
          double: 0.1,
          year: 2026,
          date: '2026-01-02',
          datetime: '2026-01-02 03:04:05',
          datetime3: '2026-01-02 03:04:05.678',
          timestamp6: '2026-01-02 03:04:05.678901',
          time: '12:34:56',
          time3: '12:34:56.789',
          varchar: 'text',
          text: 'täxt',
          blob: Buffer.from([0, 1, 255]),
          bit: 5,
          enum: 'b',
          set: 'a,b',
          json: '{"a":[1,"b",null]}',
          last: 'last',
        },
        {
          tiny1: 0,
          tiny: 0,
          small: 0,
          medium: -1,
          int: -2147483648,
          big: '-9223372036854775808',
          ubig: '18446744073709551615',
          decimal: '-1234567890123456.7891',
          float: 16777216,
          double: 1.7976931348623157e308,
          year: 0,
          date: '1000-01-01',
          datetime: '2026-06-01 00:00:00',
          datetime3: '2026-06-01 00:00:00.000',
          timestamp6: '2026-06-01 00:00:00.000000',
          time: '-838:59:59',
          time3: '00:00:00.000',
          varchar: '',
          text: '',
          blob: Buffer.alloc(0),
          bit: 0,
          enum: 'a',
          set: '',
          json: '"text"',
          last: 'last',
        },
        // Zero dates, which `insert ignore` stores in the strict mode too.
        {
          date: '0000-00-00',
          datetime: '0000-00-00 00:00:00',
          big: '9007199254740993',
          last: 'last',
        },
        { last: 'last' },
      ];

      const isMySql2 = driverName === 'mysql2';
      const readString = (field) => field.string('utf8');

      const SETTINGS = {
        none: {},
        'dateStrings: true': { dateStrings: true },
        "timezone: 'Z'": { timezone: 'Z' },
        "timezone: '+05:30'": { timezone: '+05:30' },
        'supportBigNumbers: true': { supportBigNumbers: true },
        'bigNumberStrings: true': { supportBigNumbers: true, bigNumberStrings: true },
        'jsonStrings: true': { jsonStrings: true },
        ...(isMySql2
          ? {
              'decimalNumbers: true': { decimalNumbers: true },
              'typeCast: false': { typeCast: false },
            }
          : {
              'bigIntAsNumber: true': { bigIntAsNumber: true },
              'decimalAsNumber: true': { decimalAsNumber: true },
              'autoJsonMap: false': { autoJsonMap: false },
            }),
        'a typeCast that calls next()': { typeCast: (_field, next) => next() },
        'a typeCast for booleans': {
          typeCast: (field, next) =>
            field.type === 'TINY' && (field.length ?? field.columnLength) === 1
              ? readString(field) === '1'
              : next(),
        },
        'a typeCast that reads strings': { typeCast: readString },
      };

      const TABLE = 'prepared_rows';

      class PreparedRow extends Item {
        static get tableName() {
          return TABLE;
        }
      }

      class TextRow extends TextItem {
        static get tableName() {
          return TABLE;
        }
      }

      before(async () => {
        const columns = Object.entries(COLUMNS).map(([name, type]) => `\`${name}\` ${type}`);
        await knex.schema.dropTableIfExists(TABLE);
        await knex.raw(`create table ${TABLE} (id int primary key, ${columns.join(', ')})`);

        for (const [i, row] of ROWS.entries()) {
          await knex(TABLE)
            .insert({ id: i + 1, ...row })
            .onConflict()
            .ignore();
        }
      });

      after(() => knex.schema.dropTableIfExists(TABLE));

      function show(value) {
        if (value instanceof Date) {
          return `date ${Number.isNaN(value.getTime()) ? 'invalid' : value.toISOString()}`;
        } else if (Buffer.isBuffer(value)) {
          return `buffer ${value.toString('hex')}`;
        } else {
          return `${typeof value} ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`;
        }
      }

      // `FLOAT`, and `TIME(3)` with mariadb, are read with the text protocol.
      const TEXT_COLUMNS = ['float', 'time3'];
      const PREPARED_COLUMNS = Object.keys(COLUMNS).filter((it) => !TEXT_COLUMNS.includes(it));

      async function read(M, db, id, columns) {
        try {
          return await M.query(db)
            .findById(id)
            .select('id', ...columns);
        } catch (err) {
          return { error: String(err.message).slice(0, 80) };
        }
      }

      for (const [name, setting] of Object.entries(SETTINGS)) {
        it(name, async () => {
          const config = session.opt.knexConfig;
          const db = Knex({
            ...config,
            connection: { ...config.connection, ...setting },
            pool: { min: 0, max: 1 },
          });
          const differences = [];

          // Reads every row twice, and returns how many reads used `execute()`.
          async function compare(columns) {
            // The first run of the shape uses the text protocol.
            await read(PreparedRow, db, 1, columns);

            return executesOf(async () => {
              for (let id = 1; id <= ROWS.length; ++id) {
                const text = await read(TextRow, db, id, columns);
                const prepared = await read(PreparedRow, db, id, columns);

                for (const column of new Set([...Object.keys(text), ...Object.keys(prepared)])) {
                  const isZeroDate =
                    column === 'date' && ROWS[id - 1].date === '0000-00-00' && isMySql2;

                  // mysql2 reads it as 1899-11-30 or as an invalid date.
                  if (!isZeroDate && show(prepared[column]) !== show(text[column])) {
                    differences.push(
                      `row ${id} ${column}: ${show(text[column])} became ${show(prepared[column])}`,
                    );
                  }
                }
              }
            });
          }

          try {
            const prepares = !('typeCast' in setting);
            expect(await compare(PREPARED_COLUMNS)).to.equal(prepares ? ROWS.length : 0);
            // The first `execute()` finds the column.
            expect(await compare(['float', 'last'])).to.equal(prepares ? 1 : 0);
            expect(await compare(['time3', 'last'])).to.equal(
              prepares ? (isMySql2 ? ROWS.length : 1) : 0,
            );
          } finally {
            await db.destroy();
          }

          expect(differences).to.eql([]);
        });
      }
    });

    describe('when the server has no room for another statement', () => {
      let db;
      let limit;

      // One connection, so that every query sees the statements of the others.
      before(async () => {
        const result = await knex.raw('select @@global.max_prepared_stmt_count as `limit`');
        limit = Number(result[0][0].limit);
        db = Knex({ ...session.opt.knexConfig, pool: { min: 0, max: 1 } });
      });

      afterEach(() => knex.raw(`set global max_prepared_stmt_count = ${limit}`));
      after(() => db.destroy());

      const noRoom = () => knex.raw('set global max_prepared_stmt_count = 0');

      it('should run a query with the text protocol', async () => {
        await noRoom();

        for (const id of [1, 2, 3]) {
          const item = await Item.query(db).findById(id).select('name');
          expect(item.name).to.equal('abc'[id - 1]);
        }

        for (const id of [1, 2, 3]) {
          expect(await Item.query(db).findById(id).patch({ num: id })).to.equal(1);
        }

        expect(await knex('prepared_items').orderBy('id').pluck('num')).to.eql([1, 2, 3]);
      });

      // The `execute()` of mariadb sends the prepare and the execute together,
      // and the execute asks for the last statement of the connection: here the
      // delete, which deleted the rows that the finds looked for.
      it('should not run the statement before it', async () => {
        for (const id of [97, 98, 99]) {
          expect(await Item.query(db).delete().where('id', id)).to.equal(0);
        }

        await noRoom();

        for (const id of [1, 2, 3]) {
          const item = await Item.query(db).findById(id).select('id', 'name');
          expect(item.name).to.equal('abc'[id - 1]);
        }

        expect(await knex('prepared_items').orderBy('id').pluck('id')).to.eql([1, 2, 3]);
      });

      it('should stay in the transaction', async () => {
        await noRoom();

        const error = await db
          .transaction(async (trx) => {
            for (const id of [1, 2, 3]) {
              await Item.query(trx).patch({ num: 0 }).where('id', id).where('num', '>', 0);
            }

            throw new Error('roll back');
          })
          .catch((err) => err);

        expect(error.message).to.equal('roll back');
        expect(await knex('prepared_items').orderBy('id').pluck('num')).to.eql([10, 20, 30]);
      });
    });

    it('should read the columns of a table that changed', async () => {
      const db = Knex({ ...session.opt.knexConfig, pool: { min: 0, max: 1 } });
      const alter = (sql) => knex.raw(`alter table prepared_items ${sql}`);

      const compare = async () => {
        for (const id of [1, 2, 3]) {
          const prepared = await Item.query(db).findById(id);
          const text = await TextItem.query(db).findById(id);
          expect(prepared.toJSON()).to.eql(text.toJSON());
        }
      };

      try {
        await compare();
        await alter("add column added varchar(20) default 'new' after id");
        await compare();
        await alter('modify column num varchar(20)');
        await compare();
        await alter('drop column added');
        await alter('modify column num int');
        await compare();
      } finally {
        await db.destroy();
      }
    });

    it('should run in a transaction, and roll back with it', async () => {
      // The same shape, for a row that doesn't exist.
      await Item.query(knex).patch({ num: 1 }).where('id', 99);

      const executes = await executesOf(async () => {
        await Item.transaction(knex, async (trx) => {
          await Item.query(trx).patch({ num: 21 }).where('id', 2);
          expect((await Item.query(trx).findById(2)).num).to.equal(21);
          await trx.rollback();
        }).catch(() => {});
      });

      expect(executes).to.be.greaterThan(0);
      expect((await TextItem.query(knex).findById(2)).num).to.equal(20);
    });

    it('should wrap the errors of the database like the text protocol', async () => {
      await Item.query(knex).patch({ name: 'x' }).where('id', 1);

      try {
        await Item.query(knex).patch({ name: 'b' }).where('id', 1);
        expect().fail('should have thrown');
      } catch (err) {
        expect(err).to.be.a(UniqueViolationError);
      }
    });

    it('should emit the query events with the SQL and the values', async () => {
      const events = [];
      const onQuery = (query) => events.push({ sql: query.sql, bindings: query.bindings });

      await Item.query(knex).findById(1);
      knex.on('query', onQuery);

      try {
        await Item.query(knex).findById(2);
      } finally {
        knex.off('query', onQuery);
      }

      expect(events).to.have.length(1);
      expect(events[0].bindings).to.eql([2]);
      expect(events[0].sql).to.contain('prepared_items');
    });
  });
};
