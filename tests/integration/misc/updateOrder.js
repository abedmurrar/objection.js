const expect = require('expect.js');
const { Model, raw, ref, snakeCaseMappers } = require('../../../');

const TABLE = 'update_order';

// MySQL and MariaDB set the columns of an update from left to right, and a value that reads a
// column set before it gets the new value. The other databases read the row as it was. An
// update that stores the old value in another column first does the same on all of them.
module.exports = (session) => {
  const { knex } = session;

  describe('the order of the columns of an update', () => {
    class Item extends Model {
      static tableName = TABLE;
      static jsonAttributes = ['data'];
      static columnNameMappers = snakeCaseMappers();
      static relationMappings = () => ({
        parts: {
          relation: Model.HasManyRelation,
          modelClass: Item,
          join: { from: `${TABLE}.id`, to: `${TABLE}.item_id` },
        },
      });
    }

    before(async () => {
      await knex.schema.dropTableIfExists(TABLE);
      await knex.schema.createTable(TABLE, (table) => {
        table.increments('id');
        table.integer('item_id');
        table.integer('score');
        table.integer('last_score');
        table.string('name');
        table.jsonb('data');
      });
    });

    after(() => knex.schema.dropTableIfExists(TABLE));

    beforeEach(async () => {
      await knex(TABLE).delete();
      await knex(TABLE).insert([
        { id: 1, score: 1, last_score: 0 },
        { id: 2, score: 2, last_score: 0, item_id: 1 },
      ]);
    });

    const scores = async () =>
      (await Item.query(knex).orderBy('id')).map((item) => [item.score, item.lastScore]);
    const find = (id) => Item.query(knex).findById(id);
    const column = (name) => ref(`${TABLE}.${name}`);

    for (const [name, value] of Object.entries({
      'ref()': () => ref('score'),
      'raw()': () => raw('score'),
      'an expression': () => ref('score').plus(0),
    })) {
      it(`should store the old value of ${name} in a patch`, async () => {
        await find(1).patch({ lastScore: value(), score: 5 });
        expect(await scores()).to.eql([
          [5, 1],
          [2, 0],
        ]);
      });
    }

    for (const [name, write] of Object.entries({
      'update()': (json) => find(1).update(json),
      '$query().patch()': async (json) => (await find(1)).$query(knex).patch(json),
      '$query().patchAndFetch()': async (json) => (await find(1)).$query(knex).patchAndFetch(json),
      'patchAndFetchById()': (json) => Item.query(knex).patchAndFetchById(1, json),
      'a model': (json) => find(1).patch(Item.fromJson(json, { patch: true })),
      'a copy of a model': (json) => find(1).patch(Item.fromJson(json, { patch: true }).$clone()),
      'a clone of the query': (json) => find(1).patch(json).clone(),
      'patchMany()': (json) => Item.query(knex).patchMany([{ id: 1, ...json }]),
      'upsertGraph()': (json) => Item.query(knex).upsertGraph({ id: 1, ...json }),
    })) {
      it(`should store the old value with ${name}`, async () => {
        await write({ lastScore: ref('score'), score: 5 });
        expect((await scores())[0]).to.eql([5, 1]);
      });
    }

    it('should store the old value of a related row with upsertGraph()', async () => {
      await Item.query(knex).upsertGraph({
        id: 1,
        parts: [{ id: 2, lastScore: ref('score'), score: 6 }],
      });

      expect(await scores()).to.eql([
        [1, 0],
        [6, 2],
      ]);
    });

    it('should store the old value with merge()', async () => {
      const upsert = () => Item.query(knex).insert({ id: 1, score: 9 }).onConflict('id');

      await upsert().merge({ lastScore: column('score'), score: 5 });
      expect((await scores())[0]).to.eql([5, 1]);

      await upsert()
        .merge({ lastScore: column('score'), score: 6 })
        .where(`${TABLE}.score`, '<', 6);
      expect((await scores())[0]).to.eql([6, 5]);
    });

    it('should store the old value of each row with patchMany()', async () => {
      await Item.query(knex).patchMany([
        { id: 1, score: 5 },
        { id: 2, name: 'two', lastScore: ref('score'), score: 6 },
      ]);

      expect(await scores()).to.eql([
        [5, 0],
        [6, 2],
      ]);
      expect((await find(2)).name).to.equal('two');
    });

    it('should store the old value in fields of a JSON column', async () => {
      await find(1).patch({ 'data:old': ref('score'), score: 5 });
      expect((await find(1)).data).to.eql({ old: 1 });

      await find(1).patch({ 'data:old': ref('score'), 'data:note': 'x', score: 6, name: 'a' });

      const item = await find(1);
      expect(item.data).to.eql({ old: 5, note: 'x' });
      expect([item.score, item.name]).to.eql([6, 'a']);
    });

    it('should keep the values that a hook sets', async () => {
      class Hooked extends Item {
        $beforeUpdate() {
          this.name = 'hook';
        }
      }

      await Hooked.query(knex)
        .findById(1)
        .patch({ lastScore: ref('score'), score: 5 });
      expect((await scores())[0]).to.eql([5, 1]);
      expect((await find(1)).name).to.equal('hook');
    });

    // `{ price: 10, total: raw('price * 2') }` uses the new price there.
    it('should read a column that the patch sets before as the database does', async () => {
      await find(1).patch({ score: 5, lastScore: ref('score') });
      expect((await scores())[0]).to.eql([5, session.isMySql() ? 5 : 1]);
    });
  });
};
