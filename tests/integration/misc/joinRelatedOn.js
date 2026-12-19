const expect = require('expect.js');
const { Model } = require('../../../');

// The `on` option of `joinRelated()` adds conditions to the `ON` clause of a
// joined table, so that a left join can filter the related rows by the columns
// of their owner without dropping the owners.
module.exports = (session) => {
  describe('joinRelated() with the on option', () => {
    let knex = null;

    class Tag extends Model {
      static get tableName() {
        return 'onTag';
      }
    }

    class Pet extends Model {
      static get tableName() {
        return 'onPet';
      }
    }

    class Person extends Model {
      static get tableName() {
        return 'onPerson';
      }

      static get relationMappings() {
        return {
          pets: {
            relation: Model.HasManyRelation,
            modelClass: Pet,
            join: { from: 'onPerson.id', to: 'onPet.ownerId' },
          },

          children: {
            relation: Model.HasManyRelation,
            modelClass: Person,
            join: { from: 'onPerson.id', to: 'onPerson.parentId' },
          },

          tags: {
            relation: Model.ManyToManyRelation,
            modelClass: Tag,
            join: {
              from: 'onPerson.id',
              through: { from: 'onPersonTag.personId', to: 'onPersonTag.tagId' },
              to: 'onTag.id',
            },
          },
        };
      }
    }

    const tables = ['onPersonTag', 'onTag', 'onPet', 'onPerson'];

    before(async () => {
      knex = session.knex;

      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('onPerson', (table) => {
        table.integer('id').primary();
        table.integer('parentId');
        table.string('name');
        table.integer('age');
      });

      await knex.schema.createTable('onPet', (table) => {
        table.integer('id').primary();
        table.integer('ownerId');
        table.string('name');
        table.string('species');
        table.integer('age');
      });

      await knex.schema.createTable('onTag', (table) => {
        table.integer('id').primary();
        table.string('name');
      });

      await knex.schema.createTable('onPersonTag', (table) => {
        table.integer('personId');
        table.integer('tagId');
      });

      await knex('onPerson').insert([
        { id: 1, parentId: null, name: 'Ann', age: 30 },
        { id: 2, parentId: null, name: 'Bob', age: 10 },
        { id: 3, parentId: 1, name: 'Cid', age: 4 },
      ]);

      await knex('onPet').insert([
        { id: 1, ownerId: 1, name: 'Rex', species: 'dog', age: 5 },
        { id: 2, ownerId: 1, name: 'Tom', species: 'cat', age: 40 },
        { id: 3, ownerId: 2, name: 'Fido', species: 'dog', age: 5 },
        { id: 4, ownerId: 3, name: 'Kit', species: 'cat', age: 2 },
        { id: 5, ownerId: 3, name: 'Old', species: 'cat', age: 9 },
      ]);

      await knex('onTag').insert([
        { id: 1, name: 'a' },
        { id: 2, name: 'b' },
      ]);

      await knex('onPersonTag').insert([
        { personId: 1, tagId: 1 },
        { personId: 1, tagId: 2 },
        { personId: 2, tagId: 1 },
      ]);
    });

    after(async () => {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    // By owner, then by the joined name with null first. Databases sort nulls
    // differently.
    const rows = async (query) => {
      const result = await query.castTo(Object);

      return result.sort(
        (a, b) =>
          a.id - b.id ||
          (a.joined === null ? -1 : b.joined === null ? 1 : a.joined.localeCompare(b.joined)),
      );
    };

    it('should filter the related rows by a column of their owner and keep the owners', async () => {
      const result = await rows(
        Person.query(knex)
          .leftJoinRelated('pets', {
            on: { pets: (join) => join.on('pets.age', '>', 'onPerson.age') },
          })
          .select('onPerson.id', 'pets.name as joined')
          .whereNull('onPerson.parentId'),
      );

      // Ann (30) has Tom (40) but not Rex (5). Bob (10) has no older pet.
      expect(result).to.eql([
        { id: 1, joined: 'Tom' },
        { id: 2, joined: null },
      ]);
    });

    it('should keep an orOn() of a condition to the rows of the owner', async () => {
      const result = await rows(
        Person.query(knex)
          .leftJoinRelated('pets', {
            on: {
              pets: (join) =>
                join.on('pets.age', '>', Person.ref('age')).orOnVal('pets.species', 'dog'),
            },
          })
          .select('onPerson.id', 'pets.name as joined')
          .whereNull('onPerson.parentId'),
      );

      // Without the group, `or species = 'dog'` would join every dog to every
      // person: Fido to Ann and Rex to Bob.
      expect(result).to.eql([
        { id: 1, joined: 'Rex' },
        { id: 1, joined: 'Tom' },
        { id: 2, joined: 'Fido' },
      ]);
    });

    it('should add conditions to a nested join by its alias', async () => {
      const result = await rows(
        Person.query(knex)
          .leftJoinRelated('children.pets', {
            on: { 'children:pets': (join) => join.onVal('children:pets.age', '>', 5) },
          })
          .select('onPerson.id', 'children:pets.name as joined')
          .whereNull('onPerson.parentId'),
      );

      expect(result).to.eql([
        { id: 1, joined: 'Old' },
        { id: 2, joined: null },
      ]);
    });

    it('should add conditions to the join of the related table of a many-to-many relation', async () => {
      const result = await rows(
        Person.query(knex)
          .leftJoinRelated('tags', { on: { tags: (join) => join.onVal('tags.name', 'b') } })
          .select('onPerson.id', 'tags.name as joined'),
      );

      // Ann's row of the join table to tag 'a' finds no tag.
      expect(result).to.eql([
        { id: 1, joined: null },
        { id: 1, joined: 'b' },
        { id: 2, joined: null },
        { id: 3, joined: null },
      ]);
    });

    it('should take the alias of the alias option, and combine the conditions of two calls', async () => {
      const result = await rows(
        Person.query(knex)
          .leftJoinRelated('pets', {
            alias: 'p',
            on: { p: (join) => join.onVal('p.species', 'cat') },
          })
          .leftJoinRelated('pets', {
            alias: 'p',
            on: { p: (join) => join.onVal('p.age', '<', 10) },
          })
          .select('onPerson.id', 'p.name as joined'),
      );

      expect(result).to.eql([
        { id: 1, joined: null },
        { id: 2, joined: null },
        { id: 3, joined: 'Kit' },
        { id: 3, joined: 'Old' },
      ]);
    });

    it('should bind the values of the conditions', () => {
      const value = "dog' or '1' = '1";
      const { sql, bindings } = Person.query(knex)
        .leftJoinRelated('pets', { on: { pets: (join) => join.onVal('pets.species', value) } })
        .toKnexQuery()
        .toSQL();

      expect(sql).to.not.contain(value);
      expect(bindings).to.contain(value);
    });

    it('should add nothing for a callback that adds no conditions', async () => {
      const query = Person.query(knex)
        .leftJoinRelated('pets', { on: { pets: () => {} } })
        .select('onPerson.id', 'pets.name as joined')
        .where('onPerson.id', 2);

      expect(query.toKnexQuery().toSQL().sql).to.not.match(/ and\s*(where|$)/i);
      expect(await query.castTo(Object)).to.eql([{ id: 2, joined: 'Fido' }]);
    });

    it('should throw for a table that the query does not join', async () => {
      const error = await Person.query(knex)
        .leftJoinRelated('pets', { on: { pet: (join) => join.onVal('pet.age', 1) } })
        .catch((err) => err);

      expect(error.message).to.equal(
        'joinRelated(): the on option has conditions for the table "pet", which isn\'t joined. The joined tables are "pets".',
      );
    });

    it('should throw for an on option that is not an object of functions', async () => {
      const notFunction = await Person.query(knex)
        .leftJoinRelated('pets', { on: { pets: 'age > 1' } })
        .catch((err) => err);

      const notObject = await Person.query(knex)
        .leftJoinRelated('pets', { on: (join) => join.onVal('pets.age', 1) })
        .catch((err) => err);

      expect(notFunction.message).to.equal(
        'joinRelated(): on.pets must be a function that adds conditions to the join.',
      );
      expect(notObject.message).to.equal(
        'joinRelated(): the on option must be an object of functions by the alias of a joined table.',
      );
    });
  });
};
