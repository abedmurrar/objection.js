const expect = require('expect.js');
const { Model, raw } = require('../../../');

// A query that reads a `with()` by its name in `from()`. The name exists in that query
// only, so the relations read the tables of their models: also those that lead to the
// model of the query.
module.exports = (session) => {
  describe('relations of a query that reads a with()', () => {
    const { knex } = session;

    class Person extends Model {
      static tableName = 'rw_people';
      static relationMappings = () => ({
        boss: {
          relation: Model.BelongsToOneRelation,
          modelClass: Person,
          join: { from: 'rw_people.bossId', to: 'rw_people.id' },
        },
        team: {
          relation: Model.HasManyRelation,
          modelClass: Person,
          join: { from: 'rw_people.id', to: 'rw_people.bossId' },
        },
        pets: {
          relation: Model.HasManyRelation,
          modelClass: Pet,
          join: { from: 'rw_people.id', to: 'rw_pets.ownerId' },
        },
      });
    }

    class Pet extends Model {
      static tableName = 'rw_pets';
      static relationMappings = () => ({
        owner: {
          relation: Model.BelongsToOneRelation,
          modelClass: Person,
          join: { from: 'rw_pets.ownerId', to: 'rw_people.id' },
        },
      });
    }

    const TABLES = ['rw_pets', 'rw_people'];
    const dropTables = async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async () => {
      await dropTables();
      await knex.schema.createTable('rw_people', (table) => {
        table.integer('id').primary();
        table.integer('bossId');
        table.string('name', 10);
      });
      await knex.schema.createTable('rw_pets', (table) => {
        table.integer('id').primary();
        table.integer('ownerId');
        table.string('name', 10);
      });
      // 1 > 2 > 3, and 1 > 4
      await knex('rw_people').insert([
        { id: 1, bossId: null, name: 'Ada' },
        { id: 2, bossId: 1, name: 'Sam' },
        { id: 3, bossId: 2, name: 'Nina' },
        { id: 4, bossId: 1, name: 'Lia' },
      ]);
      await knex('rw_pets').insert([
        { id: 1, ownerId: 2, name: 'Rex' },
        { id: 2, ownerId: 3, name: 'Tom' },
      ]);
    });

    after(dropTables);

    // Sam and Nina, whose bosses are Ada and Sam.
    const some = () => Person.query(knex).whereIn('id', [2, 3]);

    const QUERIES = {
      'from(name as table)': () =>
        Person.query(knex).with('some', some()).from('some as rw_people').orderBy('rw_people.id'),
      'from(name)': () => Person.query(knex).with('some', some()).from('some').orderBy('some.id'),
      'from(name as alias)': () =>
        Person.query(knex).with('some', some()).from('some as s').orderBy('s.id'),
      'from() before with()': () =>
        Person.query(knex).from('some').with('some', some()).orderBy('some.id'),
      'withRecursive()': () =>
        Person.query(knex)
          .withRecursive(
            'some',
            Person.query()
              .where('rw_people.id', 2)
              .unionAll(
                Person.query().select('rw_people.*').join('some', 'rw_people.bossId', 'some.id'),
              ),
          )
          .from('some')
          .orderBy('some.id'),
    };

    const nameOf = (person) => person && person.name;

    for (const [name, query] of Object.entries(QUERIES)) {
      describe(name, () => {
        for (const method of ['withGraphFetched', 'withGraphJoined']) {
          it(`should load them with ${method}()`, async () => {
            const people = await query()[method]('[boss.pets, team, pets.owner.boss]');

            expect(people.map(nameOf)).to.eql(['Sam', 'Nina']);
            expect(people.map(({ boss }) => nameOf(boss))).to.eql(['Ada', 'Sam']);
            expect(people.map(({ boss }) => boss.pets.map(nameOf))).to.eql([[], ['Rex']]);
            expect(people.map(({ team }) => team.map(nameOf))).to.eql([['Nina'], []]);
            expect(people.map(({ pets }) => pets[0].owner.boss.name)).to.eql(['Ada', 'Sam']);
          });
        }

        it('should join them with joinRelated()', async () => {
          const people = await query().joinRelated('boss').where('boss.name', 'Ada');
          expect(people.map(nameOf)).to.eql(['Sam']);
        });

        it('should load them for a page', async () => {
          const { results, total } = await query().withGraphJoined('boss').page(1, 1);

          expect(total).to.equal(2);
          expect(results.map(({ boss }) => nameOf(boss))).to.eql(['Sam']);
        });
      });
    }

    it('should join them in the with()', async () => {
      const people = await Person.query(knex)
        .with('some', some())
        .with('bosses', Person.query().from('some').joinRelated('boss').select('boss.*'))
        .from('bosses as rw_people')
        .orderBy('rw_people.id');

      expect(people.map(nameOf)).to.eql(['Ada', 'Sam']);
    });

    it('should join a with() that the modifier of a relation reads', async () => {
      const people = await Person.query(knex)
        .with('some', some())
        .from('some')
        .joinRelated('boss(some)')
        .modifiers({ some: (query) => query.from('some') });

      expect(people.map(nameOf)).to.eql(['Nina']);
    });

    it('should read another table for all queries of the model', async () => {
      await knex.schema.raw(
        knex
          .raw('create view ?? as select * from ?? where ?? > 1', ['rw_view', 'rw_people', 'id'])
          .toQuery(),
      );

      try {
        const people = await Person.query(knex)
          .with('others', some())
          .from('rw_view')
          .whereIn('rw_view.id', raw('(select ?? from ??)', ['id', 'others']))
          .withGraphFetched('boss')
          .orderBy('rw_view.id');

        expect(people.map(nameOf)).to.eql(['Sam', 'Nina']);
        // Ada isn't in the view.
        expect(people.map(({ boss }) => nameOf(boss))).to.eql([null, 'Sam']);
      } finally {
        await knex.schema.raw(knex.raw('drop view ??', ['rw_view']).toQuery());
      }
    });
  });
};
