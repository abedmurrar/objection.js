const expect = require('expect.js');
const { Model } = require('../../../');
const { createDateTextsKnex } = require('../../../testUtils/dateTextsKnex');

// Relations by keys with a date. The drivers return the dates of the related rows
// as `Date`s, and the owners can have them as texts, like a model that was just
// inserted with `day: '2026-01-02'`. They got no related models then. And when the
// driver returns dates as texts, owners with a `Date` got none.
module.exports = (session) => {
  let { knex } = session;

  class Entry extends Model {
    static tableName = 'dateKeyEntries';

    static relationMappings = () => ({
      ofDay: {
        relation: Model.BelongsToOneRelation,
        modelClass: Day,
        join: {
          from: ['dateKeyEntries.userId', 'dateKeyEntries.day'],
          to: ['dateKeyDays.userId', 'dateKeyDays.day'],
        },
      },
    });
  }

  class Tag extends Model {
    static tableName = 'dateKeyTags';
  }

  class Day extends Model {
    static tableName = 'dateKeyDays';
    static idColumn = ['userId', 'day'];

    static relationMappings = () => ({
      entries: {
        relation: Model.HasManyRelation,
        modelClass: Entry,
        join: {
          from: ['dateKeyDays.userId', 'dateKeyDays.day'],
          to: ['dateKeyEntries.userId', 'dateKeyEntries.day'],
        },
      },
      firstEntry: {
        relation: Model.HasOneRelation,
        modelClass: Entry,
        join: {
          from: ['dateKeyDays.userId', 'dateKeyDays.day'],
          to: ['dateKeyEntries.userId', 'dateKeyEntries.day'],
        },
      },
      // By the date alone.
      entriesOfAll: {
        relation: Model.HasManyRelation,
        modelClass: Entry,
        join: { from: 'dateKeyDays.day', to: 'dateKeyEntries.day' },
      },
      tags: {
        relation: Model.ManyToManyRelation,
        modelClass: Tag,
        join: {
          from: ['dateKeyDays.userId', 'dateKeyDays.day'],
          through: {
            from: ['dateKeyJoins.userId', 'dateKeyJoins.day'],
            to: 'dateKeyJoins.tagId',
          },
          to: 'dateKeyTags.id',
        },
      },
    });
  }

  const dates = {
    date: ['2026-01-02', '2026-01-03', '2026-03-29'],
    datetime: ['2026-01-02 03:04:05', '2026-01-02 04:04:05', '2026-03-29 00:00:00'],
  };
  const tables = ['dateKeyJoins', 'dateKeyTags', 'dateKeyEntries', 'dateKeyDays'];

  async function dropTables() {
    for (const table of tables) {
      await knex.schema.dropTableIfExists(table);
    }
  }

  // SQLite has no dates: its driver writes a `Date` as a number.
  const forms = session.isSqlite() ? ['the settings'] : ['the settings', 'dates as texts'];
  const cases = ['date', 'datetime'].flatMap((type) => forms.map((form) => [type, form]));

  for (const [type, form] of cases) {
    describe(`relations by keys with a ${type}, ${form}`, () => {
      const [first, second, third] = dates[type];

      before(async () => {
        if (form === 'dates as texts') {
          knex = createDateTextsKnex(session);
        }

        await dropTables();
        await knex.schema
          .createTable('dateKeyDays', (table) => {
            table.integer('userId');
            table[type]('day');
            table.primary(['userId', 'day']);
          })
          .createTable('dateKeyEntries', (table) => {
            table.integer('id').primary();
            table.integer('userId');
            table[type]('day');
          })
          .createTable('dateKeyTags', (table) => table.integer('id').primary())
          .createTable('dateKeyJoins', (table) => {
            table.integer('userId');
            table[type]('day');
            table.integer('tagId');
          });

        await knex('dateKeyDays').insert([
          { userId: 1, day: first },
          { userId: 1, day: second },
          { userId: 1, day: third },
          { userId: 2, day: first },
        ]);
        // The second day of the user 1 has nothing.
        await knex('dateKeyEntries').insert([
          { id: 1, userId: 1, day: first },
          { id: 2, userId: 1, day: first },
          { id: 3, userId: 2, day: first },
          { id: 4, userId: 1, day: third },
        ]);
        await knex('dateKeyTags').insert([{ id: 1 }, { id: 2 }]);
        await knex('dateKeyJoins').insert([
          { userId: 1, day: first, tagId: 1 },
          { userId: 1, day: first, tagId: 2 },
          { userId: 2, day: first, tagId: 2 },
          { userId: 1, day: third, tagId: 1 },
        ]);
      });

      after(async () => {
        await dropTables();

        if (knex !== session.knex) {
          await knex.destroy();
          knex = session.knex;
        }
      });

      const relations = '[entries(byId), firstEntry(byId), entriesOfAll(byId), tags(byId)]';
      const modifiers = { byId: (query) => query.orderBy('id') };
      const idsOf = (models) => models.map(({ id }) => id);

      async function fetchRelations(days) {
        const fetched = await Day.fetchGraph(days, relations, { transaction: knex }).modifiers(
          modifiers,
        );

        return fetched.map(({ entries, firstEntry, entriesOfAll, tags }) => [
          idsOf(entries),
          firstEntry?.id,
          idsOf(entriesOfAll),
          idsOf(tags),
        ]);
      }

      const expected = [
        [[1, 2], 1, [1, 2, 3], [1, 2]],
        [[], undefined, [], []],
        [[4], 4, [4], [1]],
        [[3], 3, [1, 2, 3], [2]],
      ];

      it('should give the related models to owners with the date as a text', async () => {
        const days = [
          { userId: 1, day: first },
          { userId: 1, day: second },
          { userId: 1, day: third },
          { userId: 2, day: first },
        ];

        expect(await fetchRelations(days)).to.eql(expected);
      });

      it('should give them to a mix of texts and dates', async () => {
        const [stored] = await Day.query(knex).where({ userId: 1 }).orderBy('day');

        expect(
          await fetchRelations([
            { userId: 1, day: stored.day },
            { userId: 2, day: first },
            { userId: 1, day: first },
          ]),
        ).to.eql([expected[0], expected[3], expected[0]]);
      });

      if (!session.isSqlite()) {
        // The days at the end of March have no midnight in some time zones, and the
        // drivers of MySQL and MariaDB write the `Date` that they read as 01:00.
        it('should give them to owners with a Date', async () => {
          const [day, emptyDay] = await Day.query(session.knex)
            .where({ userId: 1 })
            .whereNot('day', third)
            .orderBy('day');

          expect(day.day).to.be.a(Date);
          expect(
            await fetchRelations([
              { userId: 1, day: day.day },
              { userId: 1, day: emptyDay.day },
              { userId: 2, day: first },
              { userId: 2, day: day.day },
            ]),
          ).to.eql([expected[0], expected[1], expected[3], expected[3]]);

          const entry = Entry.fromJson({ id: 9, userId: 1 }).$set({ day: day.day });
          await entry.$fetchGraph('ofDay', { transaction: knex });
          expect(entry.ofDay.userId).to.equal(1);
        });
      }

      it('should give an owner to a model with the date as a text', async () => {
        const entry = await Entry.fromJson({ id: 9, userId: 1, day: first }).$fetchGraph('ofDay', {
          transaction: knex,
        });

        expect(entry.ofDay.userId).to.equal(1);
      });

      it('should give them to a model that was just inserted', async () => {
        const day = await Day.query(knex).insert({ userId: 3, day: first });
        await knex('dateKeyEntries').insert({ id: 10, userId: 3, day: first });

        try {
          await day.$fetchGraph('entries', { transaction: knex });
          expect(idsOf(day.entries)).to.eql([10]);
        } finally {
          await knex('dateKeyEntries').where('id', 10).delete();
          await knex('dateKeyDays').where('userId', 3).delete();
        }
      });

      // MySQL and MariaDB reject the JSON of a `Date` in the query of the rows, and
      // PostgreSQL ignores its time zone for a `date` column.
      if (session.isPostgres() && type === 'datetime') {
        it('should take the JSON of a date as the same date', async () => {
          const stored = await Day.query(knex).orderBy('userId').orderBy('day');

          expect(await fetchRelations(JSON.parse(JSON.stringify(stored)))).to.eql(expected);
        });
      }

      it('should run no other query for the dates of fetched rows', async () => {
        const queries = [];
        const onQuery = (query) => queries.push(query.sql);
        knex.on('query', onQuery);

        try {
          await Day.query(knex).withGraphFetched('entries');
          expect(queries).to.have.length(2);
        } finally {
          knex.removeListener('query', onQuery);
        }
      });
    });
  }
};
