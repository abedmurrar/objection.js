const expect = require('expect.js');
const { Model, raw } = require('../../../');

// An invalid `Date`, like `new Date('oops')`, is a value that no column has.
// What a query did with it depended on the driver: mariadb sent it as
// 'NaN-NaN-NaN NaN:NaN:NaN.NaN', and in a condition every date was later, so
// `delete().where('createdAt', '>=', date)` deleted every row.
module.exports = (session) => {
  describe('an invalid Date as a value', () => {
    const { driverName } = session.knex.client;
    const valid = new Date('2024-01-02T03:04:05.000Z');
    const invalid = new Date('oops');
    const queries = [];
    let Row;

    const onQuery = (query) => queries.push(query.sql);

    // Every condition and write that can take a date.
    const finds = {
      '=': () => Row.query().where('at', invalid),
      '!=': () => Row.query().where('at', '!=', invalid),
      '<': () => Row.query().where('at', '<', invalid),
      '>=': () => Row.query().where('at', '>=', invalid),
      whereNot: () => Row.query().whereNot('at', invalid),
      whereNotIn: () => Row.query().whereNotIn('at', [invalid]),
      whereBetween: () => Row.query().whereBetween('at', [invalid, invalid]),
      whereRaw: () => Row.query().whereRaw('?? >= ?', ['at', invalid]),
      'a subquery': () =>
        Row.query().whereIn('id', Row.query().select('id').where('at', '>=', invalid)),
    };
    const writes = {
      insert: () => Row.query().insert({ id: 3, at: invalid }),
      'insert of many': () =>
        Row.query().insert([
          { id: 3, at: valid },
          { id: 4, at: invalid },
        ]),
      patch: () => Row.query().findById(1).patch({ at: invalid }),
      patchMany: () => Row.query().patchMany([{ id: 1, at: invalid }]),
      'patch with a condition': () => Row.query().patch({ name: 'x' }).where('at', '>=', invalid),
      delete: () => Row.query().delete().where('at', '>=', invalid),
    };

    before(async () => {
      await session.knex.schema.dropTableIfExists('invalid_date_row');
      await session.knex.schema.createTable('invalid_date_row', (table) => {
        table.integer('id').primary();
        table.dateTime('at');
        table.string('name');
        table.json('meta');
      });
    });

    beforeEach(async () => {
      class InvalidDateRow extends Model {
        static tableName = 'invalid_date_row';
        static jsonAttributes = ['meta'];
      }

      Row = InvalidDateRow.bindKnex(session.knex);
      await Row.query().delete();
      await Row.query().insert([
        { id: 1, at: valid, name: 'a' },
        { id: 2, at: valid, name: 'b' },
      ]);
      session.knex.on('query', onQuery);
      queries.length = 0;
    });

    afterEach(() => session.knex.removeListener('query', onQuery));
    after(() => session.knex.schema.dropTableIfExists('invalid_date_row'));

    async function errorOf(run) {
      try {
        await run();
      } catch (err) {
        return err;
      }

      return null;
    }

    async function expectUnchanged() {
      const rows = await Row.query().orderBy('id');
      expect(rows.map((row) => [row.id, row.name, new Date(row.at).getTime()])).to.eql([
        [1, 'a', valid.getTime()],
        [2, 'b', valid.getTime()],
      ]);
    }

    if (driverName === 'mariadb') {
      for (const [name, run] of Object.entries({ ...finds, ...writes })) {
        it(`throws before the query is sent: ${name}`, async () => {
          const error = await errorOf(run);

          expect(error).to.be.an(Error);
          expect(error.message).to.contain('A value of the query is an invalid Date');
          expect(queries).to.eql([]);
          await expectUnchanged();
        });
      }

      it('throws for a date in an array of raw SQL', async () => {
        // knex itself rejects an array in a condition.
        const error = await errorOf(() =>
          Row.query().select(raw('? in (?)', [valid, [valid, invalid]]).as('found')),
        );

        expect(error).to.be.an(Error);
        expect(error.message).to.contain('A value of the query is an invalid Date');
        expect(queries).to.eql([]);
      });

      it('throws for a stream and in a transaction', async () => {
        const streamed = await errorOf(async () => {
          for await (const _row of finds['>=']().stream()) {
            // Never reached.
          }
        });
        const inTransaction = await errorOf(() =>
          Row.transaction((trx) => Row.query(trx).delete().where('at', '>=', invalid)),
        );

        expect(streamed.message).to.contain('A value of the query is an invalid Date');
        expect(inTransaction.message).to.contain('A value of the query is an invalid Date');
        await expectUnchanged();
      });

      it('throws for a shape of the SQL cache, after runs with a valid date', async () => {
        Row.useSqlCache = true;
        const find = (date) => Row.query().where('at', '>=', date);

        expect(await find(valid)).to.have.length(2);
        expect(await find(valid)).to.have.length(2);
        expect(await errorOf(() => find(invalid))).to.be.an(Error);
        expect(await find(valid)).to.have.length(2);
      });
    } else {
      it('finds, changes and deletes no row by it', async () => {
        for (const run of [
          ...Object.values(finds),
          writes['patch with a condition'],
          writes.delete,
        ]) {
          let result = null;
          const error = await errorOf(async () => {
            result = await run();
          });

          if (session.isPostgres()) {
            expect(error).to.be.an(Error);
          } else {
            expect(error).to.equal(null);
            expect(Array.isArray(result) ? result.length : result).to.equal(0);
          }
        }

        await expectUnchanged();
      });

      it(`${session.isPostgres() ? 'fails to write it' : 'writes it as null'}`, async () => {
        const error = await errorOf(writes.patch);
        const row = await Row.query().findById(1);

        if (session.isPostgres()) {
          expect(error).to.be.an(Error);
          await expectUnchanged();
        } else {
          expect(error).to.equal(null);
          expect(row.at).to.equal(null);
        }
      });
    }

    it('writes it as null inside a JSON column', async () => {
      await Row.query()
        .findById(1)
        .patch({ meta: { at: invalid } });
      expect((await Row.query().findById(1)).meta).to.eql({ at: null });
    });

    it('runs the queries with valid dates and nulls as before', async () => {
      await Row.query().findById(1).patch({ at: null });

      expect(await Row.query().where('at', '>=', valid)).to.have.length(1);
      expect(await Row.query().whereIn('at', [valid])).to.have.length(1);
      expect(await Row.query().delete().where('at', valid)).to.equal(1);
    });
  });
};
