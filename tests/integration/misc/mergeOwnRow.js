const expect = require('expect.js');
const { Model } = require('../../../');

const TABLE = 'mor_items';

// `onConflict().merge()` where the inserted row and the existing one differ in
// more than the merged columns: the insert leaves a merged column out, or the
// model has another id than the row that it conflicts with.
module.exports = (session) => {
  const { knex } = session;

  class Item extends Model {
    static tableName = TABLE;
  }

  describe('merge() into a row with other columns', () => {
    before(async () => {
      await knex.schema.dropTableIfExists(TABLE);
      await knex.schema.createTable(TABLE, (table) => {
        table.increments('id');
        table.string('code', 10).notNullable().unique();
        table.string('name', 10).notNullable().defaultTo('none');
        table.integer('n');
      });
    });

    after(() => knex.schema.dropTableIfExists(TABLE));

    beforeEach(async () => {
      await knex(TABLE).delete();
      await knex(TABLE).insert([
        { id: 1, code: 'a', name: 'one', n: 1 },
        { id: 2, code: 'b', name: 'two', n: 2 },
      ]);
    });

    const rows = () => knex(TABLE).orderBy('code');

    // Rows that relate to an existing row by its id would lose it with a new one.
    describe('merge() with an id that the database gives', () => {
      const returnsIds = knex.client.driverName === 'mariadb' || !session.isMySql();

      beforeEach(async () => {
        await knex(TABLE).delete();
        // Not the ids that the sequence of PostgreSQL gives.
        await knex(TABLE).insert([
          { id: 1001, code: 'a', name: 'one', n: 1 },
          { id: 1002, code: 'b', name: 'two', n: 2 },
        ]);
      });

      const idsByCode = async () =>
        Object.fromEntries((await rows()).map(({ id, code, name }) => [code, `${id} ${name}`]));

      it('should keep the id of the row for null', async function () {
        if (session.isPostgres()) {
          // It rejects null.
          this.skip();
        }

        const item = await Item.query(knex)
          .insert({ id: null, code: 'a', name: 'new' })
          .onConflict('code')
          .merge();

        expect(await idsByCode()).to.eql({ a: '1001 new', b: '1002 two' });
        expect(item.id).to.equal(1001);

        const added = await Item.query(knex)
          .insert({ id: null, code: 'c', name: 'new' })
          .onConflict('code')
          .merge();

        expect(await idsByCode()).to.eql({ a: '1001 new', b: '1002 two', c: `${added.id} new` });
      });

      it('should keep the id of the row next to a row with an id', async function () {
        if (!returnsIds) {
          // MySQL needs the ids of all rows, or of none.
          this.skip();
        }

        const items = await Item.query(knex)
          .insert([
            { id: 2000, code: 'c', name: 'new' },
            { code: 'b', name: 'new' },
          ])
          .onConflict('code')
          .merge();

        expect(await idsByCode()).to.eql({ a: '1001 one', b: '1002 new', c: '2000 new' });
        expect(items.map((item) => item.id)).to.eql([2000, 1002]);
      });

      if (session.isMySql()) {
        it('should keep the id of the row for 0', async () => {
          // The connections of the tests have NO_AUTO_VALUE_ON_ZERO.
          const ownKnex = require('knex')({ ...session.opt.knexConfig, pool: { min: 0, max: 1 } });

          try {
            const item = await Item.query(ownKnex)
              .insert({ id: 0, code: 'a', name: 'new' })
              .onConflict('code')
              .merge();

            expect(await idsByCode()).to.eql({ a: '1001 new', b: '1002 two' });
            expect(item.id).to.equal(1001);

            const items = await Item.query(ownKnex)
              .insert([
                { id: 0, code: 'a', name: 'newer' },
                { id: 0, code: 'b', name: 'newer' },
              ])
              .onConflict('code')
              .merge();

            expect(await idsByCode()).to.eql({ a: '1001 newer', b: '1002 newer' });
            expect(items.map((item) => item.id)).to.eql(
              returnsIds ? [1001, 1002] : [undefined, undefined],
            );
          } finally {
            await ownKnex.destroy();
          }
        });

        it('should write 0 in the part of a composite id that is not AUTO_INCREMENT', async () => {
          const table = `${TABLE}_composite`;
          const ownKnex = require('knex')({ ...session.opt.knexConfig, pool: { min: 0, max: 1 } });

          class TenantItem extends Model {
            static tableName = table;
            static idColumn = ['tenant', 'id'];
          }

          try {
            await ownKnex.schema.dropTableIfExists(table);
            await ownKnex.raw(
              'create table ?? (id int not null auto_increment, tenant int not null, code varchar(10) not null unique, name varchar(10), primary key (tenant, id), key (id))',
              [table],
            );
            await ownKnex(table).insert({ tenant: 1, id: 1001, code: 'a', name: 'one' });
            await TenantItem.query(ownKnex)
              .insert({ tenant: 0, id: 0, code: 'a', name: 'new' })
              .onConflict('code')
              .merge();

            expect(await ownKnex(table).select('tenant', 'id', 'code', 'name')).to.eql([
              { tenant: 0, id: 1001, code: 'a', name: 'new' },
            ]);
          } finally {
            await ownKnex.schema.dropTableIfExists(table);
            await ownKnex.destroy();
          }
        });
      }
    });

    describe('a merged column that the insert leaves out', () => {
      it('should get its default', async () => {
        const item = await Item.query(knex)
          .insert({ code: 'a', n: 5 })
          .onConflict('code')
          .merge(['name', 'n']);

        expect(item.id).to.equal(1);
        expect(await rows()).to.eql([
          { id: 1, code: 'a', name: 'none', n: 5 },
          { id: 2, code: 'b', name: 'two', n: 2 },
        ]);
      });

      it('should get its default in several rows', async () => {
        await Item.query(knex)
          .insert([{ code: 'a' }, { code: 'b' }])
          .onConflict('code')
          .merge(['name']);

        expect(await rows()).to.eql([
          { id: 1, code: 'a', name: 'none', n: 1 },
          { id: 2, code: 'b', name: 'none', n: 2 },
        ]);
      });

      it('should get its default when the model has the id', async () => {
        await Item.query(knex).insert({ id: 2, code: 'b' }).onConflict('id').merge(['name']);

        expect((await rows())[1]).to.eql({ id: 2, code: 'b', name: 'none', n: 2 });
      });
    });

    describe('a model with another id than the existing row', () => {
      const merges = {
        'merge([columns])': (query) => query.merge(['name']),
        'merge({ values })': (query) => query.merge({ name: 'new' }),
      };

      for (const [name, merge] of Object.entries(merges)) {
        it(`should get the id of the row: ${name}`, async () => {
          const item = await merge(
            Item.query(knex).insert({ id: 50, code: 'a', name: 'new' }).onConflict('code'),
          );

          expect(item.id).to.equal(1);
          expect((await rows())[0]).to.eql({ id: 1, code: 'a', name: 'new', n: 1 });
        });

        it(`should keep its id when it is inserted: ${name}`, async () => {
          const item = await merge(
            Item.query(knex).insert({ id: 50, code: 'c', name: 'new' }).onConflict('code'),
          );

          expect(item.id).to.equal(50);
          expect((await rows())[2]).to.eql({ id: 50, code: 'c', name: 'new', n: null });
        });

        it(`should be fetched by the id of the row: ${name}`, async () => {
          const item = await merge(
            Item.query(knex).insertAndFetch({ id: 50, code: 'a', name: 'new' }).onConflict('code'),
          );

          expect(item.toJSON()).to.eql({ id: 1, code: 'a', name: 'new', n: 1 });
        });
      }

      it('should give its id to the row when the merge has the id', async () => {
        for (const merge of [undefined, ['id', 'name']]) {
          const item = await Item.query(knex)
            .insert({ id: 50, code: 'a', name: 'new' })
            .onConflict('code')
            .merge(merge);

          expect(item.id).to.equal(50);
          expect((await rows())[0]).to.eql({ id: 50, code: 'a', name: 'new', n: 1 });
        }
      });

      it('should get the ids of several rows where the database returns them', async () => {
        const items = await Item.query(knex)
          .insert([
            { id: 50, code: 'a', name: 'new' },
            { id: 51, code: 'c', name: 'new' },
          ])
          .onConflict('code')
          .merge(['name']);
        const returnsRows = !session.isMySql() || knex.client.driverName === 'mariadb';

        expect(items.map((it) => it.id)).to.eql(returnsRows ? [1, 51] : [50, 51]);
        expect((await rows()).map((it) => [it.id, it.name])).to.eql([
          [1, 'new'],
          [2, 'two'],
          [51, 'new'],
        ]);
      });
    });
  });
};
