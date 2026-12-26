const Knex = require('knex');
const expect = require('expect.js');
const { Model } = require('../../../');
const knexMocker = require('../../../testUtils/mockKnex');

// The columns of distinctOn() choose the rows, and knex doesn't select them.
// objection took them for the selected columns, so a query that loads a graph
// selected only the keys of its relations, and left those out of the models.
describe('distinctOn() with withGraphFetched()', () => {
  let mockKnex;
  let executed;
  let results;

  class Pet extends Model {
    static tableName = 'pets';
  }

  class Person extends Model {
    static tableName = 'persons';

    static get relationMappings() {
      return {
        pets: {
          relation: Model.HasManyRelation,
          modelClass: Pet,
          join: { from: 'persons.id', to: 'pets.ownerId' },
        },
      };
    }
  }

  before(() => {
    mockKnex = knexMocker(Knex({ client: 'pg' }), function (mock, oldImpl, args) {
      executed.push(this.toString());
      const promise = Promise.resolve(results.shift() ?? []);
      return promise.then.apply(promise, args);
    });
  });

  beforeEach(() => {
    executed = [];
    results = [];
  });

  it('selects all columns of the table', async () => {
    results = [[{ id: 1, name: 'a' }], [{ id: 5, ownerId: 1 }]];

    const people = await Person.query(mockKnex).distinctOn('name').withGraphFetched('pets');

    expect(executed).to.eql([
      'select distinct on ("name") "persons".* from "persons"',
      'select "pets".* from "pets" where "pets"."ownerId" in (1)',
    ]);
    expect(people.map((it) => it.toJSON())).to.eql([
      { id: 1, name: 'a', pets: [{ id: 5, ownerId: 1 }] },
    ]);
  });

  it('selects the key of the relation when only distinctOn() has it', async () => {
    results = [[{ id: 1, name: 'a' }], [{ id: 5, ownerId: 1 }]];

    const people = await Person.query(mockKnex)
      .distinctOn('persons.id')
      .select('name')
      .withGraphFetched('pets');

    expect(executed[0]).to.equal(
      'select distinct on ("persons"."id") "name", "persons"."id" from "persons"',
    );
    expect(people.map((it) => it.toJSON())).to.eql([{ name: 'a', pets: [{ id: 5, ownerId: 1 }] }]);
  });

  it('selects all columns of the related table in a modifier', async () => {
    results = [[{ id: 1, name: 'a' }], [{ id: 5, ownerId: 1, species: 'cat' }]];

    const people = await Person.query(mockKnex)
      .withGraphFetched('pets(onePerSpecies)')
      .modifiers({ onePerSpecies: (query) => query.distinctOn('species') });

    expect(executed[1]).to.equal(
      'select distinct on ("species") "pets".* from "pets" where "pets"."ownerId" in (1)',
    );
    expect(people[0].pets.map((it) => it.toJSON())).to.eql([{ id: 5, ownerId: 1, species: 'cat' }]);
  });

  it('still finds the key in an explicit select, and in an alias of the table', async () => {
    await Person.query(mockKnex).alias('p').withGraphFetched('pets');
    await Person.query(mockKnex).select('persons.*').withGraphFetched('pets');
    await Person.query(mockKnex).select('id', 'name').withGraphFetched('pets');
    await Person.query(mockKnex).select('name').withGraphFetched('pets');

    expect(executed).to.eql([
      'select "p".* from "persons" as "p"',
      'select "persons".* from "persons"',
      'select "id", "name" from "persons"',
      'select "name", "persons"."id" from "persons"',
    ]);
  });
});
