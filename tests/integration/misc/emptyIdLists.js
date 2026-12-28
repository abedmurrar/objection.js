const expect = require('expect.js');
const { Model } = require('../../../');

// An empty list of ids is of no row, also when the ids have two columns, and an
// empty list of rows inserts none.
module.exports = (session) => {
  for (const columns of [['a'], ['a', 'b']]) {
    describe(`empty lists of ids with ${columns.length} columns`, () => {
      const knex = session.knex;
      const tables = ['eil_people', 'eil_pets', 'eil_friends'];
      const refs = (table, prefix = '') => columns.map((column) => `${table}.${prefix}${column}`);
      const id = columns.length === 1 ? 1 : [1, 1];
      let Person;
      let Pet;

      before(async () => {
        for (const table of tables) {
          await knex.schema.dropTableIfExists(table);
        }

        await knex.schema.createTable('eil_people', (table) => {
          columns.forEach((column) => table.integer(column).notNullable());
          table.string('name');
          table.primary(columns);
        });
        await knex.schema.createTable('eil_pets', (table) => {
          columns.forEach((column) => table.integer(column).notNullable());
          columns.forEach((column) => table.integer(`owner_${column}`));
          table.string('name');
          table.primary(columns);
        });
        await knex.schema.createTable('eil_friends', (table) => {
          columns.forEach((column) => table.integer(`from_${column}`));
          columns.forEach((column) => table.integer(`to_${column}`));
        });

        Person = class Person extends Model {
          static tableName = 'eil_people';
          static idColumn = columns;
          static relationMappings = () => ({
            pets: {
              relation: Model.HasManyRelation,
              modelClass: Pet,
              join: { from: refs('eil_people'), to: refs('eil_pets', 'owner_') },
            },
            friends: {
              relation: Model.ManyToManyRelation,
              modelClass: Person,
              join: {
                from: refs('eil_people'),
                through: {
                  from: refs('eil_friends', 'from_'),
                  to: refs('eil_friends', 'to_'),
                },
                to: refs('eil_people'),
              },
            },
          });
        };

        Pet = class Pet extends Model {
          static tableName = 'eil_pets';
          static idColumn = columns;
          static relationMappings = () => ({
            owner: {
              relation: Model.BelongsToOneRelation,
              modelClass: Person,
              join: { from: refs('eil_pets', 'owner_'), to: refs('eil_people') },
            },
          });
        };

        Person.knex(knex);
        Pet.knex(knex);
      });

      after(async () => {
        for (const table of tables) {
          await knex.schema.dropTableIfExists(table);
        }
      });

      beforeEach(async () => {
        const values = (prefix) =>
          Object.fromEntries(columns.map((column) => [`${prefix}${column}`, 1]));

        for (const table of tables) {
          await knex(table).delete();
        }

        await knex('eil_people').insert({ ...values(''), name: 'Ann' });
        await knex('eil_pets').insert({ ...values(''), ...values('owner_'), name: 'Rex' });
        await knex('eil_friends').insert({ ...values('from_'), ...values('to_') });
      });

      const readTables = () => Promise.all(tables.map((table) => knex(table)));

      for (const [owner, name] of [
        ['Person', 'pets'],
        ['Person', 'friends'],
        ['Pet', 'owner'],
      ]) {
        it(`${name}: relatedQuery().for([]) finds and changes no rows`, async () => {
          const Owner = owner === 'Person' ? Person : Pet;
          const query = () => Owner.relatedQuery(name).for([]);
          const before = await readTables();

          expect(await query()).to.eql([]);
          expect(await query().resultSize()).to.equal(0);
          expect(await query().patch({ name: 'New' })).to.equal(0);
          expect(await query().unrelate()).to.equal(0);
          expect(await query().unrelate().where('name', 'Ann')).to.equal(0);
          expect(await query().delete()).to.equal(0);
          expect(await readTables()).to.eql(before);
          expect(await Owner.relatedQuery(name).for([id])).to.have.length(1);
        });
      }

      for (const name of ['pets', 'friends']) {
        it(`${name}: relate([]) relates no rows`, async () => {
          const before = await readTables();
          const person = await Person.query().findById(id);

          expect(await person.$relatedQuery(name).relate([])).to.equal(0);
          expect(await Person.relatedQuery(name).for(id).relate([])).to.equal(0);
          expect(await readTables()).to.eql(before);
        });
      }

      for (const method of ['insert', 'insertAndFetch', 'insertGraph']) {
        it(`${method}([]) inserts no rows and resolves to an empty array`, async () => {
          const before = await readTables();
          const person = await Person.query().findById(id);
          const pet = await Pet.query().findById(id);

          expect(await Person.query()[method]([])).to.eql([]);
          expect(await person.$relatedQuery('pets')[method]([])).to.eql([]);
          expect(await person.$relatedQuery('friends')[method]([])).to.eql([]);
          expect(await pet.$relatedQuery('owner')[method]([])).to.eql([]);
          expect(await readTables()).to.eql(before);
        });
      }

      it('insert([]) with onConflict() and returning()', async () => {
        const query = () => Person.query().insert([]);

        expect(await query().onConflict(columns).ignore()).to.eql([]);
        expect(await query().onConflict(columns).merge()).to.eql([]);

        if (session.isPostgres()) {
          expect(await query().returning('*')).to.eql([]);
        }
      });

      it('relate([]) of a belongs-to-one relation throws', async () => {
        const before = await readTables();
        const pet = await Pet.query().findById(id);
        let error;

        try {
          await pet.$relatedQuery('owner').relate([]);
        } catch (err) {
          error = err;
        }

        expect(error.message).to.contain('needs an id, got an empty array');
        expect(await readTables()).to.eql(before);
      });
    });
  }
};
