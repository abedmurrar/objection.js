const expect = require('expect.js');
const { Model } = require('../../../');
const { resetWarnings } = require('../../../lib/utils/warning');

// `withGraphJoined()` runs no query for a joined relation, so a modifier can't
// load relations or change the rows with a callback. A process warning says so.
module.exports = (session) => {
  describe('withGraphJoined() with a modifier that loads or changes rows', () => {
    const knex = session.knex;
    let warnings;
    let originalEmitWarning;

    class Toy extends Model {
      static tableName = 'jmw_toys';
    }

    class Pet extends Model {
      static tableName = 'jmw_pets';

      static modifiers = {
        withToys: (query) => query.withGraphFetched('toys'),
        changed: (query) => query.runBefore(() => {}).runAfter((rows) => rows),
        both: (query) => query.modify('withToys').modify('changed'),
        named: (query) => query.where('name', 'Rex').select('name'),
      };

      static relationMappings = () => ({
        toys: {
          relation: Model.HasManyRelation,
          modelClass: Toy,
          join: { from: 'jmw_pets.id', to: 'jmw_toys.petId' },
        },
        changedToys: {
          relation: Model.HasManyRelation,
          modelClass: Toy,
          modify: (query) => query.runAfter((rows) => rows),
          join: { from: 'jmw_pets.id', to: 'jmw_toys.petId' },
        },
      });
    }

    class Owner extends Model {
      static tableName = 'jmw_owners';

      static relationMappings = () => ({
        pets: {
          relation: Model.HasManyRelation,
          modelClass: Pet,
          join: { from: 'jmw_owners.id', to: 'jmw_pets.ownerId' },
        },
      });
    }

    const tables = ['jmw_toys', 'jmw_pets', 'jmw_owners'];
    // The calls and the relation of each warning.
    const skipped = () =>
      warnings.map(({ message }) => {
        const [, path, calls] = /the modifiers of "(.*)": (.*?)\. /.exec(message);
        return [path, calls];
      });

    before(async () => {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
        await knex.schema.createTable(table, (builder) => {
          builder.integer('id').primary();
          builder.string('name');
          builder.integer('ownerId');
          builder.integer('petId');
        });
      }

      for (const modelClass of [Owner, Pet, Toy]) {
        modelClass.knex(knex);
      }

      await Owner.query().insert({ id: 1, name: 'Ann' });
      await Pet.query().insert({ id: 1, ownerId: 1, name: 'Rex' });
      await Toy.query().insert({ id: 1, petId: 1, name: 'Ball' });
    });

    after(async () => {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    beforeEach(() => {
      resetWarnings();
      warnings = [];
      originalEmitWarning = process.emitWarning;
      process.emitWarning = (message, options) => warnings.push({ message, ...options });
    });

    afterEach(() => {
      process.emitWarning = originalEmitWarning;
    });

    it('warns once, with the calls and the relation', async () => {
      const [owner] = await Owner.query().withGraphJoined('pets(both)');
      await Owner.query().withGraphJoined('pets(both)');

      expect(owner.pets[0].toys).to.equal(undefined);
      expect(skipped()).to.eql([['pets', 'withGraphFetched(), runBefore(), runAfter()']]);
      expect(warnings[0].code).to.equal('OBJECTION_JOINED_MODIFIER');
      expect(warnings[0].type).to.equal('ObjectionWarning');
      expect(warnings[0].message).to.contain('withGraphJoined() of Owner');
    });

    it('warns for a nested relation and for the modify of a relation mapping', async () => {
      await Owner.query().withGraphJoined('pets(withToys).changedToys');

      expect(skipped()).to.eql([
        ['pets', 'withGraphFetched()'],
        ['pets.changedToys', 'runAfter()'],
      ]);
    });

    it("doesn't warn when nothing is skipped", async () => {
      const [owner] = await Owner.query().withGraphJoined('pets(named).toys');
      const [fetched] = await Owner.query().withGraphFetched('pets(both)');
      await Owner.query().joinRelated('pets(both)');
      Owner.query().withGraphJoined('pets(both)').toKnexQuery();

      expect(owner.pets[0].toys[0].name).to.equal('Ball');
      expect(fetched.pets[0].toys[0].name).to.equal('Ball');
      expect(warnings).to.eql([]);
    });
  });
};
