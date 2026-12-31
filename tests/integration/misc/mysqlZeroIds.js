'use strict';

const { expect } = require('chai');
const { Model, raw } = require('../../../');

// MySQL gives a row with 0 in its `AUTO_INCREMENT` column the next id, like a row without
// one. Forms often send `id: 0` for a new row.
module.exports = (session) => {
  if (!session.isMySql()) {
    return;
  }

  describe('rows with the id 0 on MySQL', () => {
    // The test sessions add NO_AUTO_VALUE_ON_ZERO to the sql_mode, in which 0 is an id like
    // the others. So most of these tests use connections with the sql_mode of the server.
    let knex;

    class Item extends Model {
      static tableName = 'zero_items';

      static relationMappings = () => ({
        parent: {
          relation: Model.BelongsToOneRelation,
          modelClass: Item,
          join: { from: 'zero_items.parentId', to: 'zero_items.id' },
        },
        children: {
          relation: Model.HasManyRelation,
          modelClass: Item,
          join: { from: 'zero_items.id', to: 'zero_items.parentId' },
        },
        friends: {
          relation: Model.ManyToManyRelation,
          modelClass: Item,
          join: {
            from: 'zero_items.id',
            through: { from: 'zero_friends.a', to: 'zero_friends.b' },
            to: 'zero_items.id',
          },
        },
      });
    }

    class Code extends Model {
      static tableName = 'zero_codes';
      static idColumn = 'code';
    }

    // The rows of the table, as `name` -> the name of its parent.
    const parents = async () => {
      const rows = await knex('zero_items').orderBy('id');
      const names = new Map(rows.map((row) => [row.id, row.name]));
      return Object.fromEntries(
        rows.map((row) => [
          row.name,
          row.parentId === null ? null : (names.get(row.parentId) ?? 'missing'),
        ]),
      );
    };

    // Checks that every model has the id of the row with its name.
    const expectIdsOfRows = async (models) => {
      const rows = await knex('zero_items').whereIn(
        'name',
        models.map((model) => model.name),
      );
      const ids = Object.fromEntries(rows.map((row) => [row.name, row.id]));

      for (const model of models) {
        expect(Number(model.id)).to.equal(ids[model.name]);
        expect(Number(model.id)).to.be.greaterThan(0);
      }
    };

    before(async () => {
      knex = require('knex')({ ...session.opt.knexConfig, pool: { min: 0, max: 2 } });

      for (const table of ['zero_friends', 'zero_items', 'zero_codes']) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('zero_items', (table) => {
        table.increments('id');
        table.integer('parentId');
        table.string('name');
      });
      await knex.schema.createTable('zero_friends', (table) => {
        table.integer('a');
        table.integer('b');
      });
      // An id that isn't `AUTO_INCREMENT`, in a table with another column that is.
      await knex.raw(
        'create table zero_codes (code varchar(10) primary key, seq int not null auto_increment unique)',
      );
    });

    after(async () => {
      for (const table of ['zero_friends', 'zero_items', 'zero_codes']) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.destroy();
    });

    beforeEach(async () => {
      await knex('zero_friends').delete();
      await knex('zero_items').delete();
      await knex('zero_codes').delete();
    });

    for (const zero of [0, '0', 0n]) {
      const title = typeof zero === 'bigint' ? '0n' : JSON.stringify(zero);

      it(`should set the ids of the rows of insert() with the id ${title}`, async () => {
        const one = await Item.query(knex).insert({ id: zero, name: 'a' });
        const more = await Item.query(knex).insert([
          { id: zero, name: 'b' },
          { id: zero, name: 'c' },
          { id: zero, name: 'd' },
        ]);

        await expectIdsOfRows([one, ...more]);
      });

      it(`should relate the rows of insertGraph() with the id ${title}`, async () => {
        const graph = await Item.query(knex).insertGraph([
          { id: zero, name: 'a', children: [{ id: zero, name: 'a1' }, { name: 'a2' }] },
          { id: zero, name: 'b', children: [{ id: zero, name: 'b1' }] },
          { name: 'c', children: [{ id: zero, name: 'c1' }] },
          { id: 100000, name: 'd', children: [{ id: zero, name: 'd1' }] },
          { id: zero, name: 'e', parent: { id: zero, name: 'e0' } },
        ]);

        expect(await parents()).to.eql({
          a: null,
          a1: 'a',
          a2: 'a',
          b: null,
          b1: 'b',
          c: null,
          c1: 'c',
          d: null,
          d1: 'd',
          e: 'e0',
          e0: null,
        });
        await expectIdsOfRows([
          ...graph,
          ...graph.flatMap((item) => item.children ?? []),
          graph[4].parent,
        ]);
      });
    }

    it('should set the ids of a batch in which the other rows have no id', async () => {
      const items = await Item.query(knex).insert([
        { name: 'a' },
        { id: 0, name: 'b' },
        { name: 'c' },
      ]);

      await expectIdsOfRows(items);
    });

    it('should not take the ids that other rows of a graph have', async () => {
      const { id } = await Item.query(knex).insert({ name: 'last' });
      const items = await Item.query(knex).insertGraph([
        { id: 0, name: 'a' },
        { id: id + 1, name: 'b' },
        { id: raw('? + 2', id), name: 'c' },
      ]);

      expect(Number(items[0].id)).to.be.greaterThan(id + 2);
      await expectIdsOfRows([items[0], items[1]]);
    });

    it('should relate the rows of a many-to-many relation', async () => {
      const item = await Item.query(knex).insertGraph({
        id: 0,
        name: 'a',
        friends: [
          { id: 0, name: 'f1' },
          { id: 0, name: 'f2' },
        ],
      });

      await expectIdsOfRows([item, ...item.friends]);
      expect(await knex('zero_friends').orderBy('b')).to.eql(
        item.friends.map((friend) => ({ a: item.id, b: friend.id })),
      );
    });

    it('should relate the new rows of upsertGraph() with insertMissing', async () => {
      const root = await Item.query(knex).insert({ name: 'root' });

      await Item.query(knex).upsertGraph(
        {
          id: root.id,
          children: [
            { id: 0, name: 'a', children: [{ name: 'a1' }] },
            { id: 0, name: 'b', children: [{ name: 'b1' }] },
          ],
        },
        { insertMissing: true },
      );

      expect(await parents()).to.eql({ root: null, a: 'root', a1: 'a', b: 'root', b1: 'b' });
    });

    it('should insert the rows of a graph with the id 0 together', async () => {
      const inserts = [];
      const onQuery = ({ sql }) => /^insert/.test(sql) && inserts.push(sql);
      knex.on('query', onQuery);

      try {
        await Item.query(knex).insertGraph([
          { id: 0, name: 'a' },
          { id: 0, name: 'b' },
          { id: 0, name: 'c' },
        ]);
      } finally {
        knex.removeListener('query', onQuery);
      }

      expect(inserts).to.have.length(1);
    });

    it('should keep an id of 0 that is not AUTO_INCREMENT', async () => {
      const code = await Code.query(knex).insert({ code: '0' });
      expect(code.code).to.equal('0');
      await knex('zero_codes').delete();

      const codes = await Code.query(knex).insert([{ code: '0' }, { code: 'a' }]);
      expect(codes.map((it) => it.code)).to.eql(['0', 'a']);
      await knex('zero_codes').delete();

      const graph = await Code.query(knex).insertGraph([{ code: '0' }, { code: 'a' }]);
      expect(graph.map((it) => it.code)).to.eql(['0', 'a']);
    });

    it('should keep the id 0 in the NO_AUTO_VALUE_ON_ZERO sql_mode', async () => {
      const [zero, other] = await Item.query(session.knex).insertGraph([
        { id: 0, name: 'zero', children: [{ name: 'zero1' }] },
        { id: 200000, name: 'other', children: [{ name: 'other1' }] },
      ]);

      expect([zero.id, other.id]).to.eql([0, 200000]);
      expect(await parents()).to.eql({ zero: null, zero1: 'zero', other: null, other1: 'other' });
      await knex('zero_items').delete();
    });

    it('should relate rows with the id 0 next to ids that are SQL', async () => {
      await Item.query(knex).insertGraph([
        { id: 0, name: 'a', children: [{ name: 'a1' }] },
        { id: raw('? + 1', 300000), name: 'b', children: [{ name: 'b1' }] },
        { id: raw('300000 + 5'), name: 'c', children: [{ name: 'c1' }] },
      ]);

      expect(await parents()).to.eql({ a: null, a1: 'a', b: null, b1: 'b', c: null, c1: 'c' });
      await knex('zero_items').delete();
    });
  });
};
