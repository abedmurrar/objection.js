const expect = require('expect.js');
const { Model } = require('../../../');

// MySQL and MariaDB have no FULL OUTER JOIN: `fullOuterJoin()` throws there
// when it's built, and the union of a left and a right join that the error and
// the docs suggest gives the same rows as a full outer join elsewhere.
module.exports = (session) => {
  describe('fullOuterJoin()', () => {
    const knex = session.knex;
    let queries = [];

    class Pet extends Model {
      static tableName = 'foj_pet';
    }

    class Person extends Model {
      static tableName = 'foj_person';

      static relationMappings = {
        pets: {
          relation: Model.HasManyRelation,
          modelClass: Pet,
          join: { from: 'foj_person.id', to: 'foj_pet.ownerId' },
        },
      };
    }

    const onQuery = (query) => {
      if (/foj_/.test(query.sql)) {
        queries.push(query.sql);
      }
    };

    // Ada has a pet, Bob has none, and Rex has no owner in the table.
    const expected = [
      { person: 'Ada', pet: 'Fido' },
      { person: 'Bob', pet: null },
      { person: null, pet: 'Rex' },
    ];

    const sorted = (rows) =>
      rows
        .map(({ person, pet }) => ({ person, pet }))
        .sort((a, b) => `${a.person}:${a.pet}`.localeCompare(`${b.person}:${b.pet}`));

    before(async () => {
      await knex.schema.dropTableIfExists('foj_pet');
      await knex.schema.dropTableIfExists('foj_person');
      await knex.schema.createTable('foj_person', (table) => {
        table.integer('id').primary();
        table.string('name');
      });
      await knex.schema.createTable('foj_pet', (table) => {
        table.integer('id').primary();
        table.integer('ownerId');
        table.string('name');
      });
      await knex('foj_person').insert([
        { id: 1, name: 'Ada' },
        { id: 2, name: 'Bob' },
      ]);
      await knex('foj_pet').insert([
        { id: 1, ownerId: 1, name: 'Fido' },
        { id: 2, ownerId: 9, name: 'Rex' },
      ]);

      Person.knex(knex);
      Pet.knex(knex);
      knex.on('query', onQuery);
    });

    beforeEach(() => {
      queries = [];
    });

    after(async () => {
      knex.off('query', onQuery);
      await knex.schema.dropTableIfExists('foj_pet');
      await knex.schema.dropTableIfExists('foj_person');
    });

    const select = (query) => query.select('foj_person.name as person', 'foj_pet.name as pet');

    if (session.isMySql()) {
      it('should throw before anything is sent to MySQL or MariaDB', async () => {
        for (const query of [
          () => select(Person.query().fullOuterJoin('foj_pet', 'foj_pet.ownerId', 'foj_person.id')),
          () => select(Person.query().fullOuterJoinRelated('pets')),
        ]) {
          let error = null;

          try {
            await query();
          } catch (err) {
            error = err;
          }

          expect(error && error.message).to.match(
            /^fullOuterJoin\(\): (MySQL|MariaDB) has no FULL OUTER JOIN\./,
          );
        }

        expect(queries).to.eql([]);
      });
    } else {
      it('should give the rows of both sides', async () => {
        const viaJoin = await select(
          Person.query().fullOuterJoin('foj_pet', 'foj_pet.ownerId', 'foj_person.id'),
        );
        // The related table is named after the relation.
        const viaRelation = await Person.query()
          .select('foj_person.name as person', 'pets.name as pet')
          .fullOuterJoinRelated('pets');

        expect(sorted(viaJoin)).to.eql(expected);
        expect(sorted(viaRelation.map((row) => ({ person: row.person, pet: row.pet })))).to.eql(
          expected,
        );
      });
    }

    it('should give the same rows with a union of a left and a right join', async () => {
      const rows = await select(
        Person.query().leftJoin('foj_pet', 'foj_pet.ownerId', 'foj_person.id'),
      ).union(
        select(
          Person.query()
            .rightJoin('foj_pet', 'foj_pet.ownerId', 'foj_person.id')
            .whereNull('foj_person.id'),
        ),
      );

      expect(sorted(rows)).to.eql(expected);
    });
  });
};
