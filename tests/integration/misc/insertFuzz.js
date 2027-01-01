const fc = require('fast-check');
const expect = require('expect.js');
const { Model } = require('../../../');
const { recordOfSome } = require('../../../testUtils/randomRecords');

// Random inserts of one and of several models, which leave out the id and the
// columns with a default, without `onConflict()` and with `ignore()` and
// `merge()`, and without and with `returning()`. The models must have the values
// of their rows in the table afterwards, and those of ignored rows only the
// values that they were inserted with.
//
// QUERY_FUZZ_RUNS sets the number of runs (100 by default), and QUERY_FUZZ_SEED
// the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.QUERY_FUZZ_SEED || 4141);
const RUNS = Number(process.env.QUERY_FUZZ_RUNS || 100);

const TABLE = 'insf_items';
const DEFAULTS = { name: 'default', n: 7 };

const code = fc.integer({ min: 1, max: 6 });
const values = {
  // Of no other row, and not one that the database gives soon.
  id: fc.integer({ min: 100000, max: 999999 }),
  name: fc.constantFrom('a', 'b'),
  n: fc.integer({ min: 0, max: 3 }),
};
const rowsOf = (record, constraints) =>
  fc.uniqueArray(record, { ...constraints, selector: (it) => it.code });

const CONFLICTS = {
  none: (query) => query,
  ignore: (query) => query.onConflict('code').ignore(),
  merge: (query) => query.onConflict('code').merge(),
  'merge columns': (query) => query.onConflict('code').merge(['name']),
  'merge values': (query) => query.onConflict('code').merge({ name: 'c' }),
};
// The columns that an existing row keeps, or gets from the merge itself. The
// models keep the values that they were inserted with, unless `returning()` has
// the columns.
const OWN_COLUMNS = { 'merge columns': ['n'], 'merge values': ['name', 'n'] };
const RETURNING = { none: null, all: ['*'], some: ['code', 'name'] };

module.exports = (session) => {
  const { knex } = session;
  const hasReturning =
    session.isPostgres() || session.isSqlite() || knex.client.driverName === 'mariadb';

  class Item extends Model {
    static tableName = TABLE;
  }

  describe('random inserts', function () {
    this.timeout(300000);

    before(async () => {
      await knex.schema.dropTableIfExists(TABLE);
      await knex.schema.createTable(TABLE, (table) => {
        table.increments('id');
        table.integer('code').notNullable().unique();
        table.string('name', 10).notNullable().defaultTo(DEFAULTS.name);
        table.integer('n').notNullable().defaultTo(DEFAULTS.n);
      });
    });

    after(() => knex.schema.dropTableIfExists(TABLE));

    const readRows = async () => {
      const rows = await knex(TABLE);
      return new Map(rows.map((row) => [row.code, { ...row }]));
    };

    for (const [conflict, addConflict] of Object.entries(CONFLICTS)) {
      it(`should give the models the values of their rows: onConflict() ${conflict}`, async () => {
        await fc.assert(
          fc.asyncProperty(
            rowsOf(fc.record({ code, name: values.name, n: values.n }), { maxLength: 4 }),
            fc
              .tuple(
                rowsOf(recordOfSome({ code, ...values }, ['code']), { minLength: 1, maxLength: 5 }),
                fc.boolean(),
              )
              .map(([rows, hasIds]) =>
                // MySQL needs the ids of all rows of an insert, or of none.
                rows.every((row) => 'id' in row) || !session.isMySql()
                  ? rows
                  : rows.map(({ id, ...row }, i) => (hasIds ? { id: 100000 + i, ...row } : row)),
              ),
            fc.constantFrom(...Object.keys(RETURNING)),
            fc.boolean(),
            async (existing, inputs, returning, isArray) => {
              await knex(TABLE).delete();

              if (existing.length > 0) {
                await knex(TABLE).insert(existing);
              }

              const before = await readRows();
              const wanted = inputs.filter((it) => conflict !== 'none' || !before.has(it.code));

              if (wanted.length === 0) {
                return;
              }

              const isOne = wanted.length === 1 && !isArray;
              let query = addConflict(Item.query(knex).insert(isOne ? wanted[0] : wanted));

              if (RETURNING[returning] !== null && hasReturning) {
                query = query.returning(RETURNING[returning]);
              }

              const result = await query;
              const models = isOne ? [result] : result;
              // A merge of all columns writes the ids when every row of the insert has one.
              const keepsId =
                conflict in OWN_COLUMNS ||
                (conflict === 'merge' && wanted.some((it) => !('id' in it)));
              const ownColumns = [...(keepsId ? ['id'] : []), ...(OWN_COLUMNS[conflict] ?? [])];
              const after = await readRows();

              expect(models).to.have.length(wanted.length);

              for (const [i, input] of wanted.entries()) {
                const model = models[i].toJSON();
                const row = after.get(input.code);

                if (before.has(input.code) && conflict === 'ignore') {
                  expect(model).to.eql(input);
                  expect(row).to.eql(before.get(input.code));
                  continue;
                }

                const existed = before.has(input.code);
                const returned = hasReturning ? RETURNING[returning] : null;
                // MySQL only gives the ids of several rows without a conflict.
                const givesId =
                  returned === null
                    ? hasReturning || conflict === 'none' || wanted.length === 1
                    : returned.includes('*');
                const isOwn = (key) =>
                  existed &&
                  ownColumns.includes(key) &&
                  !(key === 'id' ? givesId : returned?.some((it) => it === '*' || it === key));

                // The other values of the model are those of its row.
                for (const key of Object.keys(model).filter((key) => !isOwn(key))) {
                  expect([key, model[key]]).to.eql([key, row[key]]);
                }

                if (!existed) {
                  expect(row).to.eql({ ...DEFAULTS, id: row.id, ...input });
                }

                if (givesId) {
                  expect(model.id).to.equal(row.id);
                }

                if (returning === 'all' && hasReturning) {
                  expect(model).to.eql(row);
                }
              }

              // The other rows are as they were.
              const codes = new Set(wanted.map((it) => it.code));
              const others = [...before.values()].filter((row) => !codes.has(row.code));
              expect([...after.values()].filter((row) => !codes.has(row.code))).to.eql(others);
            },
          ),
          { numRuns: RUNS, seed: SEED },
        );
      });
    }
  });
};
