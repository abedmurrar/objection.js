const expect = require('expect.js');
const { Model, ValidationError } = require('../../../');
const { createDateTextsKnex } = require('../../../testUtils/dateTextsKnex');

// `patchMany()` with one id in two spellings, like `us` and `US` on MySQL: the
// `case` of the statement took the values of the first row for both, and dropped
// those of the second, without a word. A date and its text are such ids too.
module.exports = (session) => {
  const { knex } = session;

  const lower = '0000000a-abcd-4abc-8abc-abcdefabcdef';
  const upper = lower.toUpperCase();
  const other = '0000000b-abcd-4abc-8abc-abcdefabcdef';

  class Code extends Model {
    static tableName = 'updateManyCodes';

    $beforeUpdate() {
      hookCalls += 1;
    }
  }

  // Its id ignores the case on no database.
  class ExactCode extends Model {
    static tableName = 'updateManyExactCodes';
    static idColumn = ['groupId', 'id'];
  }

  class Day extends Model {
    static tableName = 'updateManyDays';
    static idColumn = ['userId', 'day'];
  }

  let hookCalls = 0;
  // Whether the id has the type `uuid`, which takes a UUID without its dashes.
  let hasUuidType = false;

  async function dropTables() {
    await knex.schema.dropTableIfExists(Code.tableName);
    await knex.schema.dropTableIfExists(ExactCode.tableName);
    await knex.schema.dropTableIfExists(Day.tableName);
  }

  function addExactText(table, name) {
    if (session.isMySql()) {
      return table.specificType(name, 'varchar(36) character set utf8mb4 collate utf8mb4_bin');
    }

    return table.string(name, 36);
  }

  describe('patchMany() and updateMany() with one id in two spellings', () => {
    before(async () => {
      if (session.isMySql()) {
        const { version } = await knex.first(knex.raw('version() as version'));
        const [major, minor] = version.split('.').map(Number);
        // MariaDB has it since 10.7.
        hasUuidType = /mariadb/i.test(version) && (major > 10 || (major === 10 && minor >= 7));
      } else {
        hasUuidType = session.isPostgres();
      }

      await dropTables();
      await knex.schema
        .createTable(Code.tableName, (table) => {
          if (hasUuidType) {
            table.specificType('id', 'uuid').primary();
          } else if (session.isSqlite()) {
            table.specificType('id', 'varchar(36) collate nocase').primary();
          } else {
            table.string('id', 36).primary();
          }

          table.string('name');
          table.integer('score');
        })
        .createTable(ExactCode.tableName, (table) => {
          table.integer('groupId').notNullable();
          addExactText(table, 'id').notNullable();
          table.string('name');
          table.primary(['groupId', 'id']);
        })
        .createTable(Day.tableName, (table) => {
          table.integer('userId');
          table.date('day');
          table.string('name');
          table.primary(['userId', 'day']);
        });
    });

    after(dropTables);

    beforeEach(async () => {
      hookCalls = 0;
      await knex(Code.tableName).delete();
      await knex(Code.tableName).insert([
        { id: lower, name: 'old', score: 0 },
        { id: other, name: 'old', score: 0 },
      ]);
      await knex(ExactCode.tableName).delete();
      await knex(ExactCode.tableName).insert([
        { groupId: 1, id: 'us', name: 'old' },
        { groupId: 1, id: 'US', name: 'old' },
      ]);
    });

    async function countQueries(callback) {
      let count = 0;
      const onQuery = () => {
        count += 1;
      };
      knex.on('query', onQuery);

      try {
        await callback();
      } finally {
        knex.removeListener('query', onQuery);
      }

      return count;
    }

    for (const method of ['patchMany', 'updateMany']) {
      it(`${method}() should reject before it runs a hook or writes a row`, async () => {
        let error;

        try {
          await Code.query(knex)[method]([
            { id: other, name: 'new' },
            { id: lower, name: 'first' },
            { id: upper, score: 5 },
          ]);
        } catch (err) {
          error = err;
        }

        expect(error).to.be.a(ValidationError);
        expect(error.message).to.contain('the rows at index 1 and 2 have the same id');
        expect(hookCalls).to.equal(0);

        for (const row of await knex(Code.tableName)) {
          expect(row.name).to.equal('old');
          expect(row.score).to.equal(0);
        }
      });
    }

    it('should reject a UUID with and without its dashes, and take different ones', async function () {
      if (!hasUuidType) {
        this.skip();
      }

      const plain = (id) => id.replaceAll('-', '');
      const rows = [
        { id: lower, name: 'first' },
        { id: plain(lower), score: 5 },
      ];
      let error;

      try {
        await Code.query(knex).patchMany(rows);
      } catch (err) {
        error = err;
      }

      expect(error).to.be.a(ValidationError);
      expect(error.message).to.contain('the rows at index 0 and 1 have the same id');

      const patched = [
        { id: lower, name: 'new' },
        { id: plain(other), name: 'new' },
      ];
      expect(await Code.query(knex).patchMany(patched)).to.equal(2);
      expect(await knex(Code.tableName).pluck('name')).to.eql(['new', 'new']);
    });

    // SQLite has no dates: its driver writes a `Date` as a number, which is another id.
    if (!session.isSqlite()) {
      it('should reject a date and its text, and take different ones', async () => {
        await knex(Day.tableName).delete();
        await knex(Day.tableName).insert([
          { userId: 1, day: '2026-01-02', name: 'old' },
          { userId: 1, day: '2026-01-03', name: 'old' },
        ]);

        const second = { userId: 1, day: new Date(2026, 0, 3), name: 'second' };
        let error;

        try {
          await Day.query(knex).patchMany([
            second,
            { userId: 1, day: '2026-01-02', name: 'first' },
            { userId: 1, day: '2026-01-03', name: 'third' },
          ]);
        } catch (err) {
          error = err;
        }

        expect(error).to.be.a(ValidationError);
        expect(error.message).to.contain('the rows at index 0 and 2 have the same id');

        const updated = await Day.query(knex).patchMany([
          second,
          { userId: 1, day: '2026-01-02', name: 'first' },
        ]);

        expect(updated).to.equal(2);
        expect(await knex(Day.tableName).orderBy('day').pluck('name')).to.eql(['first', 'second']);
      });

      it('should reject them when the driver returns dates as texts', async () => {
        const textsKnex = createDateTextsKnex(session);

        try {
          await knex(Day.tableName).delete();
          await knex(Day.tableName).insert({ userId: 1, day: '2026-01-03', name: 'old' });

          for (const [first, second] of [
            [new Date(2026, 0, 3), '2026-01-03'],
            ['2026-01-03', new Date(2026, 0, 3)],
            ['2026-1-3', '2026-01-03'],
            ['2026-1-3', new Date(2026, 0, 3)],
          ]) {
            for (const db of [knex, textsKnex]) {
              let error;

              try {
                await Day.query(db).patchMany([
                  { userId: 1, day: first, name: 'first' },
                  { userId: 1, day: second, name: 'second' },
                ]);
              } catch (err) {
                error = err;
              }

              expect(error).to.be.a(ValidationError);
              expect(error.message).to.contain('the rows at index 0 and 1 have the same id');
            }
          }

          expect(await knex(Day.tableName).pluck('name')).to.eql(['old']);
        } finally {
          await textsKnex.destroy();
        }
      });
    }

    it('should update a row by an id in another spelling', async () => {
      const count = await countQueries(async () => {
        expect(await Code.query(knex).patchMany([{ id: upper, name: 'new' }])).to.equal(1);
      });

      expect(count).to.equal(1);
      expect((await knex(Code.tableName).where('id', lower))[0].name).to.equal('new');
    });

    it('should update two rows whose ids differ to the database', async () => {
      const updated = await ExactCode.query(knex).patchMany([
        { groupId: 1, id: 'us', name: 'lower' },
        { groupId: 1, id: 'US', name: 'upper' },
      ]);

      expect(updated).to.equal(2);

      const rows = await knex(ExactCode.tableName);
      const names = Object.fromEntries(rows.map(({ id, name }) => [id, name]));
      expect(names).to.eql({ us: 'lower', US: 'upper' });
    });

    it('should not ask the database about other ids', async () => {
      const count = await countQueries(() =>
        Code.query(knex).patchMany([
          { id: upper, name: 'new' },
          { id: other, name: 'new' },
        ]),
      );

      expect(count).to.equal(1);
    });
  });
};
