const expect = require('expect.js');
const { Model } = require('../../../');

const OWNERS = 'im_owners';
const PETS = 'im_pets';

// `upsertGraph()` with `relate` and `insertMissing` looks for other places of the graph
// that insert the same row, for each row that isn't there.
module.exports = (session) => {
  const { knex } = session;
  let keysRead = 0;

  class Pet extends Model {
    static tableName = PETS;

    $idKey(...args) {
      keysRead += 1;
      return super.$idKey(...args);
    }
  }

  const petsOf = (column) => ({
    relation: Model.HasManyRelation,
    modelClass: Pet,
    join: { from: `${OWNERS}.id`, to: `${PETS}.${column}` },
  });

  class Owner extends Model {
    static tableName = OWNERS;
    static relationMappings = { pets: petsOf('ownerId'), likedPets: petsOf('likedById') };
  }

  describe('insertMissing with many rows', () => {
    before(async () => {
      await knex.schema.dropTableIfExists(PETS);
      await knex.schema.dropTableIfExists(OWNERS);
      await knex.schema.createTable(OWNERS, (table) => {
        table.integer('id').primary();
      });
      await knex.schema.createTable(PETS, (table) => {
        table.integer('id').primary();
        table.string('name');
        table.integer('ownerId');
        table.integer('likedById');
      });
      await knex(OWNERS).insert({ id: 1 });
    });

    after(async () => {
      await knex.schema.dropTableIfExists(PETS);
      await knex.schema.dropTableIfExists(OWNERS);
    });

    it('should not compare each row with all the others', async () => {
      const ids = Array.from({ length: 500 }, (_, i) => i + 1);
      keysRead = 0;

      await Owner.query(knex).upsertGraph(
        {
          id: 1,
          pets: ids.map((id) => ({ id, name: `pet ${id}` })),
          likedPets: [{ id: 3 }, { id: 501, name: 'pet 501' }],
        },
        { relate: true, insertMissing: true },
      );

      // Each of the 502 with each of them would be 252,004.
      expect(keysRead).to.be.below(502 * 40);

      const pets = await knex(PETS).orderBy('id');
      expect(pets.length).to.equal(501);
      expect(pets[2]).to.eql({ id: 3, name: 'pet 3', ownerId: 1, likedById: 1 });
      expect(pets[500]).to.eql({ id: 501, name: 'pet 501', ownerId: null, likedById: 1 });
    });
  });
};
