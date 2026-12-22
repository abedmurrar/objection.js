const v8 = require('node:v8');
const expect = require('expect.js');
const { Model } = require('../../../');

// Whether V8 keeps `obj` in fast mode, not as a dictionary, whose properties
// are read several times slower. A `delete` turns an object into a dictionary.
v8.setFlagsFromString('--allow-natives-syntax');
const hasFastProperties = new Function('obj', 'return %HasFastProperties(obj)');
v8.setFlagsFromString('--no-allow-natives-syntax');

// A query whose `select()` leaves out the columns that `withGraphFetched()`
// loads its relations by, like `select('name')` without the id, selects them
// too, and leaves them out of the models after the relations are loaded. The
// models are copied without them, instead of having them deleted, so that
// they keep their fast properties.
module.exports = (session) => {
  describe('the models of a select() without the keys of withGraphFetched()', () => {
    let knex = null;

    class Pet extends Model {
      static tableName = 'ofPet';
      static modifiers = { onlyName: (builder) => builder.select('name') };

      static get relationMappings() {
        return {
          owner: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'ofPet.ownerId', to: 'ofPerson.id' },
          },
          toys: {
            relation: Model.HasManyRelation,
            modelClass: Toy,
            join: { from: 'ofPet.id', to: 'ofToy.petId' },
          },
        };
      }
    }

    class Toy extends Model {
      static tableName = 'ofToy';
    }

    class Person extends Model {
      static tableName = 'ofPerson';

      static get relationMappings() {
        return {
          pets: {
            relation: Model.HasManyRelation,
            modelClass: Pet,
            join: { from: 'ofPerson.id', to: 'ofPet.ownerId' },
          },
          mother: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'ofPerson.motherId', to: 'ofPerson.id' },
          },
        };
      }
    }

    // A team's id has two columns.
    class Player extends Model {
      static tableName = 'ofPlayer';
    }

    class Team extends Model {
      static tableName = 'ofTeam';
      static idColumn = ['orgId', 'code'];

      static relationMappings = {
        players: {
          relation: Model.HasManyRelation,
          modelClass: Player,
          join: {
            from: ['ofTeam.orgId', 'ofTeam.code'],
            to: ['ofPlayer.teamOrgId', 'ofPlayer.teamCode'],
          },
        },
      };
    }

    // Subclasses of Person with the same relations, for the cases below.
    function personClass(Base) {
      Base.knex(knex);
      return Base;
    }

    const tables = ['ofPlayer', 'ofTeam', 'ofToy', 'ofPet', 'ofPerson'];

    async function dropTables() {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }
    }

    before(async () => {
      knex = session.knex;
      await dropTables();

      await knex.schema
        .createTable('ofPerson', (table) => {
          table.integer('id').primary();
          table.string('name');
          table.integer('motherId');
        })
        .createTable('ofPet', (table) => {
          table.integer('id').primary();
          table.string('name');
          table.integer('ownerId');
        })
        .createTable('ofToy', (table) => {
          table.integer('id').primary();
          table.string('name');
          table.integer('petId');
        })
        .createTable('ofTeam', (table) => {
          table.integer('orgId');
          table.string('code');
          table.string('name');
          table.primary(['orgId', 'code']);
        })
        .createTable('ofPlayer', (table) => {
          table.integer('id').primary();
          table.string('name');
          table.integer('teamOrgId');
          table.string('teamCode');
        });

      // Person 1 has two pets, person 2 one, person 3 none. The mother of
      // persons 2 and 3 is person 1.
      await knex('ofPerson').insert([
        { id: 1, name: 'a', motherId: null },
        { id: 2, name: 'b', motherId: 1 },
        { id: 3, name: 'c', motherId: 1 },
      ]);
      await knex('ofPet').insert([
        { id: 1, name: 'p1', ownerId: 1 },
        { id: 2, name: 'p2', ownerId: 1 },
        { id: 3, name: 'p3', ownerId: 2 },
      ]);
      await knex('ofToy').insert([
        { id: 1, name: 't1', petId: 1 },
        { id: 2, name: 't2', petId: 3 },
      ]);
      await knex('ofTeam').insert([
        { orgId: 1, code: 'x', name: 't1' },
        { orgId: 2, code: 'x', name: 't2' },
      ]);
      await knex('ofPlayer').insert([
        { id: 1, name: 'u', teamOrgId: 1, teamCode: 'x' },
        { id: 2, name: 'v', teamOrgId: 2, teamCode: 'x' },
        { id: 3, name: 'w', teamOrgId: 1, teamCode: 'x' },
      ]);

      for (const modelClass of [Person, Pet, Toy, Team, Player]) {
        modelClass.knex(knex);
      }
    });

    after(dropTables);

    function petsOf(people) {
      return [...people]
        .sort((a, b) => (a.name < b.name ? -1 : 1))
        .map((person) => ({
          name: person.name,
          pets: person.pets.map((pet) => pet.name).sort(),
        }));
    }

    const expectedPets = [
      { name: 'a', pets: ['p1', 'p2'] },
      { name: 'b', pets: ['p3'] },
      { name: 'c', pets: [] },
    ];

    it('should leave the id out of the models and keep their fast properties', async () => {
      const people = await Person.query().select('name').withGraphFetched('pets');

      expect(petsOf(people)).to.eql(expectedPets);
      expect(people.map((person) => Object.keys(person))).to.eql([
        ['name', 'pets'],
        ['name', 'pets'],
        ['name', 'pets'],
      ]);
      expect(people.every((person) => person instanceof Person)).to.be(true);
      expect(people.every(hasFastProperties)).to.be(true);
    });

    it('should leave out the key of a belongs-to-one relation', async () => {
      const people = await Person.query()
        .select('id', 'name')
        .withGraphFetched('mother')
        .orderBy('id');

      expect(people.map((person) => person.toJSON())).to.eql([
        { id: 1, name: 'a', mother: null },
        { id: 2, name: 'b', mother: { id: 1, name: 'a', motherId: null } },
        { id: 3, name: 'c', mother: { id: 1, name: 'a', motherId: null } },
      ]);
      expect(people.every(hasFastProperties)).to.be(true);
    });

    it('should leave out ids of two columns', async () => {
      const teams = await Team.query().select('name').withGraphFetched('players').orderBy('name');

      expect(
        teams.map((team) => ({ ...team, players: team.players.map((it) => it.name).sort() })),
      ).to.eql([
        { name: 't1', players: ['u', 'w'] },
        { name: 't2', players: ['v'] },
      ]);
      expect(teams.every(hasFastProperties)).to.be(true);
    });

    it('should copy the model of first()', async () => {
      const person = await Person.query().select('name').withGraphFetched('pets').findById(1);

      expect(person.toJSON()).to.eql({
        name: 'a',
        pets: [
          { id: 1, name: 'p1', ownerId: 1 },
          { id: 2, name: 'p2', ownerId: 1 },
        ],
      });
      expect(hasFastProperties(person)).to.be(true);
    });

    it('should give $afterFind() and runAfter() the models that the query returns', async () => {
      const seen = [];

      const SeenPerson = personClass(
        class extends Person {
          $afterFind() {
            seen.push(this);
          }
        },
      );

      let ranAfter = null;
      const people = await SeenPerson.query()
        .select('name')
        .withGraphFetched('pets')
        .runAfter((result) => {
          ranAfter = [...result];
          return result;
        });

      expect(seen.length).to.be(3);
      expect(seen.every((model) => people.includes(model))).to.be(true);
      expect(ranAfter.every((model, i) => model === people[i])).to.be(true);
      expect(seen.every((model) => !('id' in model))).to.be(true);
    });

    it("shouldn't bring back a class field of the omitted column", async () => {
      const FieldPerson = personClass(
        class extends Person {
          id;
          nickname = 'n';
        },
      );

      const people = await FieldPerson.query().select('name').withGraphFetched('pets');

      expect(people.map((person) => Object.keys(person))).to.eql([
        ['nickname', 'name', 'pets'],
        ['nickname', 'name', 'pets'],
        ['nickname', 'name', 'pets'],
      ]);
      expect(people.every(hasFastProperties)).to.be(true);
    });

    // The cases below delete the columns, as before.

    it('should load the relations of a relation whose select() leaves out the id', async () => {
      const people = await Person.query()
        .findByIds([1])
        .withGraphFetched('pets(onlyName).owner')
        .modifyGraph('pets', (builder) => builder.orderBy('name'));

      expect(people[0].pets.map((pet) => pet.toJSON())).to.eql([
        { name: 'p1', owner: { id: 1, name: 'a', motherId: null } },
        { name: 'p2', owner: { id: 1, name: 'a', motherId: null } },
      ]);
    });

    // The query of the pets assigns them to their owners before it loads the
    // toys, so the pets it returns aren't the only references to them.
    it('should leave the id out of related models that a nested relation is loaded by', async () => {
      const people = await Person.query()
        .findByIds([1, 2])
        .withGraphFetched('pets(onlyName).toys')
        .modifyGraph('pets', (builder) => builder.orderBy('name'));

      expect(people.map((person) => person.pets.map((pet) => pet.toJSON()))).to.eql([
        [
          { name: 'p1', toys: [{ id: 1, name: 't1', petId: 1 }] },
          { name: 'p2', toys: [] },
        ],
        [{ name: 'p3', toys: [{ id: 2, name: 't2', petId: 3 }] }],
      ]);
    });

    it('should keep a property that the constructor hides from Object.keys()', async () => {
      const HiddenPerson = personClass(
        class extends Person {
          constructor() {
            super();
            Object.defineProperty(this, 'secret', { value: 's', enumerable: false });
          }
        },
      );

      const people = await HiddenPerson.query().select('name').withGraphFetched('pets');

      expect(petsOf(people)).to.eql(expectedPets);
      expect(people.every((person) => person.secret === 's' && !('id' in person))).to.be(true);
    });

    it('should omit the columns with omitImpl() of the model class', async () => {
      const omitted = [];

      const OwnOmitPerson = personClass(
        class extends Person {
          static omitImpl(model, prop) {
            omitted.push(prop);
            super.omitImpl(model, prop);
          }
        },
      );

      const people = await OwnOmitPerson.query().select('name').withGraphFetched('pets');

      expect(petsOf(people)).to.eql(expectedPets);
      expect(omitted).to.eql(['id', 'id', 'id']);
    });
  });
};
