const expect = require('expect.js');
const { Model } = require('../../../');

// The recursive upsertGraph() below a related model runs after the writes of
// the outer graph, and only saw its own graph. It removed rows that the outer
// graph had just placed. From the tests of ditojs/objection 90869e85.
module.exports = (session) => {
  describe('upsertGraph() below related models keeps the rows that the graph places', () => {
    const { knex } = session;

    class Pet extends Model {
      static get tableName() {
        return 'nested_kept_pet';
      }

      static get relationMappings() {
        return {
          siblings: {
            relation: Model.HasManyRelation,
            modelClass: Pet,
            join: { from: 'nested_kept_pet.ownerId', to: 'nested_kept_pet.ownerId' },
          },
        };
      }
    }

    class Person extends Model {
      static get tableName() {
        return 'nested_kept_person';
      }

      static get relationMappings() {
        return {
          parent: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'nested_kept_person.parentId', to: 'nested_kept_person.id' },
          },
          children: {
            relation: Model.HasManyRelation,
            modelClass: Person,
            join: { from: 'nested_kept_person.id', to: 'nested_kept_person.parentId' },
          },
          pets: {
            relation: Model.HasManyRelation,
            modelClass: Pet,
            join: { from: 'nested_kept_person.id', to: 'nested_kept_pet.ownerId' },
          },
          likedPets: {
            relation: Model.ManyToManyRelation,
            modelClass: Pet,
            join: {
              from: 'nested_kept_person.id',
              through: { from: 'nested_kept_like.personId', to: 'nested_kept_like.petId' },
              to: 'nested_kept_pet.id',
            },
          },
        };
      }
    }

    function dropTables() {
      return knex.schema
        .dropTableIfExists('nested_kept_like')
        .dropTableIfExists('nested_kept_pet')
        .dropTableIfExists('nested_kept_person');
    }

    before(async () => {
      await dropTables();
      await knex.schema
        .createTable('nested_kept_person', (table) => {
          table.increments('id');
          table.string('name');
          table.integer('parentId');
        })
        .createTable('nested_kept_pet', (table) => {
          table.increments('id');
          table.string('name');
          table.integer('ownerId').unsigned().references('nested_kept_person.id');
        })
        .createTable('nested_kept_like', (table) => {
          table.integer('personId').unsigned().references('nested_kept_person.id');
          table.integer('petId').unsigned().references('nested_kept_pet.id').onDelete('CASCADE');
        });
    });

    beforeEach(async () => {
      await knex('nested_kept_like').delete();
      await knex('nested_kept_pet').delete();
      await knex('nested_kept_person').delete();
      await knex('nested_kept_person').insert([
        { id: 1, name: 'p1' },
        { id: 2, name: 'p2' },
        { id: 3, name: 'p3' },
      ]);
      await knex('nested_kept_pet').insert([
        { id: 10, name: 'a', ownerId: 1 },
        { id: 11, name: 'b', ownerId: 2 },
        { id: 12, name: 'c', ownerId: 1 },
      ]);

      // The rows above have their ids, which don't move the sequences.
      if (session.isPostgres()) {
        for (const table of ['nested_kept_person', 'nested_kept_pet']) {
          await knex.raw(`select setval('"${table}_id_seq"', 1000)`);
        }
      }
    });

    after(dropTables);

    function selectPets() {
      return knex('nested_kept_pet').select('id', 'name', 'ownerId').orderBy('id');
    }

    // Pet 10 moves to the new person, whose pets also list the new pet. The
    // siblings of pet 10 leave out the new pet, which was deleted.
    it('should keep a new row that the siblings of a moved row leave out', async () => {
      const person = await Person.query(knex).upsertGraph(
        { name: 'new', pets: [{ id: 10, siblings: [{ id: 10 }] }, { name: 'd' }] },
        { relate: true },
      );

      expect(await selectPets()).to.eql([
        { id: 10, name: 'a', ownerId: person.id },
        { id: 11, name: 'b', ownerId: 2 },
        { id: 12, name: 'c', ownerId: 1 },
        { id: person.pets[1].id, name: 'd', ownerId: person.id },
      ]);
    });

    // Person 2 likes pet 11 in its own place, and a new pet where it moves to
    // person 3. The place below person 3 leaves out pet 11, which was deleted.
    it('should keep a many-to-many row that another place relates to the same owner', async () => {
      await Person.query(knex).upsertGraph(
        [
          { id: 2, likedPets: [{ id: 11 }] },
          { id: 3, children: [{ id: 2, likedPets: [{ name: 'new' }] }] },
        ],
        { relate: true },
      );

      const [newPet] = await knex('nested_kept_pet').where('name', 'new');

      expect(
        await knex('nested_kept_like').where('personId', 2).orderBy('petId').pluck('petId'),
      ).to.eql([11, newPet.id]);
      expect(await knex('nested_kept_pet').where('id', 11)).to.have.length(1);
    });

    // Pet 20 doesn't exist: the liked pets insert it, and the pets relate it
    // once it's inserted.
    it('should relate a row that another place inserts', async () => {
      await Person.query(knex).upsertGraph(
        { id: 3, pets: [{ id: 20 }], likedPets: [{ id: 20, name: 'x' }] },
        { relate: true, insertMissing: ['likedPets'], noDelete: true },
      );

      expect((await selectPets()).find((pet) => pet.id === 20)).to.eql({
        id: 20,
        name: 'x',
        ownerId: 3,
      });
      expect(await knex('nested_kept_like').where('personId', 3).pluck('petId')).to.eql([20]);
    });

    // Both places insert missing rows: the first inserts pet 20, and the second
    // relates it, instead of inserting it again.
    it('should insert a row that two places insert once', async () => {
      await Person.query(knex).upsertGraph(
        { id: 3, pets: [{ id: 20, name: 'x' }], likedPets: [{ id: 20 }] },
        { relate: true, insertMissing: true, noDelete: true },
      );

      expect((await selectPets()).find((pet) => pet.id === 20)).to.eql({
        id: 20,
        name: 'x',
        ownerId: 3,
      });
      expect(await knex('nested_kept_like').where('personId', 3).pluck('petId')).to.eql([20]);
    });

    // The siblings of pet 10, which the new person's pets relate, leave out pet
    // 20, which its pets relate through the same key and its liked pets insert.
    it('should keep a row that one place inserts and another relates through the key of the siblings', async () => {
      const person = await Person.query(knex).upsertGraph(
        {
          name: 'new',
          pets: [{ id: 10, siblings: [{ id: 10 }] }, { id: 20 }],
          likedPets: [{ id: 20, name: 'x' }],
        },
        { relate: true, insertMissing: ['likedPets'] },
      );

      expect((await selectPets()).filter((pet) => [10, 20].includes(pet.id))).to.eql([
        { id: 10, name: 'a', ownerId: person.id },
        { id: 20, name: 'x', ownerId: person.id },
      ]);
    });

    // Person 2 names person 1 as its parent, whose children leave it out.
    it('should keep a row under the parent that it names and whose children leave it out', async () => {
      await knex('nested_kept_person').where('id', 2).update({ parentId: 1 });

      await Person.query(knex).upsertGraph(
        { id: 2, parent: { id: 1, children: [] } },
        { relate: true, unrelate: true },
      );

      expect(await knex('nested_kept_person').where('id', 2).first('parentId')).to.eql({
        parentId: 1,
      });
    });

    // A row that the nested graph leaves out, and no other place keeps, is
    // still removed.
    it('should delete a row that only the place below the related model leaves out', async () => {
      await Person.query(knex).upsertGraph(
        { id: 3, children: [{ id: 2, pets: [] }] },
        { relate: true },
      );

      expect((await selectPets()).map((pet) => pet.id)).to.eql([10, 12]);
    });
  });
};
