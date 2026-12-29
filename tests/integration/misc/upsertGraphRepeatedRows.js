const expect = require('expect.js');
const { Model } = require('../../../');

// A row given in several places of one graph, like the same root twice in an
// array, where only one place gives a relation. From the tests of
// ditojs/objection 90869e85.
module.exports = (session) => {
  describe('upsertGraph() with a row in several places', () => {
    const { knex } = session;

    class Person extends Model {
      static get tableName() {
        return 'repeated_rows_person';
      }

      static get relationMappings() {
        return {
          parent: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'repeated_rows_person.parentId', to: 'repeated_rows_person.id' },
          },
          children: {
            relation: Model.HasManyRelation,
            modelClass: Person,
            join: { from: 'repeated_rows_person.id', to: 'repeated_rows_person.parentId' },
          },
        };
      }
    }

    before(async () => {
      await knex.schema.dropTableIfExists('repeated_rows_person');
      await knex.schema.createTable('repeated_rows_person', (table) => {
        table.integer('id').primary();
        table.string('name');
        table.integer('parentId');
      });
    });

    beforeEach(async () => {
      await knex('repeated_rows_person').delete();
      await knex('repeated_rows_person').insert([
        { id: 1, name: 'p1', parentId: 99 },
        { id: 2, name: 'p2', parentId: null },
        { id: 3, name: 'p3', parentId: 99 },
        { id: 99, name: 'root', parentId: null },
      ]);
    });

    after(() => knex.schema.dropTableIfExists('repeated_rows_person'));

    function selectParentIds() {
      return knex('repeated_rows_person').select('id', 'parentId').orderBy('id');
    }

    for (const reversed of [false, true]) {
      const order = reversed ? 'after' : 'before';

      it(`should unrelate the rows that a relation leaves out, with the relation ${order} the other place`, async () => {
        const people = [
          { id: 99, children: [{ id: 1 }] },
          { id: 99, name: 'r' },
        ];

        await Person.query(knex).upsertGraph(reversed ? people.reverse() : people, {
          unrelate: true,
        });

        expect(await selectParentIds()).to.eql([
          { id: 1, parentId: 99 },
          { id: 2, parentId: null },
          { id: 3, parentId: null },
          { id: 99, parentId: null },
        ]);
        expect(await knex('repeated_rows_person').where('id', 99).first('name')).to.eql({
          name: 'r',
        });
      });

      it(`should delete the replaced BelongsToOneRelation row, with the relation ${order} the other place`, async () => {
        await knex('repeated_rows_person').where('id', 3).update({ parentId: null });
        const people = [
          { id: 1, parent: { id: 3 } },
          { id: 1, name: 'p1' },
        ];

        await Person.query(knex).upsertGraph(reversed ? people.reverse() : people, {
          relate: true,
        });

        expect(await selectParentIds()).to.eql([
          { id: 1, parentId: 3 },
          { id: 2, parentId: null },
          { id: 3, parentId: null },
        ]);
      });
    }

    // Each of them is a root, and the parent of another one.
    for (const [name, parents] of [
      ['two rows', { 1: 3, 3: 1 }],
      ['three rows', { 1: 2, 2: 3, 3: 1 }],
      ['a row and itself', { 1: 1, 3: 1 }],
    ]) {
      for (const noUpdate of [false, true]) {
        it(`should relate ${name} to each other${noUpdate ? ' with noUpdate' : ''}`, async () => {
          const people = Object.entries(parents).map(([id, parentId]) => ({
            id: Number(id),
            name: `new ${id}`,
            parent: { id: parentId },
          }));

          await Person.query(knex).upsertGraph(people, { relate: true, unrelate: true, noUpdate });

          expect(await knex('repeated_rows_person').orderBy('id')).to.eql(
            [
              { id: 1, name: 'p1', parentId: 99 },
              { id: 2, name: 'p2', parentId: null },
              { id: 3, name: 'p3', parentId: 99 },
              { id: 99, name: 'root', parentId: null },
            ].map((row) =>
              row.id in parents
                ? {
                    id: row.id,
                    name: noUpdate ? row.name : `new ${row.id}`,
                    parentId: parents[row.id],
                  }
                : row,
            ),
          );
        });
      }
    }

    it('should leave a relation alone that no place of the row gives', async () => {
      await Person.query(knex).upsertGraph([
        { id: 99, name: 'a' },
        { id: 99, name: 'a' },
      ]);

      expect(await selectParentIds()).to.eql([
        { id: 1, parentId: 99 },
        { id: 2, parentId: null },
        { id: 3, parentId: 99 },
        { id: 99, parentId: null },
      ]);
    });
  });
};
