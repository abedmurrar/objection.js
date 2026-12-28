const expect = require('expect.js');
const { Model, raw } = require('../../../');
const { mariaDbReturnsInsertedRows } = require('../../../lib/utils/knexUtils');

// An insert with `onConflict()` returns only the rows it wrote, which are
// matched to the models by the values of the conflict columns. The database
// can return a value of another type or form than the model has, like `'1.50'`
// for `1.5`: the model of each row must be found all the same.
const buffer = (...bytes) => Buffer.from(bytes);
const DATES = [1, 2, 3, 4].map((day) => `2026-01-0${day}`);
const TIMES = [1, 2, 3, 4].map((ms) => new Date(1767261600000 + ms));

const KEYS = {
  all: {
    integer: [1, 2, 3, 4],
    'integer, as strings': ['1', '2', '3', '4'],
    'varchar(20)': ['a', 'b', '1', '01'],
  },
  mysql: {
    'bigint, as strings': ['9007199254740993', '9007199254740994', '9007199254740995', '1'],
    'decimal(10, 2)': [0.1, 1.5, '2', '3.250'],
    date: DATES,
    'datetime(3)': TIMES,
    'datetime(3), as strings': DATES.map((date) => `${date} 10:00:00`),
    'binary(2)': [buffer(255, 1), buffer(254, 1), buffer(1, 255), buffer(1, 254)],
    boolean: [true, false],
    double: [0.1, 1.5, '2', 1e21],
  },
  postgres: {
    'bigint, as strings': ['9007199254740993', '9007199254740994', '9007199254740995', '1'],
    bigint: [1, 2, 3, 4],
    'numeric(10, 2)': [0.1, 1.5, '2', '3.250'],
    date: DATES,
    timestamptz: TIMES,
    'timestamptz, as strings': DATES.map((date) => `${date}T10:00:00Z`),
    bytea: [buffer(255, 1), buffer(254, 1), buffer(1, 255), buffer(1, 254)],
    boolean: [true, false],
    'double precision': [0.1, 1.5, '2', 1e21],
    uuid: [1, 2, 3, 4].map((digit) => `A0000000-0000-4000-8000-00000000000${digit}`),
    'char(4)': ['a', 'b', 'c', 'd'],
  },
  sqlite: {
    'decimal(10, 2)': [0.1, 1.5, '2', '3.250'],
    datetime: TIMES,
    blob: [buffer(255, 1), buffer(254, 1), buffer(1, 255), buffer(1, 254)],
    boolean: [true, false],
  },
};

module.exports = (session) => {
  describe('insert().onConflict() with keys of every type', () => {
    const { knex } = session;
    const dialect = session.isMySql() ? 'mysql' : session.isPostgres() ? 'postgres' : 'sqlite';

    const Item = Object.assign(class Item extends Model {}, { tableName: 'ckt_items' }).bindKnex(
      knex,
    );

    after(() => knex.schema.dropTableIfExists('ckt_items'));

    // Each model has the id of its own row, and none if its row was ignored.
    // MySQL, and MariaDB with a MySQL driver, don't return the rows: no model
    // has an id then.
    const check = async (items) => {
      const rows = await knex('ckt_items').select('id', 'name');
      const ids = new Map(rows.map((row) => [row.name, row.id]));
      const returnsRows = !session.isMySql() || mariaDbReturnsInsertedRows(knex);

      expect(items.map(({ name, id }) => [name, id])).to.eql(
        items.map(({ name }) => [name, returnsRows ? ids.get(name) : undefined]),
      );
    };

    it('a composite key of many rows', async () => {
      const { tableName } = Item;
      await knex.schema.dropTableIfExists(tableName);
      await knex.schema.createTable(tableName, (table) => {
        table.increments('id');
        table.integer('user_id').notNullable();
        table.date('day').notNullable();
        table.string('name', 40);
        table.unique(['user_id', 'day']);
      });
      // SQLite takes at most 500 rows in an insert of knex.
      const length = dialect === 'sqlite' ? 400 : 1200;
      const rows = Array.from({ length }, (_, i) => ({
        user_id: Math.floor(i / 4),
        day: DATES[i % 4],
        name: `new ${i}`,
      }));
      await knex(tableName).insert({ ...rows[300], name: 'old' });

      const items = await Item.query().insert(rows).onConflict(['user_id', 'day']).ignore();
      await check(items);
      expect(items.map((item) => item.name)).to.eql(rows.map((row) => row.name));
      expect(await knex(tableName).where('name', 'new 300')).to.eql([]);
    });

    it('keys that are SQL values', async () => {
      const { tableName } = Item;
      await knex.schema.dropTableIfExists(tableName);
      await knex.schema.createTable(tableName, (table) => {
        table.increments('id');
        table.integer('user_id').notNullable();
        table.integer('day').notNullable();
        table.string('name', 40);
        table.unique(['user_id', 'day']);
      });
      await knex(tableName).insert({ user_id: 7, day: 1, name: 'old' });

      const old = () => Item.query().where('name', 'old');
      const rows = [
        { user_id: raw('3 + 4'), day: 1, name: 'ignored' },
        { user_id: raw('3 + 5'), day: 1, name: 'raw' },
        { user_id: 7, day: 2, name: 'plain' },
        // MySQL can't read the table of an insert in its values.
        { user_id: session.isMySql() ? 7 : old().select('user_id'), day: 3, name: 'subquery' },
      ];
      const items = await Item.query().insert(rows).onConflict(['user_id', 'day']).ignore();

      await check(items);
      expect(await knex(tableName).orderBy(['user_id', 'day']).pluck('name')).to.eql([
        'old',
        'plain',
        'subquery',
        'raw',
      ]);
    });

    for (const [type, keys] of Object.entries({ ...KEYS.all, ...KEYS[dialect] })) {
      describe(type, () => {
        beforeEach(async () => {
          await knex.schema.dropTableIfExists('ckt_items');
          await knex.schema.createTable('ckt_items', (table) => {
            table.increments('id');
            table
              .specificType('item_key', type.replace(/, as .*/, ''))
              .notNullable()
              .unique();
            table.string('name', 40);
          });
          // The second key is taken.
          await knex('ckt_items').insert({ item_key: keys[1], name: 'old' });
        });

        const rows = () => keys.map((item_key, i) => ({ item_key, name: `new ${i}` }));

        it('ignore()', async () => {
          await check(await Item.query().insert(rows()).onConflict('item_key').ignore());
        });

        it('merge() with a where clause', async () => {
          if (session.isMySql()) {
            // MySQL and MariaDB have no where clause for it.
            return;
          }

          await check(
            await Item.query()
              .insert(rows())
              .onConflict('item_key')
              .merge()
              .where('ckt_items.name', 'other'),
          );
        });
      });
    }
  });
};
