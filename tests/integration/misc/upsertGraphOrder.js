const expect = require('expect.js');
const { Model, UniqueViolationError } = require('../../../');

// The order of the writes of upsertGraph() (#214). From ditojs/objection
// 058ab709.
module.exports = (session) => {
  describe('upsertGraph() order of the writes (#214)', () => {
    const { knex } = session;

    class Node extends Model {
      static get tableName() {
        return 'graph_order_node';
      }

      static get relationMappings() {
        return {
          children: {
            relation: Model.HasManyRelation,
            modelClass: Node,
            join: { from: 'graph_order_node.id', to: 'graph_order_node.parentId' },
          },
        };
      }
    }

    class Pet extends Model {
      static get tableName() {
        return 'graph_order_pet';
      }

      static get relationMappings() {
        return {
          owner: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'graph_order_pet.ownerId', to: 'graph_order_person.id' },
          },
          siblings: {
            relation: Model.HasManyRelation,
            modelClass: Pet,
            join: { from: 'graph_order_pet.ownerId', to: 'graph_order_pet.ownerId' },
          },
          fans: {
            relation: Model.HasManyRelation,
            modelClass: Person,
            join: { from: 'graph_order_pet.id', to: 'graph_order_person.favoritePetId' },
          },
        };
      }
    }

    class Person extends Model {
      static get tableName() {
        return 'graph_order_person';
      }

      static get relationMappings() {
        return {
          pets: {
            relation: Model.HasManyRelation,
            modelClass: Pet,
            join: { from: 'graph_order_person.id', to: 'graph_order_pet.ownerId' },
          },
          onePet: {
            relation: Model.HasOneRelation,
            modelClass: Pet,
            join: { from: 'graph_order_person.id', to: 'graph_order_pet.ownerId' },
          },
          favoritePet: {
            relation: Model.BelongsToOneRelation,
            modelClass: Pet,
            join: { from: 'graph_order_person.favoritePetId', to: 'graph_order_pet.id' },
          },
        };
      }
    }

    class Org extends Model {
      static get tableName() {
        return 'graph_order_org';
      }

      static get relationMappings() {
        return {
          people: {
            relation: Model.HasManyRelation,
            modelClass: Person,
            join: { from: 'graph_order_org.id', to: 'graph_order_person.orgId' },
          },
        };
      }
    }

    const tableNames = [
      'graph_order_node',
      'graph_order_pet',
      'graph_order_person',
      'graph_order_org',
    ];

    function dropTables() {
      return tableNames.reduce((schema, name) => schema.dropTableIfExists(name), knex.schema);
    }

    // `nodeOnDelete` is the action of the tree's foreign key, null for none.
    async function createTables({
      nodeOnDelete = null,
      uniqueOwner = false,
      uniqueName = false,
      requiredOwner = false,
    } = {}) {
      await dropTables();
      await knex.schema
        .createTable('graph_order_node', (table) => {
          table.integer('id').primary();
          const parentId = table.integer('parentId').references('graph_order_node.id');
          if (nodeOnDelete) {
            parentId.onDelete(nodeOnDelete);
          }
        })
        .createTable('graph_order_org', (table) => {
          table.integer('id').primary();
        })
        .createTable('graph_order_person', (table) => {
          table.integer('id').primary();
          table.integer('orgId').references('graph_order_org.id').onDelete('CASCADE');
          table.integer('favoritePetId');
        })
        .createTable('graph_order_pet', (table) => {
          table.integer('id').primary();
          table.string('name');
          const ownerId = table
            .integer('ownerId')
            .references('graph_order_person.id')
            .onDelete('CASCADE');
          if (requiredOwner) {
            ownerId.notNullable();
          }
          if (uniqueOwner) {
            table.unique(['ownerId']);
          }
          if (uniqueName) {
            table.unique(['ownerId', 'name']);
          }
        });
    }

    async function insertPeople(pets) {
      await knex('graph_order_org').insert({ id: 1 });
      await knex('graph_order_person').insert([
        { id: 1, orgId: 1 },
        { id: 2, orgId: 1 },
      ]);
      await knex('graph_order_pet').insert(pets);
    }

    function selectNodes() {
      return knex('graph_order_node').orderBy('id');
    }

    function selectPets() {
      return knex('graph_order_pet').orderBy('id');
    }

    before(() => {
      for (const modelClass of [Node, Pet, Person, Org]) {
        modelClass.knex(knex);
      }
    });

    after(dropTables);

    for (const onDelete of [null, 'CASCADE', 'SET NULL']) {
      describe(`tree with ${onDelete ?? 'no action'} on delete`, () => {
        it('should keep a row that moves up from below a deleted row', async () => {
          await createTables({ nodeOnDelete: onDelete });
          await knex('graph_order_node').insert([
            { id: 1, parentId: null },
            { id: 2, parentId: 1 },
            { id: 3, parentId: 2 },
          ]);

          await Node.query().upsertGraph({ id: 1, children: [{ id: 3 }] }, { relate: true });

          expect(await selectNodes()).to.eql([
            { id: 1, parentId: null },
            { id: 3, parentId: 1 },
          ]);
        });

        it('should keep a row that moves to a sibling of its deleted parent', async () => {
          await createTables({ nodeOnDelete: onDelete });
          await knex('graph_order_node').insert([
            { id: 1, parentId: null },
            { id: 2, parentId: 1 },
            { id: 3, parentId: 2 },
            { id: 4, parentId: 1 },
          ]);

          await Node.query().upsertGraph(
            { id: 1, children: [{ id: 4, children: [{ id: 3 }] }] },
            { relate: true },
          );

          expect(await selectNodes()).to.eql([
            { id: 1, parentId: null },
            { id: 3, parentId: 4 },
            { id: 4, parentId: 1 },
          ]);
        });
      });
    }

    // Pet 10's new owner is person 2. Its siblings move there first, before the
    // removed fan, person 3, and the replaced owner, person 1, cascade to
    // their pets: they read pet 10's key from its owner relate, which writes it
    // later.
    it('should relate siblings by the key that a BelongsToOne relate of their owner writes', async () => {
      await createTables();
      await knex('graph_order_org').insert({ id: 1 });
      await knex('graph_order_person').insert([
        { id: 1, orgId: 1 },
        { id: 2, orgId: 1 },
        { id: 3, orgId: 1, favoritePetId: 10 },
      ]);
      await knex('graph_order_pet').insert([
        { id: 10, name: 'a', ownerId: 1 },
        { id: 11, name: 'b', ownerId: 3 },
      ]);

      await Pet.query().upsertGraph(
        { id: 10, owner: { id: 2 }, fans: [], siblings: [{ id: 10 }, { id: 11 }] },
        { relate: true },
      );

      expect((await selectPets()).map(({ id, ownerId }) => ({ id, ownerId }))).to.eql([
        { id: 10, ownerId: 2 },
        { id: 11, ownerId: 2 },
      ]);
    });

    it('should relate a row that lists itself in its own relation', async () => {
      await createTables();
      await knex('graph_order_node').insert([{ id: 1 }, { id: 2 }]);

      await Node.query().upsertGraph(
        [
          { id: 1, children: [{ id: 1 }] },
          { id: 2, children: [{ id: 2 }] },
        ],
        { relate: true },
      );

      expect(await selectNodes()).to.eql([
        { id: 1, parentId: 1 },
        { id: 2, parentId: 2 },
      ]);
    });

    // Pet 11 stays among the siblings of pet 10, which moves to another owner
    // by its BelongsToOneRelation. Pet 11 kept person 1, which the move
    // replaces, so the delete of person 1 cascaded to it.
    describe('siblings that stay with a row that moves to another owner', () => {
      async function upsertAndSelect(graph, options) {
        await createTables();
        await insertPeople([
          { id: 10, name: 'a', ownerId: 1 },
          { id: 11, name: 'b', ownerId: 1 },
        ]);

        await Pet.query().upsertGraph(graph, { relate: true, ...options });
        return (await selectPets()).map(({ id, ownerId }) => ({ id, ownerId }));
      }

      it('should move them to an existing owner', async () => {
        expect(
          await upsertAndSelect({ id: 10, owner: { id: 2 }, siblings: [{ id: 10 }, { id: 11 }] }),
        ).to.eql([
          { id: 10, ownerId: 2 },
          { id: 11, ownerId: 2 },
        ]);
      });

      it('should move them to an owner that the graph inserts', async () => {
        expect(
          await upsertAndSelect(
            { id: 10, owner: { id: 3 }, siblings: [{ id: 10 }, { id: 11 }] },
            { insertMissing: true },
          ),
        ).to.eql([
          { id: 10, ownerId: 3 },
          { id: 11, ownerId: 3 },
        ]);
      });

      const placeWithOwner = () => ({ id: 10, owner: { id: 2 } });
      const placeWithSiblings = () => ({ id: 10, siblings: [{ id: 10 }, { id: 11 }] });

      const placeWithNewOwner = () => ({ id: 10, owner: { id: 3 } });

      for (const [name, roots] of [
        ['after', () => [placeWithNewOwner(), placeWithSiblings()]],
        ['before', () => [placeWithSiblings(), placeWithNewOwner()]],
      ]) {
        it(`should move them to an inserted owner when they are listed in another place of the row, ${name} the move`, async () => {
          expect(await upsertAndSelect(roots(), { insertMissing: true })).to.eql([
            { id: 10, ownerId: 3 },
            { id: 11, ownerId: 3 },
          ]);
        });
      }

      // `noUpdate` doesn't patch the rows, but a relate still moves the row,
      // and the rows it keeps move with it.
      it('should move them with noUpdate', async () => {
        expect(
          await upsertAndSelect(
            { id: 10, owner: { id: 2 }, siblings: [{ id: 10 }, { id: 11 }] },
            { noUpdate: true },
          ),
        ).to.eql([
          { id: 10, ownerId: 2 },
          { id: 11, ownerId: 2 },
        ]);
      });

      it("should keep them with the row's owner when noUpdate doesn't write its new key", async () => {
        expect(
          await upsertAndSelect(
            { id: 10, ownerId: 2, siblings: [{ id: 10 }, { id: 11 }] },
            { noUpdate: true },
          ),
        ).to.eql([
          { id: 10, ownerId: 1 },
          { id: 11, ownerId: 1 },
        ]);
      });

      for (const [name, roots] of [
        ['after', () => [placeWithOwner(), placeWithSiblings()]],
        ['before', () => [placeWithSiblings(), placeWithOwner()]],
      ]) {
        it(`should move them when they are listed in another place of the row, ${name} the move`, async () => {
          expect(await upsertAndSelect(roots())).to.eql([
            { id: 10, ownerId: 2 },
            { id: 11, ownerId: 2 },
          ]);
        });
      }
    });

    it('should keep a row that moves out of a deleted branch of another table', async () => {
      await createTables();
      await insertPeople([
        { id: 1, name: 'a', ownerId: 1 },
        { id: 2, name: 'b', ownerId: 2 },
      ]);

      await Org.query().upsertGraph(
        { id: 1, people: [{ id: 1, pets: [{ id: 1 }, { id: 2 }] }] },
        { relate: true },
      );

      expect(await knex('graph_order_person')).to.eql([{ id: 1, orgId: 1, favoritePetId: null }]);
      expect(await selectPets()).to.eql([
        { id: 1, name: 'a', ownerId: 1 },
        { id: 2, name: 'b', ownerId: 1 },
      ]);
    });

    it('should keep a row that moves into an empty HasOneRelation from a deleted branch', async () => {
      await createTables();
      await insertPeople([{ id: 2, name: 'b', ownerId: 2 }]);

      await Org.query().upsertGraph(
        { id: 1, people: [{ id: 1, onePet: { id: 2 } }] },
        { relate: true },
      );

      expect(await selectPets()).to.eql([{ id: 2, name: 'b', ownerId: 1 }]);
    });

    // The ids of `#ref` models may come from the inserts, so they're related after.
    it('should relate #ref models after the inserts', async () => {
      await createTables();
      await knex('graph_order_person').insert({ id: 1 });

      await Person.query().upsertGraph(
        { id: 1, favoritePet: { '#id': 'x', id: 3, name: 'c' }, pets: [{ '#ref': 'x' }] },
        { relate: true, insertMissing: true, allowRefs: true },
      );

      expect(await knex('graph_order_person')).to.eql([{ id: 1, orgId: null, favoritePetId: 3 }]);
      expect(await selectPets().select('id', 'name')).to.eql([{ id: 3, name: 'c' }]);
    });

    describe('unique foreign key of a HasOneRelation', () => {
      it('should delete the current row before inserting its replacement', async () => {
        await createTables({ uniqueOwner: true });
        await insertPeople([{ id: 1, name: 'a', ownerId: 1 }]);

        await Person.query().upsertGraph(
          { id: 1, onePet: { id: 3, name: 'c' } },
          { insertMissing: true },
        );

        expect(await selectPets()).to.eql([{ id: 3, name: 'c', ownerId: 1 }]);
      });

      it('should delete the current row before relating its replacement', async () => {
        await createTables({ uniqueOwner: true });
        await insertPeople([
          { id: 1, name: 'a', ownerId: 1 },
          { id: 2, name: 'b', ownerId: 2 },
        ]);

        await Person.query().upsertGraph({ id: 1, onePet: { id: 2 } }, { relate: true });

        expect(await selectPets()).to.eql([{ id: 2, name: 'b', ownerId: 1 }]);
      });

      // From the tests of ditojs/objection 90869e85.
      it('should move the current row to another owner before relating its replacement', async () => {
        await createTables({ uniqueOwner: true });
        await insertPeople([
          { id: 1, name: 'a', ownerId: 1 },
          { id: 2, name: 'b', ownerId: null },
        ]);

        await Person.query().upsertGraph(
          [
            { id: 1, onePet: { id: 2 } },
            { id: 2, onePet: { id: 1 } },
          ],
          { relate: true },
        );

        expect(await selectPets()).to.eql([
          { id: 1, name: 'a', ownerId: 2 },
          { id: 2, name: 'b', ownerId: 1 },
        ]);
      });

      it('should move the current row to a new owner before relating its replacement', async () => {
        await createTables({ uniqueOwner: true });
        await insertPeople([
          { id: 1, name: 'a', ownerId: 1 },
          { id: 2, name: 'b', ownerId: 2 },
        ]);

        await Person.query().upsertGraph(
          [
            { id: 1, onePet: { id: 2 } },
            { id: 3, onePet: { id: 1 } },
          ],
          { relate: true, insertMissing: true },
        );

        expect(await selectPets()).to.eql([
          { id: 1, name: 'a', ownerId: 3 },
          { id: 2, name: 'b', ownerId: 1 },
        ]);
      });

      // With `unrelate`, the rows leave their slots first by clearing their
      // keys, and then take the slots of each other.
      it('should swap the rows of two slots with unrelate', async () => {
        await createTables({ uniqueOwner: true });
        await insertPeople([
          { id: 1, name: 'a', ownerId: 1 },
          { id: 2, name: 'b', ownerId: 2 },
        ]);

        await Person.query().upsertGraph(
          [
            { id: 1, onePet: { id: 2 } },
            { id: 2, onePet: { id: 1 } },
          ],
          { relate: true, unrelate: true },
        );

        expect(await selectPets()).to.eql([
          { id: 1, name: 'a', ownerId: 2 },
          { id: 2, name: 'b', ownerId: 1 },
        ]);
      });

      // The keys are cleared without validation, as the rows' own writes give
      // them new keys right after (dito 90869e85).
      it('should swap the rows of two slots whose keys the schema requires', async () => {
        class TypedPet extends Pet {
          static get jsonSchema() {
            return {
              type: 'object',
              properties: { id: { type: 'integer' }, ownerId: { type: 'integer' } },
            };
          }
        }

        class TypedPerson extends Person {
          static get relationMappings() {
            return {
              onePet: {
                relation: Model.HasOneRelation,
                modelClass: TypedPet,
                join: { from: 'graph_order_person.id', to: 'graph_order_pet.ownerId' },
              },
            };
          }
        }

        await createTables({ uniqueOwner: true });
        await insertPeople([
          { id: 1, name: 'a', ownerId: 1 },
          { id: 2, name: 'b', ownerId: 2 },
        ]);

        await TypedPerson.query().upsertGraph(
          [
            { id: 1, onePet: { id: 2 } },
            { id: 2, onePet: { id: 1 } },
          ],
          { relate: true, unrelate: true },
        );

        expect(await selectPets()).to.eql([
          { id: 1, name: 'a', ownerId: 2 },
          { id: 2, name: 'b', ownerId: 1 },
        ]);
      });

      // Keys that the database requires aren't cleared, and the rows move with
      // their own writes, which works where the keys aren't unique.
      it('should swap the rows of two slots whose keys the database requires', async () => {
        await createTables({ requiredOwner: true });
        await insertPeople([
          { id: 1, name: 'a', ownerId: 1 },
          { id: 2, name: 'b', ownerId: 2 },
        ]);
        await knex('graph_order_org').insert({ id: 2 });

        await Org.query().upsertGraph(
          [
            { id: 1, people: [{ id: 1, onePet: { id: 2 } }] },
            { id: 2, people: [{ id: 2, onePet: { id: 1 } }] },
          ],
          { relate: true, unrelate: true },
        );

        expect(await selectPets()).to.eql([
          { id: 1, name: 'a', ownerId: 2 },
          { id: 2, name: 'b', ownerId: 1 },
        ]);
      });

      // A known limit: keys that are both unique and required can't be swapped
      // without a free value to move through. In a transaction, as the two
      // updates are sent at once: on two connections of the pool, postgres
      // can end them with a deadlock instead of the unique violation.
      it('should fail to swap the rows of two slots whose keys are unique and required', async () => {
        await createTables({ uniqueOwner: true, requiredOwner: true });
        await insertPeople([
          { id: 1, name: 'a', ownerId: 1 },
          { id: 2, name: 'b', ownerId: 2 },
        ]);

        const error = await Person.transaction((trx) =>
          Person.query(trx).upsertGraph(
            [
              { id: 1, onePet: { id: 2 } },
              { id: 2, onePet: { id: 1 } },
            ],
            { relate: true, unrelate: true },
          ),
        ).catch((err) => err);

        expect(error).to.be.a(UniqueViolationError);
      });

      // The move of pet 1 waits for the insert of person 3, so the insert of
      // pet 3 into pet 1's slot waits for the move (dito 90869e85).
      for (const [title, people, pets, expectedPets] of [
        [
          'should insert a row into a slot after its current row moves to a new owner',
          [
            { id: 1, onePet: { id: 3, name: 'c' } },
            { id: 3, onePet: { id: 1 } },
          ],
          [{ id: 1, name: 'a', ownerId: 1 }],
          [
            { id: 1, name: 'a', ownerId: 3 },
            { id: 3, name: 'c', ownerId: 1 },
          ],
        ],
        [
          'should insert a row into a slot after a chain of rows moves to a new owner',
          [
            { id: 1, onePet: { id: 3, name: 'c' } },
            { id: 2, onePet: { id: 1 } },
            { id: 3, onePet: { id: 2 } },
          ],
          [
            { id: 1, name: 'a', ownerId: 1 },
            { id: 2, name: 'b', ownerId: 2 },
          ],
          [
            { id: 1, name: 'a', ownerId: 2 },
            { id: 2, name: 'b', ownerId: 3 },
            { id: 3, name: 'c', ownerId: 1 },
          ],
        ],
      ]) {
        it(title, async () => {
          for (const reversed of [false, true]) {
            await createTables({ uniqueOwner: true });
            await insertPeople(pets);

            await Person.query().upsertGraph(reversed ? [...people].reverse() : people, {
              relate: true,
              insertMissing: true,
            });

            expect(await selectPets()).to.eql(expectedPets);
          }
        });
      }

      // Person 2 relates the new pet 3 as its favorite, a patch that reads it
      // before a late insert, so it's inserted with the others, as before, and
      // the slot is still taken. dito's write scheduler orders this one.
      it('should keep the order of the inserts when a patch reads the row that goes into a slot', async () => {
        await createTables({ uniqueOwner: true });
        await insertPeople([{ id: 1, name: 'a', ownerId: 1 }]);

        const error = await Person.query()
          .upsertGraph(
            [
              { id: 1, onePet: { id: 3, name: 'c', '#id': 'c' } },
              { id: 2, favoritePet: { '#ref': 'c' } },
              { id: 3, onePet: { id: 1 } },
            ],
            { relate: true, insertMissing: true, allowRefs: true },
          )
          .catch((err) => err);

        expect(error).to.be.a(UniqueViolationError);
      });

      // Pet 1 moves to the new person 3, a patch after the inserts, so the new
      // pet 3 waits for it to go into person 1's slot. Person 3 is a fan of
      // pet 3: its insert reads pet 3's id.
      it('should insert a row into a slot whose row moves to a new row that reads the new row', async () => {
        await createTables({ uniqueOwner: true });
        await insertPeople([{ id: 1, name: 'a', ownerId: 1 }]);

        await Person.query().upsertGraph(
          [
            { id: 1, onePet: { '#id': 'c', id: 3, name: 'c', fans: [{ '#ref': 'p' }] } },
            { '#id': 'p', id: 3, onePet: { id: 1 } },
          ],
          { relate: true, insertMissing: true, allowRefs: true },
        );

        expect(await selectPets()).to.eql([
          { id: 1, name: 'a', ownerId: 3 },
          { id: 3, name: 'c', ownerId: 1 },
        ]);
        const person = await knex('graph_order_person').where('id', 3).first();
        expect(person.favoritePetId).to.equal(3);
      });

      // Pet 1 moves to person 2, which moves to org 2 first. Rows below a
      // related row are written by a nested upsert, after the other writes, so
      // the new pet 3 goes into person 1's slot after it (dito #398).
      for (const [title, people1, people2, expectedPets] of [
        [
          'should insert a row into a slot whose row moves below a moved row',
          [{ id: 1, onePet: { id: 3, name: 'c' } }],
          [{ id: 2, onePet: { id: 1 } }],
          [
            { id: 1, ownerId: 2 },
            { id: 3, ownerId: 1 },
          ],
        ],
        [
          'should insert a row into a slot whose row moves below a moved row, next to a new owner',
          [{ id: 1, onePet: { id: 3, name: 'c' } }],
          [
            { id: 2, onePet: { id: 1 } },
            { id: 3, onePet: { id: 2 } },
          ],
          [
            { id: 1, ownerId: 2 },
            { id: 2, ownerId: 3 },
            { id: 3, ownerId: 1 },
          ],
        ],
      ]) {
        it(title, async () => {
          await createTables({ uniqueOwner: true });
          await insertPeople([
            { id: 1, name: 'a', ownerId: 1 },
            { id: 2, name: 'b', ownerId: 2 },
          ]);
          await knex('graph_order_org').insert({ id: 2 });

          await Org.query().upsertGraph(
            [
              { id: 1, people: people1 },
              { id: 2, people: people2 },
            ],
            { relate: true, insertMissing: true },
          );

          const pets = await knex('graph_order_pet').select('id', 'ownerId').orderBy('id');
          expect(pets.filter((pet) => pet.ownerId !== null)).to.eql(expectedPets);
        });
      }
    });

    describe('unique key with the foreign key of a HasManyRelation', () => {
      it('should delete a row before inserting a row with its key', async () => {
        await createTables({ uniqueName: true });
        await insertPeople([{ id: 1, name: 'a', ownerId: 1 }]);

        await Person.query().upsertGraph(
          { id: 1, pets: [{ id: 3, name: 'a' }] },
          { insertMissing: true },
        );

        expect(await selectPets()).to.eql([{ id: 3, name: 'a', ownerId: 1 }]);
      });

      it('should delete a row before patching a kept row to its key', async () => {
        await createTables({ uniqueName: true });
        await insertPeople([
          { id: 1, name: 'a', ownerId: 1 },
          { id: 3, name: 'c', ownerId: 1 },
        ]);

        await Person.query().upsertGraph({ id: 1, pets: [{ id: 3, name: 'a' }] });

        expect(await selectPets()).to.eql([{ id: 3, name: 'a', ownerId: 1 }]);
      });

      // Relates to existing owners run before the deletes, and objection
      // doesn't know the unique keys to order them otherwise.
      it('should fail to relate a row with the key of a row that it deletes', async () => {
        await createTables({ uniqueName: true });
        await insertPeople([
          { id: 1, name: 'a', ownerId: 1 },
          { id: 2, name: 'b', ownerId: 2 },
          { id: 3, name: 'b', ownerId: 1 },
        ]);

        const error = await Person.query()
          .upsertGraph({ id: 1, pets: [{ id: 1 }, { id: 2 }] }, { relate: true })
          .catch((err) => err);

        expect(error).to.be.a(UniqueViolationError);

        expect(await selectPets()).to.eql([
          { id: 1, name: 'a', ownerId: 1 },
          { id: 2, name: 'b', ownerId: 2 },
          { id: 3, name: 'b', ownerId: 1 },
        ]);
      });
    });

    // Person 2 relates pet 1, which writes 2 to its `ownerId`. The `siblings`
    // of pet 1, in its place as person 1's favorite pet, relate by that key,
    // so pet 3 must get 2, not the 1 that pet 1 has until the move.
    describe('a key that the relate of another place writes', () => {
      async function insertFavoritePet() {
        await createTables();
        await insertPeople([
          { id: 1, ownerId: 1 },
          { id: 3, ownerId: null },
        ]);
        await knex('graph_order_person').where('id', 1).update({ favoritePetId: 1 });
      }

      const placeWithSelf = { id: 1, favoritePet: { id: 1, siblings: [{ id: 1 }, { id: 3 }] } };
      const placeWithoutSelf = { id: 1, favoritePet: { id: 1, siblings: [{ id: 3 }] } };
      const move = { id: 2, pets: [{ id: 1 }] };

      for (const [name, roots] of [
        ['a row that lists itself among its siblings', [placeWithSelf, move]],
        ['a row that lists itself among its siblings, after the move', [move, placeWithSelf]],
        ['a row that leaves itself out of its siblings', [placeWithoutSelf, move]],
      ]) {
        it(`should relate the siblings of ${name} to the owner it moves to`, async () => {
          await insertFavoritePet();

          await Person.query().upsertGraph(roots, { relate: true });

          expect(await selectPets()).to.eql([
            { id: 1, name: null, ownerId: 2 },
            { id: 3, name: null, ownerId: 2 },
          ]);
        });
      }

      it('should relate the siblings of a row to the owner that a HasOneRelation moves it to', async () => {
        await insertFavoritePet();

        await Person.query().upsertGraph([placeWithSelf, { id: 2, onePet: { id: 1 } }], {
          relate: true,
        });

        expect(await selectPets()).to.eql([
          { id: 1, name: null, ownerId: 2 },
          { id: 3, name: null, ownerId: 2 },
        ]);
      });

      it('should relate the siblings of a row to a new owner that it moves to', async () => {
        await insertFavoritePet();

        await Person.query().upsertGraph([placeWithSelf, { id: 4, pets: [{ id: 1 }] }], {
          relate: true,
          insertMissing: true,
        });

        expect(await selectPets()).to.eql([
          { id: 1, name: null, ownerId: 4 },
          { id: 3, name: null, ownerId: 4 },
        ]);
      });
    });
  });
};
