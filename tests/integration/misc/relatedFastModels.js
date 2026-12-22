const v8 = require('node:v8');
const expect = require('expect.js');
const { Model, snakeCaseMappers } = require('../../../');

// Whether V8 keeps `obj` in fast mode, not as a dictionary, whose properties
// are read several times slower. A `delete` turns an object into a dictionary.
v8.setFlagsFromString('--allow-natives-syntax');
const hasFastProperties = new Function('obj', 'return %HasFastProperties(obj)');
v8.setFlagsFromString('--no-allow-natives-syntax');

// A relation query whose `select()` leaves out the join column, like a
// modifier that selects only the name, selects the column too, to know which
// owner each row belongs to. The models are created without it, instead of
// having it deleted, so that they keep their fast properties. The many-to-many
// relations do the same for the join table, see manyToManyFastModels.js.
module.exports = (session) => {
  describe('the related models of a select() without the join column', () => {
    let knex = null;

    const onlyName = (builder) => builder.select('name');

    class Pet extends Model {
      static tableName = 'rfPet';
      static modifiers = { onlyName };

      static get relationMappings() {
        return {
          owner: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'rfPet.ownerId', to: 'rfPerson.id' },
          },
        };
      }
    }

    // Reads the rows itself, so it has no row writer and keeps the old path.
    class ParsedPet extends Model {
      static tableName = 'rfPet';
      static modifiers = { onlyName };

      $parseDatabaseJson(json) {
        return { ...super.$parseDatabaseJson(json), parsed: true };
      }
    }

    class SnakePet extends Model {
      static tableName = 'rf_snake_pet';
      static columnNameMappers = snakeCaseMappers();
      static modifiers = { onlyName: (builder) => builder.select('pet_name') };
    }

    class Person extends Model {
      static tableName = 'rfPerson';
      static modifiers = { onlyName };

      static get relationMappings() {
        return {
          pets: {
            relation: Model.HasManyRelation,
            modelClass: Pet,
            join: { from: 'rfPerson.id', to: 'rfPet.ownerId' },
          },
          parsedPets: {
            relation: Model.HasManyRelation,
            modelClass: ParsedPet,
            join: { from: 'rfPerson.id', to: 'rfPet.ownerId' },
          },
          snakePets: {
            relation: Model.HasManyRelation,
            modelClass: SnakePet,
            join: { from: 'rfPerson.id', to: 'rf_snake_pet.owner_id' },
          },
          mother: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'rfPerson.motherId', to: 'rfPerson.id' },
          },
        };
      }
    }

    // A team's id has two columns, so its players have two owner columns.
    class Player extends Model {
      static tableName = 'rfPlayer';
      static modifiers = { onlyName };
    }

    class Team extends Model {
      static tableName = 'rfTeam';
      static idColumn = ['orgId', 'code'];

      static relationMappings = {
        players: {
          relation: Model.HasManyRelation,
          modelClass: Player,
          join: {
            from: ['rfTeam.orgId', 'rfTeam.code'],
            to: ['rfPlayer.teamOrgId', 'rfPlayer.teamCode'],
          },
        },
      };
    }

    const tables = ['rfPlayer', 'rfTeam', 'rfPet', 'rf_snake_pet', 'rfPerson'];

    async function dropTables() {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }
    }

    before(async () => {
      knex = session.knex;
      await dropTables();

      await knex.schema
        .createTable('rfPerson', (table) => {
          table.integer('id').primary();
          table.string('name');
          table.integer('motherId');
        })
        .createTable('rfPet', (table) => {
          table.integer('id').primary();
          table.string('name');
          table.integer('ownerId');
        })
        .createTable('rf_snake_pet', (table) => {
          table.integer('id').primary();
          table.string('pet_name');
          table.integer('owner_id');
        })
        .createTable('rfTeam', (table) => {
          table.integer('orgId');
          table.string('code');
          table.primary(['orgId', 'code']);
        })
        .createTable('rfPlayer', (table) => {
          table.integer('id').primary();
          table.string('name');
          table.integer('teamOrgId');
          table.string('teamCode');
        });

      // Person 1 has two pets, person 2 one, person 3 none. Person 3's mother
      // is person 1, and person 2's is person 1 too.
      await knex('rfPerson').insert([
        { id: 1, name: 'a', motherId: null },
        { id: 2, name: 'b', motherId: 1 },
        { id: 3, name: 'c', motherId: 1 },
      ]);
      await knex('rfPet').insert([
        { id: 1, name: 'p1', ownerId: 1 },
        { id: 2, name: 'p2', ownerId: 1 },
        { id: 3, name: 'p3', ownerId: 2 },
      ]);
      await knex('rf_snake_pet').insert([
        { id: 1, pet_name: 's1', owner_id: 2 },
        { id: 2, pet_name: 's2', owner_id: 1 },
      ]);
      await knex('rfTeam').insert([
        { orgId: 1, code: 'x' },
        { orgId: 2, code: 'x' },
      ]);
      await knex('rfPlayer').insert([
        { id: 1, name: 'u', teamOrgId: 1, teamCode: 'x' },
        { id: 2, name: 'v', teamOrgId: 2, teamCode: 'x' },
        { id: 3, name: 'w', teamOrgId: 1, teamCode: 'x' },
      ]);

      for (const modelClass of [Person, Pet, ParsedPet, SnakePet, Team, Player]) {
        modelClass.knex(knex);
      }
    });

    after(dropTables);

    function byId(models) {
      return [...models].sort((a, b) => a.id - b.id);
    }

    function relatedOf(owners, relation) {
      return byId(owners).map((owner) =>
        [...owner[relation]].map((it) => ({ ...it })).sort((a, b) => (a.name < b.name ? -1 : 1)),
      );
    }

    const allFast = (models) => models.every(hasFastProperties);

    it('should load a has-many relation without the join column, with fast properties', async () => {
      const people = await Person.query().withGraphFetched('pets(onlyName)');

      expect(relatedOf(people, 'pets')).to.eql([
        [{ name: 'p1' }, { name: 'p2' }],
        [{ name: 'p3' }],
        [],
      ]);
      expect(people.every((person) => allFast(person.pets))).to.be(true);
    });

    it('should load a belongs-to-one relation without the id of the related model', async () => {
      const people = await Person.query().withGraphFetched('mother(onlyName)');

      expect(byId(people).map((person) => person.mother && { ...person.mother })).to.eql([
        null,
        { name: 'a' },
        { name: 'a' },
      ]);
      expect(
        people.filter((person) => person.mother).every((it) => hasFastProperties(it.mother)),
      ).to.be(true);
    });

    it('should load them by owner ids of two columns', async () => {
      const teams = await Team.query().withGraphFetched('players(onlyName)').orderBy('orgId');

      expect(teams.map((team) => team.players.map((it) => it.name).sort())).to.eql([
        ['u', 'w'],
        ['v'],
      ]);
      expect(teams.every((team) => allFast(team.players))).to.be(true);
    });

    it('should load them with column name mappers', async () => {
      const people = await Person.query().withGraphFetched('snakePets(onlyName)');

      expect(relatedOf(people, 'snakePets').map((pets) => pets.map((it) => it.petName))).to.eql([
        ['s2'],
        ['s1'],
        [],
      ]);
      expect(relatedOf(people, 'snakePets').flat()).to.eql([{ petName: 's2' }, { petName: 's1' }]);
      expect(people.every((person) => allFast(person.snakePets))).to.be(true);
    });

    it('should load them for the models of fetchGraph()', async () => {
      const people = await Person.query();
      await Person.fetchGraph(people, 'pets(onlyName)');

      expect(relatedOf(people, 'pets')).to.eql([
        [{ name: 'p1' }, { name: 'p2' }],
        [{ name: 'p3' }],
        [],
      ]);
      expect(people.every((person) => allFast(person.pets))).to.be(true);
    });

    it("shouldn't show the join column to $afterFind(), as before", async () => {
      const seen = [];

      class SeenPet extends Pet {
        $afterFind() {
          seen.push(Object.keys(this));
        }
      }

      class SeenPerson extends Person {
        static get relationMappings() {
          return { pets: { ...super.relationMappings.pets, modelClass: SeenPet } };
        }
      }

      SeenPet.knex(knex);
      SeenPerson.knex(knex);

      await SeenPerson.query().withGraphFetched('pets(onlyName)');
      expect(seen).to.eql([['name'], ['name'], ['name']]);
    });

    it('should assign the models that afterFind() keeps with useAfterFindInGraphs', async () => {
      class FilteredPet extends Pet {
        static useAfterFindInGraphs = true;

        static afterFind({ result }) {
          return result.filter((pet) => pet.name !== 'p1');
        }
      }

      class FilteredPerson extends Person {
        static get relationMappings() {
          return { pets: { ...super.relationMappings.pets, modelClass: FilteredPet } };
        }
      }

      FilteredPet.knex(knex);
      FilteredPerson.knex(knex);

      const people = await FilteredPerson.query().withGraphFetched('pets(onlyName)');

      expect(relatedOf(people, 'pets')).to.eql([[{ name: 'p2' }], [{ name: 'p3' }], []]);
      expect(people.every((person) => allFast(person.pets))).to.be(true);
    });

    // The cases below read the join column after the rows, so the models are
    // created with it and it's deleted later, as before.

    it('should load a relation of the related models by the join column', async () => {
      const people = await Person.query()
        .findByIds([1, 2])
        .withGraphFetched('pets(onlyName).owner');

      expect(
        byId(people).map((person) =>
          person.pets.map((pet) => ({ name: pet.name, owner: pet.owner.name })).sort(byName),
        ),
      ).to.eql([
        [
          { name: 'p1', owner: 'a' },
          { name: 'p2', owner: 'a' },
        ],
        [{ name: 'p3', owner: 'b' }],
      ]);
      expect(people.every((person) => person.pets.every((pet) => !('ownerId' in pet)))).to.be(true);
    });

    it('should show the join column to a runAfter of the context', async () => {
      const seen = [];

      const people = await Person.query()
        .context({
          runAfter(result) {
            for (const model of [].concat(result)) {
              if (model instanceof Pet) seen.push(model.ownerId);
            }

            return result;
          },
        })
        .withGraphFetched('pets(onlyName)');

      expect(seen.sort()).to.eql([1, 1, 2]);
      expect(relatedOf(people, 'pets')).to.eql([
        [{ name: 'p1' }, { name: 'p2' }],
        [{ name: 'p3' }],
        [],
      ]);
    });

    it('should load them for a model class that reads its rows itself', async () => {
      const people = await Person.query().withGraphFetched('parsedPets(onlyName)');

      expect(relatedOf(people, 'parsedPets')).to.eql([
        [
          { name: 'p1', parsed: true },
          { name: 'p2', parsed: true },
        ],
        [{ name: 'p3', parsed: true }],
        [],
      ]);
    });

    it('should load them with a withGraphJoined() in the query of the relation', async () => {
      const people = await Person.query()
        .findByIds([1])
        .withGraphFetched('pets')
        .modifyGraph('pets', (builder) =>
          builder.select('rfPet.name').withGraphJoined('owner(onlyName)'),
        );

      expect(relatedOf(people, 'pets')).to.eql([
        [
          { name: 'p1', owner: { name: 'a' } },
          { name: 'p2', owner: { name: 'a' } },
        ],
      ]);
    });
  });
};

function byName(a, b) {
  return a.name < b.name ? -1 : 1;
}
