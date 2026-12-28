const expect = require('expect.js');
const { Model } = require('../../../');

// `asFindQuery()` in a static hook resolves to an array, also for writes that
// resolve to one model, and a `first()` the hook adds unwraps it again.
// From ditojs/objection 2fd2232c.
module.exports = (session) => {
  describe('asFindQuery() in static hooks with first()', () => {
    const knex = session.knex;
    let Person;
    let hookResults;

    before(async () => {
      await knex.schema.dropTableIfExists('afq_first_person');
      await knex.schema.createTable('afq_first_person', (table) => {
        table.increments('id').primary();
        table.string('name');
        table.integer('parentId');
      });

      Person = class Person extends Model {
        static tableName = 'afq_first_person';

        static relationMappings = () => ({
          child: {
            relation: Model.HasOneRelation,
            modelClass: Person,
            join: { from: 'afq_first_person.id', to: 'afq_first_person.parentId' },
          },
        });

        static async beforeUpdate({ asFindQuery }) {
          hookResults.push({
            all: await asFindQuery(),
            first: await asFindQuery().first(),
            missing: await asFindQuery().where('afq_first_person.id', -1).first(),
          });
        }
      };

      Person.knex(knex);
    });

    after(() => knex.schema.dropTableIfExists('afq_first_person'));

    beforeEach(async () => {
      await knex('afq_first_person').delete();
      await knex('afq_first_person').insert([
        { id: 1, name: 'Jennifer' },
        { id: 2, name: 'Brad', parentId: 1 },
      ]);
      hookResults = [];
    });

    const writes = {
      'where()': () => Person.query().where('id', 2),
      'findById()': () => Person.query().findById(2),
      '$query()': () => Person.fromJson({ id: 2 }).$query(),
      'a to-one $relatedQuery()': () => Person.fromJson({ id: 1 }).$relatedQuery('child'),
    };

    for (const [name, query] of Object.entries(writes)) {
      it(`should resolve to an array, and to one model or undefined with first(), for ${name}`, async () => {
        await query().patch({ name: 'Updated' });

        expect(hookResults).to.have.length(1);
        const [{ all, first, missing }] = hookResults;
        expect(all.map((it) => it.id)).to.eql([2]);
        expect(first).to.be.a(Person);
        expect(first.id).to.equal(2);
        expect(missing).to.equal(undefined);
      });
    }

    const writesOfNoRow = {
      'where()': () => Person.query().where('id', 3),
      'findById()': () => Person.query().findById(3),
      '$query()': () => Person.fromJson({ id: 3 }).$query(),
      'a to-one $relatedQuery()': () => Person.fromJson({ id: 2 }).$relatedQuery('child'),
    };

    for (const [name, query] of Object.entries(writesOfNoRow)) {
      it(`should resolve to an empty array without a row, and to undefined with first(), for ${name}`, async () => {
        await query().patch({ name: 'Updated' });
        expect(hookResults).to.eql([{ all: [], first: undefined, missing: undefined }]);
      });
    }
  });
};
