const expect = require('expect.js');
const { Model } = require('../../../');

// On postgres, `insertAndFetch()`, `patchAndFetchById()` and the others read
// the written row with `returning *` in the write itself, instead of with a
// find query after it, unless something that only the find query runs could
// apply. The results are the same on every database.
module.exports = (session) => {
  describe('*AndFetch() with returning', () => {
    const knex = session.knex;
    const isPostgres = session.isPostgres();
    let queries = [];

    class Person extends Model {
      static tableName = 'afr_person';
    }

    // The find query runs `$afterFind()`, and `returning` doesn't.
    class PersonWithAfterFind extends Model {
      static tableName = 'afr_person';

      $afterFind() {
        this.found = true;
      }
    }

    class PersonWithStaticAfterFind extends Model {
      static tableName = 'afr_person';

      static afterFind({ result }) {
        for (const person of result) person.seen = true;
      }
    }

    class PersonWithAfterUpdate extends Model {
      static tableName = 'afr_person';

      static afterUpdate({ result }) {
        PersonWithAfterUpdate.results.push(result);
      }
    }

    // A query builder whose `onBuild()` filters finds, like a soft delete.
    class FilteringQueryBuilder extends Model.QueryBuilder {
      constructor(...args) {
        super(...args);
        this.onBuild((builder) => {
          if (builder.isFind()) builder.where('afr_person.age', '<', 100);
        });
      }
    }

    class FilteredPerson extends Model {
      static tableName = 'afr_person';
      static QueryBuilder = FilteringQueryBuilder;
    }

    // Only the queries of the table, not the ones that objection sends to
    // learn about the server, like MySQL's `auto_increment_increment`.
    // Without the one that reads the id column on MySQL, once for each table.
    const record = ({ sql }) => {
      if (sql.includes('afr_person') && !sql.startsWith('show full columns')) queries.push(sql);
    };

    // The properties of a model, in the order of their names.
    const plain = (model) => Object.fromEntries(Object.entries(model.toJSON()).sort());
    let adaId;
    let bobId;

    before(async () => {
      await knex.schema.dropTableIfExists('afr_person');
      await knex.schema.createTable('afr_person', (table) => {
        table.increments('id').primary();
        table.string('name');
        table.integer('age').notNullable().defaultTo(7);
      });
      knex.on('query', record);
    });

    after(async () => {
      knex.removeListener('query', record);
      await knex.schema.dropTableIfExists('afr_person');
    });

    beforeEach(async () => {
      await knex('afr_person').delete();
      await knex('afr_person').insert([
        { name: 'Ada', age: 30 },
        { name: 'Bob', age: 40 },
      ]);
      [adaId, bobId] = (await knex('afr_person').orderBy('id').select('id')).map((it) => it.id);
      queries = [];
    });

    // On postgres, one statement that reads the row back. Elsewhere, the
    // write and the find query.
    const oneStatementOnPostgres = () => {
      if (isPostgres) {
        expect(queries).to.have.length(1);
        expect(queries[0]).to.match(/ returning \*$/);
      } else {
        expect(queries).to.have.length(2);
      }
    };

    const writeAndFind = () => {
      expect(queries).to.have.length(2);
      expect(queries[0]).not.to.match(/returning \*/);
      expect(queries[1]).to.match(/^select /);
    };

    it('patchAndFetchById() returns the stored row', async () => {
      const person = await Person.query(knex).patchAndFetchById(adaId, { name: 'Ada L.' });

      expect(person).to.be.a(Person);
      expect(plain(person)).to.eql({ age: 30, id: adaId, name: 'Ada L.' });
      oneStatementOnPostgres();
    });

    it('patchAndFetchById() of a missing row returns undefined', async () => {
      expect(await Person.query(knex).patchAndFetchById(99, { name: 'x' })).to.be(undefined);
      expect(queries).to.have.length(1);
    });

    it('updateAndFetchById() and $query().patchAndFetch()', async () => {
      const updated = await Person.query(knex).updateAndFetchById(bobId, { name: 'Bo' });
      expect(plain(updated)).to.eql({ age: 40, id: bobId, name: 'Bo' });

      const ada = await Person.query(knex).findById(adaId);
      queries = [];
      const patched = await ada.$query(knex).patchAndFetch({ age: 31 });

      expect(plain(patched)).to.eql({ age: 31, id: adaId, name: 'Ada' });
      oneStatementOnPostgres();
    });

    it('insertAndFetch() returns the defaults of the database', async () => {
      const person = await Person.query(knex).insertAndFetch({ name: 'Cy' });

      expect(person.name).to.be('Cy');
      expect(person.age).to.be(7);
      expect(person.id).to.be.a('number');
      oneStatementOnPostgres();
    });

    it('insertAndFetch() of many rows', async () => {
      // Each row has an age: a batch insert on SQLite writes NULL for a
      // missing column, not its default.
      const people = await Person.query(knex).insertAndFetch([
        { name: 'Cy', age: 8 },
        { name: 'Di', age: 9 },
      ]);

      expect(people.map((it) => [it.name, it.age])).to.eql([
        ['Cy', 8],
        ['Di', 9],
      ]);
      expect(people[0].id).to.be.a('number');
      oneStatementOnPostgres();
    });

    it('the afterUpdate hook gets the number of updated rows', async () => {
      PersonWithAfterUpdate.results = [];
      await PersonWithAfterUpdate.query(knex).patchAndFetchById(adaId, { name: 'x' });
      await PersonWithAfterUpdate.query(knex).patchAndFetchById(99, { name: 'x' });

      // An array on some databases, as without `returning`.
      expect(PersonWithAfterUpdate.results.map((it) => [].concat(it)[0])).to.eql([1, 0]);
    });

    it('keeps the find query for a $afterFind() hook', async () => {
      const inserted = await PersonWithAfterFind.query(knex).insertAndFetch({ name: 'Cy' });
      expect(inserted.found).to.be(true);
      writeAndFind();

      queries = [];
      const patched = await PersonWithAfterFind.query(knex).patchAndFetchById(adaId, { name: 'x' });
      expect(patched.found).to.be(true);
      writeAndFind();
    });

    it('keeps the find query for a static afterFind hook', async () => {
      const patched = await PersonWithStaticAfterFind.query(knex).patchAndFetchById(adaId, {
        name: 'x',
      });

      expect(patched.seen).to.be(true);
      writeAndFind();
    });

    it("keeps the find query for the query builder's onBuild()", async () => {
      // The find query leaves the row out, so nothing is returned.
      const patched = await FilteredPerson.query(knex).patchAndFetchById(adaId, { age: 120 });

      expect(patched).to.be(undefined);
      writeAndFind();
    });

    it('keeps the find query for hooks of the context', async () => {
      await Person.query(knex)
        .context({ runAfter: (result) => result })
        .patchAndFetchById(adaId, { name: 'x' });

      writeAndFind();
    });

    it('keeps the find query for the selects of the query', async () => {
      const person = await Person.query(knex)
        .patchAndFetchById(adaId, { age: 32 })
        .select('id', 'age');

      expect(plain(person)).to.eql({ age: 32, id: adaId });
      writeAndFind();
    });

    it('keeps the find query for onConflict()', async () => {
      // The stored row of the ignored model.
      const person = await Person.query(knex)
        .insertAndFetch({ id: adaId, name: 'Other' })
        .onConflict('id')
        .ignore();

      expect(person.name).to.be('Ada');
    });

    it('keeps the find query for castTo()', async () => {
      const person = await Person.query(knex)
        .patchAndFetchById(adaId, { name: 'x' })
        .castTo(PersonWithAfterFind);

      expect(person.name).to.be('x');
      writeAndFind();
    });
  });
};
