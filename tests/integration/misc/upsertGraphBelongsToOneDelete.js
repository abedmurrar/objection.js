const expect = require('expect.js');
const { Model, DBError, ValidationError } = require('../../../');

// upsertGraph() replacing or removing the row of a BelongsToOneRelation
// (dito #212 and #261). From ditojs/objection 7b723df6, 293de565, 332642f0,
// 53bd6169, 44d91995 and 9608b7fa.
module.exports = (session) => {
  describe('upsertGraph() deleting the row of a BelongsToOneRelation', () => {
    const knex = session.knex;

    class Pet extends Model {
      static get tableName() {
        return 'bt1_delete_pet';
      }
    }

    class Owner extends Model {
      static get tableName() {
        return 'bt1_delete_owner';
      }

      static get relationMappings() {
        return {
          pet: {
            relation: Model.BelongsToOneRelation,
            modelClass: Pet,
            join: { from: 'bt1_delete_owner.petId', to: 'bt1_delete_pet.id' },
          },
        };
      }
    }

    function createTables(createPetId) {
      return knex.schema
        .dropTableIfExists('bt1_delete_owner')
        .dropTableIfExists('bt1_delete_pet')
        .createTable('bt1_delete_pet', (table) => {
          table.integer('id').primary();
        })
        .createTable('bt1_delete_owner', (table) => {
          table.integer('id').primary();
          createPetId(table);
        });
    }

    const owners = () => knex('bt1_delete_owner').orderBy('id');
    const pets = () => knex('bt1_delete_pet').orderBy('id');

    // Replacing the row first points the owner to the new row and then
    // deletes the old one, so it works with every foreign key.
    function itShouldReplaceTheRow() {
      it('should point the owner to an inserted row and delete the old one', async () => {
        await Owner.query(knex).upsertGraph({ id: 1, pet: { id: 2 } }, { insertMissing: true });

        expect(await owners()).to.eql([{ id: 1, petId: 2 }]);
        expect(await pets()).to.eql([{ id: 2 }]);
      });

      it('should point the owner to a related row and delete the old one', async () => {
        await knex('bt1_delete_pet').insert({ id: 2 });
        await Owner.query(knex).upsertGraph({ id: 1, pet: { id: 2 } }, { relate: true });

        expect(await owners()).to.eql([{ id: 1, petId: 2 }]);
        expect(await pets()).to.eql([{ id: 2 }]);
      });

      it('should keep the row when noInsert skips the replacement', async () => {
        await Owner.query(knex).upsertGraph(
          { id: 1, pet: {} },
          { noInsert: ['pet'], strict: false },
        );

        expect(await owners()).to.eql([{ id: 1, petId: 1 }]);
        expect(await pets()).to.eql([{ id: 1 }]);
      });

      it('should keep the row when noRelate skips the replacement', async () => {
        await knex('bt1_delete_pet').insert({ id: 2 });
        await Owner.query(knex).upsertGraph(
          { id: 1, pet: { id: 2 } },
          { relate: true, noRelate: ['pet'], strict: false },
        );

        expect(await owners()).to.eql([{ id: 1, petId: 1 }]);
        expect((await pets()).map((it) => it.id)).to.eql([1, 2]);
      });
    }

    // Removing the row sets the owner's reference to null before deleting the
    // row, like `unrelate()`.
    function itShouldRemoveTheReferenceBeforeTheRow() {
      it('should set the reference to null before deleting the row', async () => {
        await Owner.query(knex).upsertGraph({ id: 1, pet: null });

        expect(await owners()).to.eql([{ id: 1, petId: null }]);
        expect(await pets()).to.eql([]);
      });

      it("should validate the owner's reference and keep the row", async () => {
        class ValidatedOwner extends Owner {
          static get jsonSchema() {
            return {
              type: 'object',
              properties: {
                petId: { type: 'integer' },
              },
            };
          }
        }

        const error = await ValidatedOwner.query(knex)
          .upsertGraph({ id: 1, pet: null })
          .catch((err) => err);

        expect(error).to.be.a(ValidationError);
        expect(await owners()).to.eql([{ id: 1, petId: 1 }]);
        expect(await pets()).to.eql([{ id: 1 }]);
      });
    }

    beforeEach(async () => {
      await knex('bt1_delete_pet').insert({ id: 1 });
      await knex('bt1_delete_owner').insert({ id: 1, petId: 1 });
    });

    afterEach(async () => {
      await knex('bt1_delete_owner').delete();
      await knex('bt1_delete_pet').delete();
    });

    after(() => {
      return knex.schema.dropTableIfExists('bt1_delete_owner').dropTableIfExists('bt1_delete_pet');
    });

    describe('with ON DELETE SET NULL', () => {
      before(() => {
        return createTables((table) => {
          table.integer('petId').references('bt1_delete_pet.id').onDelete('SET NULL');
        });
      });

      itShouldReplaceTheRow();
      itShouldRemoveTheReferenceBeforeTheRow();
    });

    describe('with ON DELETE CASCADE', () => {
      before(() => {
        return createTables((table) => {
          table.integer('petId').references('bt1_delete_pet.id').onDelete('CASCADE');
        });
      });

      itShouldReplaceTheRow();
      itShouldRemoveTheReferenceBeforeTheRow();
    });

    describe('with a NOT NULL reference and ON DELETE CASCADE', () => {
      before(() => {
        return createTables((table) => {
          table.integer('petId').notNullable().references('bt1_delete_pet.id').onDelete('CASCADE');
        });
      });

      it('should fail to set the reference to null and keep the rows', async () => {
        const error = await Owner.query(knex)
          .upsertGraph({ id: 1, pet: null })
          .catch((err) => err);

        expect(error).to.be.a(DBError);
        expect(await owners()).to.eql([{ id: 1, petId: 1 }]);
        expect(await pets()).to.eql([{ id: 1 }]);
      });

      itShouldReplaceTheRow();
    });

    describe('with a reference without ON DELETE action', () => {
      before(() => {
        return createTables((table) => {
          table.integer('petId').references('bt1_delete_pet.id');
        });
      });

      itShouldReplaceTheRow();
      itShouldRemoveTheReferenceBeforeTheRow();
    });
  });
};
