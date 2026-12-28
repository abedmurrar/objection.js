const { expect } = require('chai');
const { Model } = require('../../../');

module.exports = (session) => {
  describe('*AndFetch() of a row that the update moves', () => {
    let Person;
    let Tag;

    const TABLES = ['movedPeopleTags', 'movedPeople', 'movedTags'];
    const dropTables = async () => {
      for (const table of TABLES) {
        await session.knex.schema.dropTableIfExists(table);
      }
    };

    before(async () => {
      const { schema } = session.knex;

      await dropTables();
      await schema.createTable('movedPeople', (table) => {
        table.integer('id').primary();
        table.integer('parentId');
        table.string('name');
      });
      await schema.createTable('movedTags', (table) => {
        table.integer('id').primary();
        table.string('name');
      });
      await schema.createTable('movedPeopleTags', (table) => {
        table.integer('personId');
        table.integer('tagId').references('movedTags.id').onUpdate('cascade');
        table.string('role');
      });

      Tag = class Tag extends Model {
        static tableName = 'movedTags';
      };

      Person = class Person extends Model {
        static tableName = 'movedPeople';
        static relationMappings = () => ({
          children: {
            relation: Model.HasManyRelation,
            modelClass: Person,
            join: { from: 'movedPeople.id', to: 'movedPeople.parentId' },
          },
          tags: {
            relation: Model.ManyToManyRelation,
            modelClass: Tag,
            join: {
              from: 'movedPeople.id',
              through: {
                from: 'movedPeopleTags.personId',
                to: 'movedPeopleTags.tagId',
                extra: ['role'],
              },
              to: 'movedTags.id',
            },
          },
        });
      };

      Person.knex(session.knex);
      Tag.knex(session.knex);
    });

    after(dropTables);

    beforeEach(async () => {
      for (const table of TABLES) {
        await session.knex(table).delete();
      }

      await session.knex('movedPeople').insert([
        { id: 1, parentId: null, name: 'Ann' },
        { id: 2, parentId: 1, name: 'Ben' },
      ]);
      await session.knex('movedTags').insert({ id: 1, name: 'a' });
      await session.knex('movedPeopleTags').insert({ personId: 1, tagId: 1, role: 'x' });
    });

    // PostgreSQL returns the row from the update when nothing hooks into finds.
    const classes = () => [
      Person,
      class HookedPerson extends Person {
        static afterFind() {}
      },
    ];

    it('should return the row with its new id', async () => {
      for (const PersonClass of classes()) {
        const person = await PersonClass.query().patchAndFetchById(2, { id: 9 });
        expect(person.toJSON()).to.eql({ id: 9, parentId: 1, name: 'Ben' });

        const patched = await person.$query().patchAndFetch({ id: 2 });
        expect(patched.toJSON()).to.eql({ id: 2, parentId: 1, name: 'Ben' });
        expect(person.toJSON()).to.eql({ id: 2, parentId: 1, name: 'Ben' });
      }
    });

    it('should return a row that leaves the relation', async () => {
      const ann = await Person.query().findById(1);
      const ben = await ann.$relatedQuery('children').patchAndFetchById(2, { parentId: null });

      expect(ben.toJSON()).to.eql({ id: 2, parentId: null, name: 'Ben' });
      expect(await ann.$relatedQuery('children').patchAndFetchById(2, { name: 'Bo' })).to.equal(
        undefined,
      );
      expect((await Person.query().findById(2)).name).to.equal('Ben');
    });

    it('should not return a row that the filters of the context hide', async () => {
      const ben = await Person.query()
        .patchAndFetchById(2, { name: 'hidden' })
        .context({ onBuild: (query) => query.whereNot('name', 'hidden') });

      expect(ben).to.equal(undefined);
      expect((await Person.query().findById(2)).name).to.equal('hidden');
    });

    it('should return the extras of a many-to-many relation', async () => {
      const ann = await Person.query().findById(1);
      const tags = () => ann.$relatedQuery('tags');

      expect((await tags().patchAndFetchById(1, { name: 'b' })).toJSON()).to.eql({
        id: 1,
        name: 'b',
        role: 'x',
      });
      // The foreign key gives the join row the new id.
      expect((await tags().patchAndFetchById(1, { id: 5 })).toJSON()).to.eql({
        id: 5,
        name: 'b',
        role: 'x',
      });
    });
  });
};
