const expect = require('expect.js');
const { Model } = require('../../../');

// A to-one `$relatedQuery()` resolves to a model or undefined, also when a static
// `afterFind()` returns an array, like the filter that its documentation shows.
module.exports = (session) => {
  describe('static afterFind() of a to-one relation', () => {
    const { knex } = session;
    const table = 'af_to_one_people';

    const createPerson = (afterFind) => {
      class Person extends Model {
        static tableName = table;
        static relationMappings = () => ({
          parent: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: `${table}.parentId`, to: `${table}.id` },
          },
          child: {
            relation: Model.HasOneRelation,
            modelClass: Person,
            join: { from: `${table}.id`, to: `${table}.parentId` },
          },
        });
      }

      Person.afterFind = afterFind;
      return Person.bindKnex(knex);
    };

    const names = (result) =>
      Array.isArray(result) ? result.map((it) => it.name) : result && result.name;

    before(async () => {
      await knex.schema.dropTableIfExists(table);
      await knex.schema.createTable(table, (table) => {
        table.integer('id').primary();
        table.string('name');
        table.integer('parentId');
      });
      await knex(table).insert([
        { id: 1, name: 'Ann', parentId: null },
        { id: 2, name: 'Bob', parentId: 1 },
        { id: 3, name: 'Zoe', parentId: 2 },
      ]);
    });

    after(() => knex.schema.dropTableIfExists(table));

    const withoutAnn = ({ result }) => result.filter((person) => person.name !== 'Ann');
    const hooks = {
      'a hook that returns its result': [({ result }) => result, 'Ann'],
      'an async hook that returns its result': [async ({ result }) => result, 'Ann'],
      'a hook that returns nothing': [() => {}, 'Ann'],
      'a hook that filters the model out': [withoutAnn, undefined],
      'an async hook that filters the model out': [async (args) => withoutAnn(args), undefined],
    };

    for (const [name, [hook, parentOfBob]] of Object.entries(hooks)) {
      it(`should resolve to a model or undefined with ${name}`, async () => {
        const Person = createPerson(hook);
        const [ann, bob, zoe] = await knex(table)
          .orderBy('id')
          .then((rows) => rows.map((row) => Person.fromDatabaseJson(row)));

        expect(names(await bob.$relatedQuery('parent'))).to.equal(parentOfBob);
        expect(names(await bob.$relatedQuery('parent').first())).to.equal(parentOfBob);
        expect(names(await zoe.$relatedQuery('parent'))).to.equal('Bob');
        expect(names(await bob.$relatedQuery('child'))).to.equal('Zoe');
        // No row.
        expect(await ann.$relatedQuery('parent')).to.equal(undefined);
        expect(await zoe.$relatedQuery('child')).to.equal(undefined);

        // The same as eager loading.
        const people = await Person.fetchGraph([bob, zoe], 'parent');
        expect(people.map((person) => names(person.parent || undefined))).to.eql([
          parentOfBob,
          'Bob',
        ]);
      });
    }

    it('should give the hook an array, an empty one without a row', async () => {
      const results = [];
      const Person = createPerson(({ result }) => void results.push(names(result)));

      const person = Person.fromJson({ id: 2, parentId: 1 });
      await person.$relatedQuery('parent');
      await person.$relatedQuery('parent').where('id', -1);
      expect(results).to.eql([['Ann'], []]);
    });

    it('should resolve to an array for the static relatedQuery()', async () => {
      const Person = createPerson(({ result }) => result);
      const parentsOf = (ids) => Person.relatedQuery('parent').for(ids).orderBy(`${table}.id`);

      expect(names(await parentsOf([2, 3]))).to.eql(['Ann', 'Bob']);
      expect(names(await parentsOf([2]))).to.eql(['Ann']);
      expect(await parentsOf([1])).to.eql([]);
    });

    it('should resolve to what else the hook returns', async () => {
      const Person = createPerson(({ result }) => ({ count: result.length }));

      const person = Person.fromJson({ id: 2, parentId: 1 });
      expect(await person.$relatedQuery('parent')).to.eql({ count: 1 });
      expect(await person.$relatedQuery('parent').where('id', -1)).to.eql({ count: 0 });
    });
  });
};
