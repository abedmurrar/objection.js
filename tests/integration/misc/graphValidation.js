const expect = require('expect.js');
const { Model, ValidationError } = require('../../../');

// Since 5.0, `insertGraph()` and `upsertGraph()` validate each model with the
// relations it has in the graph, like `insert()` validates its input.
module.exports = (session) => {
  describe('graph writes validate with the relations', () => {
    const knex = session.knex;
    let seenPets;
    let Owner;
    let Pet;

    before(async () => {
      await knex.schema.dropTableIfExists('gv_pet');
      await knex.schema.dropTableIfExists('gv_owner');
      await knex.schema.createTable('gv_owner', (table) => {
        table.increments('id').primary();
        table.string('name');
      });
      await knex.schema.createTable('gv_pet', (table) => {
        table.increments('id').primary();
        table.integer('ownerId');
        table.string('name');
      });
    });

    after(async () => {
      await knex.schema.dropTableIfExists('gv_pet');
      await knex.schema.dropTableIfExists('gv_owner');
    });

    beforeEach(async () => {
      seenPets = [];

      Pet = class Pet extends Model {
        static tableName = 'gv_pet';
      };

      Owner = class Owner extends Model {
        static tableName = 'gv_owner';

        static jsonSchema = {
          type: 'object',
          required: ['name', 'pets'],
          additionalProperties: false,
          properties: {
            id: { type: 'integer' },
            name: { type: 'string' },
            pets: { type: 'array', minItems: 2 },
          },
        };

        static relationMappings = () => ({
          pets: {
            relation: Model.HasManyRelation,
            modelClass: Pet,
            join: { from: 'gv_owner.id', to: 'gv_pet.ownerId' },
          },
        });

        $beforeValidate(schema, json, options) {
          seenPets.push(Array.isArray(json.pets) ? json.pets.length : json.pets);
          return schema;
        }
      };

      Owner.knex(knex);
      Pet.knex(knex);

      await knex('gv_pet').delete();
      await knex('gv_owner').delete();
    });

    it('insertGraph() should check a rule on a relation', async () => {
      const err = await Owner.query()
        .insertGraph({ name: 'Jennifer', pets: [{ name: 'Doggo' }] })
        .catch((err) => err);

      expect(err).to.be.a(ValidationError);
      // 4.x failed here too, but on `required`: it never saw the pets.
      expect(err.data.pets.map((it) => it.keyword)).to.eql(['minItems']);
      expect(await knex('gv_owner').count('* as n')).to.eql([{ n: 0 }]);
    });

    it('insertGraph() should pass a required relation that is given', async () => {
      const owner = await Owner.query().insertGraph({
        name: 'Jennifer',
        pets: [{ name: 'Doggo' }, { name: 'Cato' }],
      });

      // `$beforeValidate()` sees the relation, like in `insert()`.
      expect(seenPets).to.contain(2);
      // The model keeps its related models.
      expect(owner.pets).to.have.length(2);
      expect(owner.pets[0]).to.be.a(Pet);
      expect(owner.pets.every((pet) => pet.id > 0 && pet.ownerId === owner.id)).to.equal(true);
    });

    it('upsertGraph() should validate a patched model with its relations', async () => {
      const owner = await Owner.query().insertGraph({
        name: 'Jennifer',
        pets: [{ name: 'Doggo' }, { name: 'Cato' }],
      });

      // In a transaction, as an upsert deletes the missing pets before it
      // patches the owner.
      const err = await Owner.transaction((trx) =>
        Owner.query(trx).upsertGraph({
          id: owner.id,
          name: 'Brad',
          pets: [{ id: owner.pets[0].id }],
        }),
      ).catch((err) => err);

      expect(err).to.be.a(ValidationError);
      expect(Object.keys(err.data)).to.eql(['pets']);

      const upserted = await Owner.query().upsertGraph({
        id: owner.id,
        name: 'Brad',
        pets: [{ id: owner.pets[0].id }, { id: owner.pets[1].id, name: 'Kitty' }],
      });

      expect(upserted.name).to.equal('Brad');
      expect((await Owner.query().findById(owner.id)).name).to.equal('Brad');
      expect((await Pet.query().findById(owner.pets[1].id)).name).to.equal('Kitty');
    });

    it('$validate() of a model should see its relations', () => {
      const owner = Owner.fromJson(
        { name: 'Jennifer', pets: [{ name: 'Doggo' }, { name: 'Cato' }] },
        { skipValidation: true },
      );

      seenPets = [];
      owner.$validate();
      expect(seenPets).to.eql([2]);
      expect(owner.pets).to.have.length(2);
      expect(owner.pets[0]).to.be.a(Pet);
    });

    it('$validate() should keep the relations of the model when a validator replaces them', () => {
      class Toy extends Model {
        static tableName = 'gv_toy';
      }

      class ChangingOwner extends Owner {
        static jsonSchema = { type: 'object' };

        static relationMappings = () => ({
          ...Owner.relationMappings(),
          toys: {
            relation: Model.HasManyRelation,
            modelClass: Toy,
            join: { from: 'gv_owner.id', to: 'gv_toy.ownerId' },
          },
        });

        $beforeValidate(schema, json) {
          // Replaces a loaded relation. One that isn't loaded is copied to the
          // model, as before 5.0, like a schema default.
          json.pets = [];
          json.toys = [{ name: 'Ball' }];
          return schema;
        }
      }

      const owner = ChangingOwner.fromJson(
        { name: 'Jennifer', pets: [{ name: 'Doggo' }, { name: 'Cato' }] },
        { skipValidation: true },
      );
      const pets = owner.pets;

      owner.$validate();
      expect(owner.pets).to.equal(pets);
      expect(owner.pets).to.have.length(2);
      expect(owner.toys).to.eql([{ name: 'Ball' }]);
    });
  });
};
