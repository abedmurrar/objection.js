const expect = require('expect.js');
const { Model } = require('../../../');

// `insertAndFetch()` with an id that the row has in another way: it returned the
// model without the values that the database gave the row, without a word.
module.exports = (session) => {
  const { knex } = session;

  class Day extends Model {
    static tableName = 'insertAndFetchDays';
    static idColumn = ['userId', 'day'];
  }

  class Key extends Model {
    static tableName = 'insertAndFetchKeys';
  }

  async function dropTables() {
    await knex.schema.dropTableIfExists(Day.tableName);
    await knex.schema.dropTableIfExists(Key.tableName);
  }

  describe('insertAndFetch() with an id written in another way', () => {
    before(async () => {
      await dropTables();
      await knex.schema
        .createTable(Day.tableName, (table) => {
          table.integer('userId');
          table.date('day');
          table.string('note').defaultTo('default');
          table.primary(['userId', 'day']);
        })
        .createTable(Key.tableName, (table) => {
          if (session.isSqlite()) {
            table.specificType('id', 'varchar(36) collate nocase').primary();
          } else {
            table.string('id', 36).primary();
          }

          table.string('note').defaultTo('default');
        });
    });

    after(dropTables);

    it('should fetch the rows with a date in the id', async () => {
      const day = await Day.query(knex).insertAndFetch({ userId: 1, day: '2026-01-02' });
      expect(day.note).to.equal('default');
    });

    // Text ids of PostgreSQL are equal only when they are the same.
    if (!session.isPostgres()) {
      it('should fetch the row that has the id in another case', async () => {
        await knex(Key.tableName).insert({ id: 'us', note: 'stored' });

        const key = await Key.query(knex)
          .insertAndFetch({ id: 'US', note: 'new' })
          .onConflict('id')
          .ignore();

        expect(key.id).to.equal('us');
        expect(key.note).to.equal('stored');
      });
    }

    it('should fetch the row as a model with another id column', async () => {
      class Note extends Model {
        static tableName = Day.tableName;
        static idColumn = 'note';
      }

      const day = await Day.query(knex)
        .insertAndFetch({ userId: 3, day: '2026-01-02' })
        .castTo(Note);

      expect(day.note).to.equal('default');
    });

    it('should fetch several rows', async () => {
      const days = await Day.query(knex).insertAndFetch([
        { userId: 2, day: '2026-02-01' },
        { userId: 2, day: '2026-02-02' },
      ]);

      expect(days.map(({ note }) => note)).to.eql(['default', 'default']);
    });
  });
};
