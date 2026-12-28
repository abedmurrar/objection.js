const expect = require('expect.js');
const { Model } = require('../../../');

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

    it('a composite key, in more than one query', async () => {
      const { tableName } = Item;
      await knex.schema.dropTableIfExists(tableName);
      await knex.schema.createTable(tableName, (table) => {
        table.increments('id');
        table.integer('user_id').notNullable();
        table.date('day').notNullable();
        table.string('name', 40);
        table.unique(['user_id', 'day']);
      });
      const rows = Array.from({ length: 1200 }, (_, i) => ({
        user_id: Math.floor(i / 4),
        day: DATES[i % 4],
        name: `new ${i}`,
      }));
      await knex(tableName).insert({ ...rows[700], name: 'old' });

      const items = await Item.query().insert(rows).onConflict(['user_id', 'day']).ignore();
      const ids = new Map(
        (await knex(tableName).select('id', 'name')).map((row) => [row.name, row.id]),
      );

      for (const [i, item] of items.entries()) {
        expect(item.name).to.equal(`new ${i}`);

        if (!session.isMySql() || item.id !== undefined) {
          expect(item.id).to.equal(ids.get(item.name));
        }
      }

      expect(ids.has('new 700')).to.equal(false);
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

        // Postgres and SQLite return the rows. MySQL has no ids for some of
        // these inserts, but never gives a model the id of another row.
        const check = async (items) => {
          const ids = new Map(
            (await knex('ckt_items').select('id', 'name')).map((row) => [row.name, row.id]),
          );

          for (const item of items) {
            if (!session.isMySql() || item.id !== undefined) {
              expect([item.name, item.id]).to.eql([item.name, ids.get(item.name)]);
            }
          }
        };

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
