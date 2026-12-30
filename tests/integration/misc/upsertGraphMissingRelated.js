const expect = require('expect.js');
const { Model, NotFoundError } = require('../../../');

// `upsertGraph()` with `relate` and an id without a row, in a has-many relation: the
// update of its foreign key found no row, and the returned graph had the model as if
// it was related.
module.exports = (session) => {
  const { knex } = session;

  class Item extends Model {
    static tableName = 'missingRelatedItems';
  }

  class HookedItem extends Item {
    $beforeUpdate() {
      this.name = `${this.name}!`;
    }
  }

  class Part extends Model {
    static tableName = 'missingRelatedParts';
    static idColumn = ['a', 'b'];
  }

  class Owner extends Model {
    static tableName = 'missingRelatedOwners';

    static relationMappings = () => ({
      items: {
        relation: Model.HasManyRelation,
        modelClass: Item,
        join: { from: 'missingRelatedOwners.id', to: 'missingRelatedItems.ownerId' },
      },
      item: {
        relation: Model.HasOneRelation,
        modelClass: Item,
        join: { from: 'missingRelatedOwners.id', to: 'missingRelatedItems.ownerId' },
      },
      hookedItems: {
        relation: Model.HasManyRelation,
        modelClass: HookedItem,
        join: { from: 'missingRelatedOwners.id', to: 'missingRelatedItems.ownerId' },
      },
      parts: {
        relation: Model.HasManyRelation,
        modelClass: Part,
        join: { from: 'missingRelatedOwners.id', to: 'missingRelatedParts.ownerId' },
      },
    });
  }

  async function dropTables() {
    await knex.schema.dropTableIfExists('missingRelatedParts');
    await knex.schema.dropTableIfExists('missingRelatedItems');
    await knex.schema.dropTableIfExists('missingRelatedOwners');
  }

  describe('upsertGraph() that relates a row that is not there', () => {
    before(async () => {
      await dropTables();
      await knex.schema
        .createTable('missingRelatedOwners', (table) => {
          table.integer('id').primary();
          table.string('name');
        })
        .createTable('missingRelatedItems', (table) => {
          table.integer('id').primary();
          table.integer('ownerId');
          table.string('name');
        })
        .createTable('missingRelatedParts', (table) => {
          table.integer('a');
          table.integer('b');
          table.integer('ownerId');
          table.primary(['a', 'b']);
        });
    });

    after(dropTables);

    beforeEach(async () => {
      await knex('missingRelatedParts').delete();
      await knex('missingRelatedItems').delete();
      await knex('missingRelatedOwners').delete();
      await knex('missingRelatedOwners').insert([
        { id: 1, name: 'first' },
        { id: 2, name: 'second' },
      ]);
      await knex('missingRelatedItems').insert([
        { id: 1, ownerId: 1, name: 'first' },
        { id: 2, ownerId: 2, name: 'second' },
        { id: 3, ownerId: null, name: 'third' },
      ]);
      await knex('missingRelatedParts').insert({ a: 1, b: 2, ownerId: null });
    });

    const itemsOf = (id) =>
      knex('missingRelatedItems').where('ownerId', id).orderBy('id').select('id', 'name');

    async function errorOf(query) {
      try {
        await query;
      } catch (err) {
        return err;
      }
    }

    const message = (id) => `model (id=${id}) can't be related to model (id=1): it does not exist`;
    const others = [
      { id: 1, name: 'changed' },
      { id: 2, name: 'changed' },
    ];

    const CASES = {
      'an id': [{ items: [{ id: 1 }, { id: 99 }] }],
      'an id with values': [{ items: [{ id: 1 }, { id: 99, name: 'new' }] }],
      'noUpdate: true': [{ items: [{ id: 1 }, { id: 99, name: 'new' }] }, { noUpdate: true }],
      'update: true': [{ items: [{ id: 1 }, { id: 99, name: 'new' }] }, { update: true }],
      '#dbRef': [{ items: [{ id: 1 }, { '#dbRef': 99 }] }, { relate: false }],
      'a has-one relation': [{ item: { id: 99 } }, { unrelate: true }],
      'an update hook': [{ hookedItems: [{ id: 1 }, { id: 99, name: 'new' }] }],
      updateBatchSize: [{ items: [...others, { id: 99, name: 'new' }] }, { updateBatchSize: 10 }],
    };

    for (const [label, [graph, options]] of Object.entries(CASES)) {
      it(`should reject: ${label}`, async () => {
        const error = await errorOf(
          knex.transaction((trx) =>
            Owner.query(trx).upsertGraph({ id: 1, ...graph }, { relate: true, ...options }),
          ),
        );

        expect(error).to.be.a(NotFoundError);
        expect(error.message).to.contain(message(99));
        expect(await itemsOf(1)).to.eql([{ id: 1, name: 'first' }]);
        expect(await itemsOf(2)).to.eql([{ id: 2, name: 'second' }]);
      });
    }

    it('should reject a composite id, and one of several graphs', async () => {
      const graphs = [
        { id: 1, parts: [{ a: 1, b: 2 }] },
        { id: 2, parts: [{ a: 2, b: 1 }] },
      ];
      const error = await errorOf(Owner.query(knex).upsertGraph(graphs, { relate: true }));

      expect(error).to.be.a(NotFoundError);
      expect(error.message).to.contain("model (id=2,1) can't be related to model (id=2)");
    });

    if (session.isPostgres()) {
      it("should reject with returning('*')", async () => {
        const query = Owner.query(knex)
          .upsertGraph({ id: 1, items: [{ id: 1 }, { id: 99 }] }, { relate: true })
          .returning('*');

        expect((await errorOf(query))?.message).to.contain(message(99));
      });
    }

    for (const options of [{}, { updateBatchSize: 10 }, { noUpdate: true }]) {
      it(`should relate the rows that are there: ${JSON.stringify(options)}`, async () => {
        const graph = { id: 1, items: [{ id: 1, name: 'first' }, { id: 2 }, { id: 3 }] };
        await Owner.query(knex).upsertGraph(graph, { relate: true, ...options });

        expect((await itemsOf(1)).map(({ id }) => id)).to.eql([1, 2, 3]);
      });
    }

    it('should insert a missing row with insertMissing', async () => {
      await Owner.query(knex).upsertGraph(
        { id: 1, items: [{ id: 1 }, { id: 99, name: 'new' }] },
        { relate: true, insertMissing: true },
      );

      expect(await itemsOf(1)).to.eql([
        { id: 1, name: 'first' },
        { id: 99, name: 'new' },
      ]);
    });
  });
};
