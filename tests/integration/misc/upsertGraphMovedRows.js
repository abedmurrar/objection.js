const expect = require('expect.js');
const { Model } = require('../../../');

// From ditojs/objection 058ab709.
module.exports = (session) => {
  describe('upsertGraph() moving rows to another owner with a NOT NULL foreign key (#214)', () => {
    const knex = session.knex;

    class Pet extends Model {
      static get tableName() {
        return 'moved_rows_pet';
      }
    }

    class Owner extends Model {
      static get tableName() {
        return 'moved_rows_owner';
      }

      static get relationMappings() {
        return {
          pets: {
            relation: Model.HasManyRelation,
            modelClass: Pet,
            join: { from: 'moved_rows_owner.id', to: 'moved_rows_pet.ownerId' },
          },
        };
      }
    }

    before(async () => {
      await knex.schema
        .dropTableIfExists('moved_rows_pet')
        .dropTableIfExists('moved_rows_owner')
        .createTable('moved_rows_owner', (table) => {
          table.integer('id').primary();
        })
        .createTable('moved_rows_pet', (table) => {
          table.integer('id').primary();
          table.integer('ownerId').notNullable().references('moved_rows_owner.id');
        });
    });

    beforeEach(async () => {
      await knex('moved_rows_owner').insert([{ id: 1 }, { id: 2 }]);
      await knex('moved_rows_pet').insert({ id: 1, ownerId: 1 });
    });

    afterEach(async () => {
      await knex('moved_rows_pet').delete();
      await knex('moved_rows_owner').delete();
    });

    after(() => {
      return knex.schema.dropTableIfExists('moved_rows_pet').dropTableIfExists('moved_rows_owner');
    });

    it('should move the row without unrelating it first', async () => {
      await Owner.query(knex).upsertGraph(
        [
          { id: 1, pets: [] },
          { id: 2, pets: [{ id: 1 }] },
        ],
        { relate: true },
      );

      expect(await knex('moved_rows_pet')).to.eql([{ id: 1, ownerId: 2 }]);
    });

    // From the tests of ditojs/objection 90869e85.
    it('should move the row without unrelating it first with the unrelate option', async () => {
      await Owner.query(knex).upsertGraph(
        [
          { id: 1, pets: [] },
          { id: 2, pets: [{ id: 1 }] },
        ],
        { relate: true, unrelate: true },
      );

      expect(await knex('moved_rows_pet')).to.eql([{ id: 1, ownerId: 2 }]);
    });

    it('should move the row to a new owner without unrelating it first', async () => {
      await Owner.query(knex).upsertGraph(
        [
          { id: 1, pets: [] },
          { id: 3, pets: [{ id: 1 }] },
        ],
        { relate: true, unrelate: true, insertMissing: true },
      );

      expect(await knex('moved_rows_owner').orderBy('id')).to.eql([
        { id: 1 },
        { id: 2 },
        { id: 3 },
      ]);
      expect(await knex('moved_rows_pet')).to.eql([{ id: 1, ownerId: 3 }]);
    });
  });
};
