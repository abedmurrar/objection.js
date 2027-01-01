const expect = require('expect.js');
const { Model, raw, ref } = require('../../../');

const TABLE = 'mc_items';
const UUIDS = 'mc_uuids';

// `onConflict().merge()` with a `where()`, or with `filters()`: a row that doesn't meet
// the conditions stays as it is. MySQL has no `where` for it, so its updates have them.
module.exports = (session) => {
  const { knex } = session;

  class Item extends Model {
    static tableName = TABLE;

    static filters = {
      tenant: (query, id) => query.where(`${query.tableRef()}.tenantId`, id),
      // Only one of the two tables of a conflict can be meant, the one with the row.
      plainTenant: (query, id) => query.where('tenantId', id),
      eitherTenant: (query, [a, b]) => query.where('tenantId', a).orWhere('tenantId', b),
      open: (query) => query.where('n', '<', 50).where('name', '!=', 'closed'),
    };
  }

  class UuidItem extends Item {
    static tableName = UUIDS;
  }

  describe('merge() with conditions', () => {
    before(async () => {
      await knex.schema.dropTableIfExists(TABLE);
      await knex.schema.createTable(TABLE, (table) => {
        table.increments('id');
        table.integer('tenantId').notNullable();
        table.string('code', 10).notNullable().unique();
        table.string('name', 10).notNullable().defaultTo('none');
        table.integer('n').notNullable().defaultTo(0);
      });
    });

    after(() => knex.schema.dropTableIfExists(TABLE));

    beforeEach(async () => {
      await knex(TABLE).delete();
      await knex(TABLE).insert([
        { id: 1, tenantId: 1, code: 'a', name: 'one', n: 1 },
        { id: 2, tenantId: 2, code: 'b', name: 'two', n: 2 },
      ]);
    });

    const rows = async () =>
      (await knex(TABLE).orderBy('code')).map((row) => [row.code, row.tenantId, row.name, row.n]);
    const upsert = (json) => Item.query(knex).insert(json).onConflict('code');
    const items = [
      { tenantId: 1, code: 'a', name: 'new', n: 7 },
      { tenantId: 1, code: 'b', name: 'new', n: 7 },
      { tenantId: 1, code: 'c', name: 'new', n: 7 },
    ];

    for (const [name, filters] of Object.entries({
      'a column of the table': { tenant: 1 },
      'a column without a table': { plainTenant: 1 },
      'an or': { eitherTenant: [1, 3] },
      'two filters': { tenant: 1, eitherTenant: [1, 3] },
    })) {
      describe(`filters() with ${name}`, () => {
        it('should not update a row of another tenant', async () => {
          await upsert(items).merge().filters(filters);

          expect(await rows()).to.eql([
            ['a', 1, 'new', 7],
            ['b', 2, 'two', 2],
            ['c', 1, 'new', 7],
          ]);
        });

        it('should not update it with a list of columns', async () => {
          await upsert(items).merge(['name']).filters(filters);

          expect(await rows()).to.eql([
            ['a', 1, 'new', 1],
            ['b', 2, 'two', 2],
            ['c', 1, 'new', 7],
          ]);
        });

        it('should not update it with values', async () => {
          await upsert(items)
            .merge({ name: 'value', n: ref(`${TABLE}.n`).plus(10) })
            .filters(filters);

          expect(await rows()).to.eql([
            ['a', 1, 'value', 11],
            ['b', 2, 'two', 2],
            ['c', 1, 'new', 7],
          ]);
        });

        it('should apply before merge() too, and one row at a time', async () => {
          for (const item of items) {
            await Item.query(knex).filters(filters).insert(item).onConflict('code').merge();
          }

          expect(await rows()).to.eql([
            ['a', 1, 'new', 7],
            ['b', 2, 'two', 2],
            ['c', 1, 'new', 7],
          ]);
        });
      });
    }

    it("should not let an orWhere() of the query escape the filter's condition", async () => {
      await upsert(items)
        .merge(['name'])
        .where(`${TABLE}.n`, 100)
        .orWhere(`${TABLE}.n`, '>', 0)
        .filters({ tenant: 1 });

      expect((await rows()).map((row) => row[2])).to.eql(['new', 'two', 'new']);
    });

    it('should not filter an insert without a merge', async () => {
      await Item.query(knex).filters({ tenant: 1 }).insert({ tenantId: 2, code: 'c' });
      await upsert({ tenantId: 2, code: 'a' }).ignore().filters({ tenant: 1 });

      expect(await rows()).to.eql([
        ['a', 1, 'one', 1],
        ['b', 2, 'two', 2],
        ['c', 2, 'none', 0],
      ]);
    });

    it('should only update the rows of a where()', async () => {
      await upsert(items).merge().where(`${TABLE}.n`, '<', 2).where(`${TABLE}.id`, '<', 3);

      expect(await rows()).to.eql([
        ['a', 1, 'new', 7],
        ['b', 2, 'two', 2],
        ['c', 1, 'new', 7],
      ]);
    });

    it('should only update the rows of a where() in a copy of the knex query', async () => {
      const upsertOne = () =>
        upsert({ tenantId: 1, code: 'b', name: 'new', n: 7 })
          .merge()
          .where(`${TABLE}.n`, '<', 2)
          .toKnexQuery();

      await upsertOne().clone();
      expect((await rows())[1]).to.eql(['b', 2, 'two', 2]);

      await knex.transaction((trx) => upsertOne().transacting(trx));
      expect((await rows())[1]).to.eql(['b', 2, 'two', 2]);
    });

    it('should set every column when the condition reads the first one', async () => {
      await upsert(items).merge({ n: 60, name: 'value', tenantId: 5 }).where(`${TABLE}.n`, '<', 2);

      expect(await rows()).to.eql([
        ['a', 5, 'value', 60],
        ['b', 2, 'two', 2],
        ['c', 1, 'new', 7],
      ]);
    });

    it('should not give a model the id of a row that it left alone', async () => {
      const [mine, theirs] = [
        await upsert({ tenantId: 1, code: 'a', name: 'new' })
          .merge(['name'])
          .filters({ tenant: 1 }),
        await upsert({ tenantId: 1, code: 'b', name: 'new' })
          .merge(['name'])
          .filters({ tenant: 1 }),
      ];

      expect(mine.id).to.equal(1);
      expect(theirs.id).to.equal(undefined);
    });

    it('should not give several models the ids of rows that they left alone', async () => {
      const models = await upsert(items.map((item) => ({ ...item })))
        .merge(['name'])
        .filters({ tenant: 1 });

      expect(models[1].id).to.equal(undefined);
    });

    if (session.isMySql()) {
      // MySQL sets the columns from left to right. The column that the condition reads was
      // only put last when it was quoted, so `name` and `tenantId` kept their values.
      for (const [name, condition] of Object.entries({
        'a raw condition': (query) => query.whereRaw('n < 2'),
        'a raw condition with the table': (query) => query.whereRaw(`${TABLE}.n < ?`, [2]),
        'a raw condition in another case': (query) => query.whereRaw('N<2'),
        'a raw expression': (query) => query.where(raw('abs(n)'), '<', 2),
        'a quoted column in another case': (query) => query.where(`${TABLE}.N`, '<', 2),
        'the names of other columns in a string and a function': (query) =>
          query.whereRaw("n < 2 and 'name' <> '' and char_length('it''s `name`') > 0"),
      })) {
        it(`should set every column with ${name}`, async () => {
          await condition(upsert(items).merge({ n: 60, name: 'value', tenantId: 5 }));

          expect(await rows()).to.eql([
            ['a', 5, 'value', 60],
            ['b', 2, 'two', 2],
            ['c', 1, 'new', 7],
          ]);
        });
      }

      it('should throw for two updated columns that a raw condition reads', async () => {
        const err = await upsert(items)
          .merge()
          .whereRaw("n < 2 and name <> 'x'")
          .then(
            () => null,
            (err) => err,
          );

        expect(err.message).to.contain("merge() can't update n and name together on MySQL");
        expect((await rows()).length).to.equal(2);
      });

      it('should throw for two updated columns that the condition reads', async () => {
        const err = await upsert(items)
          .merge()
          .filters({ open: true })
          .then(
            () => null,
            (err) => err,
          );

        expect(err.message).to.contain("merge() can't update n and name together on MySQL");
        expect((await rows()).length).to.equal(2);

        await upsert(items).merge(['name', 'tenantId']).filters({ open: true });
        expect((await rows()).map((row) => row[2])).to.eql(['new', 'new', 'new']);
      });

      describe('a UUID default', () => {
        before(async () => {
          await knex.schema.dropTableIfExists(UUIDS);
          await knex.schema.createTable(UUIDS, (table) => {
            table.string('id', 36).primary().defaultTo(knex.raw('(uuid())'));
            table.integer('tenantId').notNullable();
            table.string('code', 10).notNullable().unique();
            table.string('name', 10);
          });
          await knex(UUIDS).insert({ id: 'theirs', tenantId: 2, code: 'b', name: 'two' });
        });

        after(() => knex.schema.dropTableIfExists(UUIDS));

        it('should not give a model the id of a row that it left alone', async () => {
          const item = await UuidItem.query(knex)
            .insert({ tenantId: 1, code: 'b', name: 'new' })
            .onConflict('code')
            .merge(['name'])
            .filters({ tenant: 1 });

          expect(item.id).to.equal(undefined);
          expect(await knex(UUIDS)).to.eql([{ id: 'theirs', tenantId: 2, code: 'b', name: 'two' }]);
        });
      });
    } else {
      it('should update two columns that the condition reads', async () => {
        await upsert(items).merge().filters({ open: true });
        expect((await rows()).map((row) => row[2])).to.eql(['new', 'new', 'new']);
      });

      it('should only return the rows that it wrote', async () => {
        const returned = await upsert(items).merge(['name']).filters({ tenant: 1 }).returning('*');
        expect(returned.map((item) => item.id > 0)).to.eql([true, false, true]);
      });
    }
  });
};
