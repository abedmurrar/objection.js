const expect = require('expect.js');
const { Model } = require('../../../');

// distinct() without columns makes the selected rows distinct, as in knex
// (dito #557). From ditojs/objection f3fd6e28.
module.exports = (session) => {
  describe('distinct() without columns', () => {
    const knex = session.knex;

    class Pet extends Model {
      static get tableName() {
        return 'distinct_rows_pet';
      }
    }

    class Person extends Model {
      static get tableName() {
        return 'distinct_rows_person';
      }

      static get relationMappings() {
        return {
          pets: {
            relation: Model.HasManyRelation,
            modelClass: Pet,
            join: { from: 'distinct_rows_person.id', to: 'distinct_rows_pet.ownerId' },
          },
        };
      }
    }

    before(async () => {
      await knex.schema
        .dropTableIfExists('distinct_rows_pet')
        .dropTableIfExists('distinct_rows_person')
        .createTable('distinct_rows_person', (table) => {
          table.integer('id').primary();
          table.string('name');
        })
        .createTable('distinct_rows_pet', (table) => {
          table.integer('id').primary();
          table.integer('ownerId');
          table.string('name');
        });

      await knex('distinct_rows_person').insert([
        { id: 1, name: 'a' },
        { id: 2, name: 'a' },
        { id: 3, name: 'b' },
      ]);
      await knex('distinct_rows_pet').insert([
        { id: 1, ownerId: 1, name: 'x' },
        { id: 2, ownerId: 1, name: 'x' },
        { id: 3, ownerId: 2, name: 'y' },
      ]);
    });

    after(() =>
      knex.schema.dropTableIfExists('distinct_rows_pet').dropTableIfExists('distinct_rows_person'),
    );

    it('should make the selected rows distinct', async () => {
      const before = await Person.query(knex).select('name').distinct().orderBy('name');
      const after = await Person.query(knex).distinct().select('name').orderBy('name');

      expect(before.map((it) => it.name)).to.eql(['a', 'b']);
      expect(after.map((it) => it.name)).to.eql(['a', 'b']);
    });

    it('should select all columns of the table when nothing else is selected', async () => {
      const people = await Person.query(knex)
        .distinct()
        .joinRelated('pets')
        .orderBy('distinct_rows_person.id');

      // Person 1 has two pets, so it's two rows without distinct().
      expect(people.map((it) => [it.id, it.name])).to.eql([
        [1, 'a'],
        [2, 'a'],
      ]);
    });

    it('should make the rows of a withGraphFetched() modifier distinct', async () => {
      const people = await Person.query(knex)
        .findById(1)
        .withGraphFetched('pets(names)')
        .modifiers({ names: (query) => query.select('ownerId', 'name').distinct() });

      expect(people.pets.map((it) => it.name)).to.eql(['x']);
    });

    it('should keep the graph of withGraphJoined()', async () => {
      const people = await Person.query(knex)
        .distinct()
        .withGraphJoined('pets')
        .orderBy(['distinct_rows_person.id', 'pets.id']);

      expect(people.map((it) => [it.id, it.pets.map((pet) => pet.id)])).to.eql([
        [1, [1, 2]],
        [2, [3]],
        [3, []],
      ]);
    });

    // The columns of distinctOn() choose the rows, and aren't selected. They
    // were taken for the only selected ones when a graph was loaded.
    if (session.isPostgres()) {
      const firstPerName = (query) =>
        query.distinctOn('distinct_rows_person.name').orderBy('distinct_rows_person.name');

      it('should select all columns next to distinctOn() with withGraphFetched()', async () => {
        const people = await firstPerName(Person.query(knex))
          .orderBy('distinct_rows_person.id')
          .withGraphFetched('pets');

        expect(people.map((it) => [it.id, it.name, it.pets.length])).to.eql([
          [1, 'a', 2],
          [3, 'b', 0],
        ]);
      });

      it('should load the relations of a distinctOn() of their key', async () => {
        const people = await Person.query(knex)
          .distinctOn('distinct_rows_person.id')
          .select('distinct_rows_person.name')
          .orderBy('distinct_rows_person.id')
          .withGraphFetched('pets');

        expect(people.map((it) => it.pets.length)).to.eql([2, 1, 0]);
        expect(people.map((it) => Object.keys(it).sort())).to.eql([
          ['name', 'pets'],
          ['name', 'pets'],
          ['name', 'pets'],
        ]);
      });

      it('should select all columns of the related rows of a distinctOn() modifier', async () => {
        const person = await Person.query(knex)
          .findById(1)
          .withGraphFetched('pets(onePerName)')
          .modifiers({
            onePerName: (query) => query.distinctOn('name').orderBy(['name', 'id']),
          });

        expect(person.pets.map((it) => it.toJSON())).to.eql([{ id: 1, ownerId: 1, name: 'x' }]);
      });

      it('should select all columns next to distinctOn() with withGraphJoined()', async () => {
        const people = await firstPerName(Person.query(knex))
          .orderBy(['distinct_rows_person.id', 'pets.id'])
          .withGraphJoined('pets');

        // One row per name, so one pet of person 1.
        expect(people.map((it) => [it.id, it.name, it.pets.map((pet) => pet.id)])).to.eql([
          [1, 'a', [1]],
          [3, 'b', []],
        ]);
      });
    }
  });
};
