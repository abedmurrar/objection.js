const expect = require('expect.js');
const { Model } = require('../../../');

// SQLite has no `DEFAULT` in the values of an insert, so an insert of rows
// that don't all have the same columns wrote `NULL` into the columns some of
// them leave out, instead of their defaults, or failed on `not null`. The rows
// are now inserted in one statement per set of columns there. Graph inserts
// insert the rows of a table in batches of 100 on SQLite too, like on postgres
// and MySQL, instead of one statement per row.
module.exports = (session) => {
  describe('inserts of rows with different columns', () => {
    const knex = session.knex;
    let queries = [];

    class Pet extends Model {
      static tableName = 'icg_pet';
    }

    class Person extends Model {
      static tableName = 'icg_person';

      static relationMappings = {
        pets: {
          relation: Model.HasManyRelation,
          modelClass: Pet,
          join: { from: 'icg_person.id', to: 'icg_pet.ownerId' },
        },
      };
    }

    const onQuery = (query) => {
      if (/icg_/.test(query.sql)) {
        queries.push(query.sql);
      }
    };

    const plain = (rows) =>
      rows.map(({ id, name, age, tag, ownerId }) =>
        JSON.parse(JSON.stringify({ id, name, age, tag, ownerId })),
      );

    before(async () => {
      await knex.schema.dropTableIfExists('icg_pet');
      await knex.schema.dropTableIfExists('icg_person');
      await knex.schema.createTable('icg_person', (table) => {
        table.increments('id');
        table.string('name');
        table.integer('age').notNullable().defaultTo(7);
        table.string('tag').defaultTo('x');
      });
      await knex.schema.createTable('icg_pet', (table) => {
        table.increments('id');
        table.integer('ownerId');
        table.string('name');
        table.integer('age').notNullable().defaultTo(1);
      });

      Person.knex(knex);
      Pet.knex(knex);
      knex.on('query', onQuery);
    });

    beforeEach(async () => {
      await knex('icg_pet').delete();
      await knex('icg_person').delete();
      queries = [];
    });

    after(async () => {
      knex.off('query', onQuery);
      await knex.schema.dropTableIfExists('icg_pet');
      await knex.schema.dropTableIfExists('icg_person');
    });

    it('should write the defaults of the columns that some rows leave out', async () => {
      const people = await Person.query().insert([
        { name: 'a' },
        { name: 'b', age: 3 },
        { name: 'c', tag: 'y' },
        { name: 'd' },
        { name: 'e', age: 5 },
      ]);

      // The models come back in the order they were given, each with the id
      // of its own row.
      expect(people.map((person) => person.name)).to.eql(['a', 'b', 'c', 'd', 'e']);

      const rows = await Person.query().orderBy('name');
      expect(plain(rows).map(({ name, age, tag }) => ({ name, age, tag }))).to.eql([
        { name: 'a', age: 7, tag: 'x' },
        { name: 'b', age: 3, tag: 'x' },
        { name: 'c', age: 7, tag: 'y' },
        { name: 'd', age: 7, tag: 'x' },
        { name: 'e', age: 5, tag: 'x' },
      ]);

      const idsByName = Object.fromEntries(rows.map((row) => [row.name, row.id]));
      expect(people.map((person) => person.id)).to.eql(
        ['a', 'b', 'c', 'd', 'e'].map((name) => idsByName[name]),
      );

      if (session.isSqlite()) {
        // One statement for each set of columns.
        expect(queries.filter((sql) => /^insert/.test(sql))).to.have.length(3);
      }
    });

    if (session.isSqlite()) {
      // The example of the insert() docs: the ids follow the statements, one
      // for each set of columns, not the order of the array.
      it('should give the ids in the order of the statements', async () => {
        const [a, b, c] = await Person.query().insert([
          { name: 'a' },
          { name: 'b', age: 3 },
          { name: 'c' },
        ]);

        expect([a.name, b.name, c.name]).to.eql(['a', 'b', 'c']);
        expect(c.id).to.equal(a.id + 1);
        expect(b.id).to.equal(a.id + 2);
        expect((await Person.query().findById(b.id)).name).to.equal('b');
        expect((await Person.query().findById(c.id)).name).to.equal('c');
      });
    }

    // A batch insert on MySQL and MariaDB rejects rows of which only some have
    // an id.
    if (session.isPostgres() || session.isSqlite()) {
      it('should match the rows of models with and without ids', async () => {
        const people = await Person.query().insert([
          { name: 'a' },
          { id: 1000, name: 'b', age: 3 },
          { name: 'c', age: 4 },
          { id: 2000, name: 'd' },
        ]);

        const rows = await Person.query();
        const idsByName = Object.fromEntries(rows.map((row) => [row.name, row.id]));

        expect(people.map((person) => [person.name, person.id])).to.eql(
          ['a', 'b', 'c', 'd'].map((name) => [name, idsByName[name]]),
        );
        expect(idsByName.b).to.equal(1000);
        expect(idsByName.d).to.equal(2000);
      });
    }

    it('should group the rows by the columns that $beforeInsert() leaves them', async () => {
      class TaggedPerson extends Person {
        $beforeInsert() {
          if (this.name.startsWith('t')) {
            this.tag = 'from hook';
          }
        }
      }

      await TaggedPerson.query().insert([{ name: 'a' }, { name: 'tb' }, { name: 'c' }]);

      const rows = await Person.query().orderBy('name');
      expect(rows.map((row) => [row.name, row.tag])).to.eql([
        ['a', 'x'],
        ['c', 'x'],
        ['tb', 'from hook'],
      ]);
    });

    it('should insert a graph whose rows have different columns', async () => {
      const [ada, bob] = await Person.query().insertGraph([
        { name: 'ada', pets: [{ name: 'p1' }, { name: 'p2', age: 4 }, { name: 'p3' }] },
        { name: 'bob', age: 30, pets: [{ name: 'p4', age: 5 }, { name: 'p5' }] },
      ]);

      const pets = await Pet.query().orderBy('name');
      expect(pets.map((pet) => [pet.name, pet.age, pet.ownerId])).to.eql([
        ['p1', 1, ada.id],
        ['p2', 4, ada.id],
        ['p3', 1, ada.id],
        ['p4', 5, bob.id],
        ['p5', 1, bob.id],
      ]);
      expect(ada.pets.map((pet) => pet.id)).to.eql(
        ['p1', 'p2', 'p3'].map((name) => pets.find((pet) => pet.name === name).id),
      );
      expect((await Person.query().findById(ada.id)).age).to.equal(7);
    });

    it('should insert the rows of a table of a graph in batches', async () => {
      const graph = Array.from({ length: 150 }, (_, i) => ({
        name: `person ${i}`,
        pets: [{ name: `pet ${i}` }, { name: `old pet ${i}`, age: 9 }],
      }));

      const people = await Person.query().insertGraph(graph);

      for (const person of people) {
        const i = person.name.slice('person '.length);
        expect(person.pets.map((pet) => [pet.name, pet.ownerId])).to.eql([
          [`pet ${i}`, person.id],
          [`old pet ${i}`, person.id],
        ]);
      }

      const pets = await Pet.query().withGraphFetched('[]');
      expect(pets).to.have.length(300);

      for (const pet of pets) {
        const owner = people.find((person) => person.id === pet.ownerId);
        expect(pet.name.endsWith(owner.name.slice('person'.length))).to.be(true);
      }

      const inserts = queries.filter((sql) => /^insert/.test(sql)).length;

      if (session.isPostgres() || session.isMySql() || session.isSqlite()) {
        // 2 batches of people, and 2 batches for each of the 2 sets of columns
        // of the pets on SQLite, which inserted 450 rows one at a time.
        expect(inserts).to.be.lessThan(10);
      }
    });
  });
};
