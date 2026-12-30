const fc = require('fast-check');
const expect = require('expect.js');
const { Model } = require('../../../');

// `upsertGraph()` with a date in the ids. The drivers return dates as `Date`s, and
// a graph often has them as texts: `2026-01-02`, or `2026-01-02T00:00:00.000Z`
// from the JSON of a fetched row. The rows must be the same ones.
//
// DATE_IDS_FUZZ_RUNS sets the number of runs of the random test (60 by default),
// and DATE_IDS_FUZZ_SEED the seed.
const RUNS = Number(process.env.DATE_IDS_FUZZ_RUNS || 60);
const SEED = Number(process.env.DATE_IDS_FUZZ_SEED || 9191);

// The day 4 has no row.
const DATES = {
  date: ['2026-01-02', '2026-01-03', '2026-07-01', '2026-07-02'],
  datetime: [
    '2026-01-02 03:04:05',
    '2026-01-02 04:04:05',
    '2026-07-01 23:59:59',
    '2026-07-02 00:00:00',
  ],
};
const NEW_DAY = 3;

const dayArb = fc.integer({ min: 0, max: NEW_DAY });
const storedDayArb = fc.integer({ min: 0, max: NEW_DAY - 1 });
const entriesArb = fc.uniqueArray(
  fc.record({ no: fc.integer({ min: 1, max: 2 }), hours: fc.constantFrom(5, 6) }),
  { maxLength: 2, selector: (entry) => entry.no },
);
const markerArb = fc.option(fc.constant('#delete'), { nil: null, freq: 5 });
const graphDayArb = fc
  .record(
    { day: dayArb, hours: fc.constantFrom(5, 6), entries: entriesArb, marker: markerArb },
    { requiredKeys: ['day', 'marker'] },
  )
  .map(({ marker, day, ...rest }) =>
    marker === null ? { day, ...rest } : { day, [marker]: true },
  );
const graphArb = fc.record(
  {
    days: fc.uniqueArray(graphDayArb, { maxLength: 4, selector: ({ day }) => day }),
    bestDay: fc.option(fc.record({ day: storedDayArb, hours: fc.constantFrom(5, 6) }), {
      nil: null,
    }),
  },
  { requiredKeys: [] },
);
const stateArb = fc.record({
  days: fc.subarray([0, 1, 2]),
  bestDay: fc.option(storedDayArb, { nil: null }),
  entries: fc.boolean(),
});
const optionsArb = fc.record(
  {
    relate: fc.boolean(),
    unrelate: fc.boolean(),
    insertMissing: fc.boolean(),
    noDelete: fc.boolean(),
  },
  { requiredKeys: [] },
);
// The forms of the dates of a graph, one after another.
const formsArb = fc.array(fc.constantFrom('Date', 'text', 'json'), { minLength: 1, maxLength: 8 });

module.exports = (session) => {
  const { knex } = session;

  // SQLite has no dates: a text is another id than a text with a `T`.
  if (session.isSqlite()) {
    return;
  }

  class Entry extends Model {
    static tableName = 'dateIdEntries';
    static idColumn = ['userId', 'day', 'no'];
  }

  class Day extends Model {
    static tableName = 'dateIdDays';
    static idColumn = ['userId', 'day'];

    static relationMappings = () => ({
      entries: {
        relation: Model.HasManyRelation,
        modelClass: Entry,
        join: {
          from: ['dateIdDays.userId', 'dateIdDays.day'],
          to: ['dateIdEntries.userId', 'dateIdEntries.day'],
        },
      },
    });
  }

  class User extends Model {
    static tableName = 'dateIdUsers';

    static relationMappings = () => ({
      days: {
        relation: Model.HasManyRelation,
        modelClass: Day,
        join: { from: 'dateIdUsers.id', to: 'dateIdDays.userId' },
      },
      bestDay: {
        relation: Model.BelongsToOneRelation,
        modelClass: Day,
        join: {
          from: ['dateIdUsers.id', 'dateIdUsers.bestDate'],
          to: ['dateIdDays.userId', 'dateIdDays.day'],
        },
      },
    });
  }

  const tables = [Entry.tableName, Day.tableName, User.tableName];

  async function dropTables() {
    for (const table of tables) {
      await knex.schema.dropTableIfExists(table);
    }
  }

  for (const type of ['date', 'datetime']) {
    describe(`upsertGraph() with ids with a ${type}`, function () {
      this.timeout(120000);

      const dates = DATES[type];

      before(async () => {
        await dropTables();
        await knex.schema
          .createTable(User.tableName, (table) => {
            table.integer('id').primary();
            table[type]('bestDate');
          })
          .createTable(Day.tableName, (table) => {
            table.integer('userId');
            table[type]('day');
            table.integer('hours');
            table.string('note');
            table.primary(['userId', 'day']);
          })
          .createTable(Entry.tableName, (table) => {
            table.integer('userId');
            table[type]('day');
            table.integer('no');
            table.integer('hours');
            table.string('note');
            table.primary(['userId', 'day', 'no']);
          });
      });

      after(dropTables);

      async function writeState({ days, bestDay, entries }) {
        for (const table of tables) {
          await knex(table).delete();
        }

        await knex(User.tableName).insert({ id: 1, bestDate: dates[bestDay] ?? null });

        for (const day of days) {
          const row = { userId: 1, day: dates[day], hours: 1, note: 'kept' };
          await knex(Day.tableName).insert(row);

          if (entries) {
            await knex(Entry.tableName).insert({ ...row, no: 1 });
          }
        }
      }

      // The rows, with the numbers of their days.
      async function readRows() {
        const dayOf = new Map();

        for (const [i, date] of dates.entries()) {
          dayOf.set((await asDate(date))?.getTime(), i);
        }

        const rows = [];

        for (const table of tables) {
          for (const { day, bestDate, ...row } of await knex(table)) {
            const date = day ?? bestDate;
            rows.push(JSON.stringify([table, date && dayOf.get(date.getTime()), row]));
          }
        }

        return rows.sort();
      }

      // The `Date` that the driver returns for a stored date.
      async function asDate(text) {
        const cast = knex.raw(
          `cast(? as ${type === 'date' || !session.isPostgres() ? type : 'timestamptz'}) as ??`,
          [text, 'value'],
        );

        return (await knex.queryBuilder().select(cast))[0].value;
      }

      async function withForms(state, graph, forms) {
        const allDates = await Promise.all(dates.map(asDate));
        let place = 0;

        const formOf = (day, { isStored, isInPlace }) => {
          const form = forms[place++ % forms.length];

          // A new row has one form: the database rejects a graph that inserts it
          // in two, with a unique violation. MySQL and MariaDB reject the JSON of
          // a `Date` in a query, so it can only find a row at its place.
          if (form === 'text' || !isStored || (form === 'json' && !isInPlace)) {
            return dates[day];
          }

          return form === 'Date' ? allDates[day] : allDates[day].toJSON();
        };

        const dayWithForms = ({ day, entries, ...rest }, isInPlace) => {
          const isStored = state.days.includes(day);

          return {
            ...rest,
            userId: 1,
            day: formOf(day, { isStored, isInPlace }),
            ...(entries && {
              entries: entries.map((entry) => {
                const isEntryStored = isStored && state.entries && entry.no === 1;

                return {
                  ...entry,
                  userId: 1,
                  day: formOf(day, {
                    isStored: isEntryStored,
                    isInPlace: isInPlace && isEntryStored,
                  }),
                };
              }),
            }),
          };
        };

        return {
          id: 1,
          ...(graph.days && {
            days: graph.days.map((day) => dayWithForms(day, state.days.includes(day.day))),
          }),
          ...('bestDay' in graph && {
            bestDay:
              graph.bestDay &&
              dayWithForms(
                graph.bestDay,
                state.bestDay === graph.bestDay.day && state.days.includes(state.bestDay),
              ),
          }),
        };
      }

      async function upsert(state, graph, options) {
        await writeState(state);

        try {
          await User.transaction(knex, (trx) => User.query(trx).upsertGraph(graph, options));
        } catch (err) {
          return err.constructor.name;
        }

        return readRows();
      }

      for (const form of ['Date', 'text', 'json']) {
        for (const options of [
          {},
          { relate: true },
          { insertMissing: true },
          { relate: true, insertMissing: true },
        ]) {
          it(`should update the rows with ${JSON.stringify(options)}, by a ${form}`, async () => {
            const state = { days: [0, 1], bestDay: 0, entries: true };
            const graph = await withForms(
              state,
              { days: [{ day: 0, hours: 5, entries: [{ no: 1, hours: 6 }] }] },
              [form],
            );

            expect(await upsert(state, graph, options)).to.eql([
              `["dateIdDays",0,{"userId":1,"hours":5,"note":"kept"}]`,
              `["dateIdEntries",0,{"userId":1,"no":1,"hours":6,"note":"kept"}]`,
              `["dateIdEntries",1,{"userId":1,"no":1,"hours":1,"note":"kept"}]`,
              `["dateIdUsers",0,{"id":1}]`,
            ]);
          });
        }
      }

      it('should find a day whose midnight some time zones skip', async () => {
        const day = type === 'date' ? '2026-03-29' : '2026-03-29 00:00:00';
        await writeState({ days: [], bestDay: null });
        await knex(Day.tableName).insert({ userId: 1, day, hours: 1, note: 'kept' });

        const user = await User.query(knex).upsertGraph({
          id: 1,
          days: [{ userId: 1, day, hours: 5 }],
        });

        expect(user.days[0].day).to.equal(day);
        expect(await knex(Day.tableName).select('hours', 'note')).to.eql([
          { hours: 5, note: 'kept' },
        ]);
      });

      it('does the same with random graphs whose dates are written in different ways', async () => {
        await fc.assert(
          fc.asyncProperty(
            stateArb,
            graphArb,
            optionsArb,
            formsArb,
            async (state, graph, options, forms) => {
              const expected = await upsert(
                state,
                await withForms(state, graph, ['Date']),
                options,
              );

              expect(await upsert(state, await withForms(state, graph, forms), options)).to.eql(
                expected,
              );
            },
          ),
          { numRuns: RUNS, seed: SEED },
        );
      });
    });
  }
};
