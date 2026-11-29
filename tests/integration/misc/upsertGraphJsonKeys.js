const expect = require('expect.js');
const { Model, raw } = require('../../../');

// upsertGraph() with relations through keys in json paths (dito #415, #488).
// From ditojs/objection 200de19b and 36471aa9.
module.exports = (session) => {
  if (!session.isPostgres() && !session.isMySql()) {
    return;
  }

  describe('upsertGraph() with keys in json paths', () => {
    const knex = session.knex;

    class Pet extends Model {
      static get tableName() {
        return 'json_key_pet';
      }

      static get jsonAttributes() {
        return ['data'];
      }

      static get relationMappings() {
        return {
          owner: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'json_key_pet.data:ownerId', to: 'json_key_person.id' },
          },
        };
      }
    }

    class Person extends Model {
      static get tableName() {
        return 'json_key_person';
      }

      static get relationMappings() {
        return {
          pets: {
            relation: Model.HasManyRelation,
            modelClass: Pet,
            join: { from: 'json_key_person.id', to: 'json_key_pet.data:ownerId' },
          },
          sitted: {
            relation: Model.HasManyRelation,
            modelClass: Pet,
            join: { from: 'json_key_person.id', to: 'json_key_pet.data:sitterId' },
          },
        };
      }
    }

    before(async () => {
      await knex.schema
        .dropTableIfExists('json_key_pet')
        .dropTableIfExists('json_key_person')
        .createTable('json_key_person', (table) => {
          table.integer('id').primary();
        })
        .createTable('json_key_pet', (table) => {
          table.integer('id').primary();
          table.string('name');
          table.jsonb('data');
        });
    });

    beforeEach(async () => {
      await knex('json_key_pet').delete();
      await knex('json_key_person').delete();
    });

    after(() => knex.schema.dropTableIfExists('json_key_pet').dropTableIfExists('json_key_person'));

    it('should keep the other values of a json column that it relates a row through (#415)', async () => {
      await knex('json_key_person').insert([{ id: 1 }, { id: 2 }]);
      await knex('json_key_pet').insert({
        id: 3,
        data: JSON.stringify({ ownerId: 1, color: 'red' }),
      });

      await Person.query(knex).upsertGraph({ id: 2, sitted: [{ id: 3 }] }, { relate: true });

      const { data } = await Pet.query(knex).findById(3);
      expect(data).to.eql({ ownerId: 1, color: 'red', sitterId: 2 });
    });

    it('should show the json column of a key to hooks as the graph gives it (#488)', async () => {
      const hookData = [];

      class HookedPet extends Pet {
        $beforeUpdate() {
          hookData.push({ keys: Object.keys(this), data: this.data });
        }
      }

      await knex('json_key_person').insert([{ id: 1 }, { id: 2 }]);
      await knex('json_key_pet').insert({
        id: 3,
        data: JSON.stringify({ ownerId: 1, color: 'red' }),
      });

      await HookedPet.query(knex).upsertGraph({ id: 3, owner: { id: 2 } }, { relate: true });

      expect(hookData).to.eql([{ keys: ['id', 'owner', 'data'], data: { ownerId: 2 } }]);
      const { data } = await Pet.query(knex).findById(3);
      expect(data).to.eql({ ownerId: 2, color: 'red' });
    });

    it('should keep the key path update when a hook writes another column (#488)', async () => {
      class HookedPet extends Pet {
        $beforeUpdate() {
          this.name = raw('?', ['hooked']);
        }
      }

      await knex('json_key_person').insert([{ id: 1 }, { id: 2 }]);
      await knex('json_key_pet').insert({
        id: 3,
        data: JSON.stringify({ ownerId: 1, color: 'red' }),
      });

      await HookedPet.query(knex).upsertGraph({ id: 3, owner: { id: 2 } }, { relate: true });

      const { name, data } = await Pet.query(knex).findById(3);
      expect({ name, data }).to.eql({ name: 'hooked', data: { ownerId: 2, color: 'red' } });
    });

    it('should write the json column of a key that a hook changes (#488)', async () => {
      class HookedPet extends Pet {
        $beforeUpdate() {
          this.data.color = 'blue';
        }
      }

      await knex('json_key_person').insert([{ id: 1 }, { id: 2 }]);
      await knex('json_key_pet').insert({ id: 3, data: JSON.stringify({ ownerId: 1 }) });

      await HookedPet.query(knex).upsertGraph({ id: 3, owner: { id: 2 } }, { relate: true });

      const { data } = await Pet.query(knex).findById(3);
      expect(data).to.eql({ ownerId: 2, color: 'blue' });
    });

    it('should keep the other values of a json column that it relates a row through with update', async () => {
      await knex('json_key_person').insert([{ id: 1 }, { id: 2 }]);
      await knex('json_key_pet').insert({
        id: 3,
        data: JSON.stringify({ ownerId: 1, color: 'red' }),
      });

      await Person.query(knex).upsertGraph(
        { id: 2, sitted: [{ id: 3 }] },
        { relate: true, update: true },
      );

      const { data } = await Pet.query(knex).findById(3);
      expect(data).to.eql({ ownerId: 1, color: 'red', sitterId: 2 });
    });

    it('should keep the other values of a json column whose BelongsToOne key it clears', async () => {
      await knex('json_key_person').insert({ id: 1 });
      await knex('json_key_pet').insert({
        id: 3,
        data: JSON.stringify({ ownerId: 1, color: 'red' }),
      });

      await Pet.query(knex).upsertGraph({ id: 3, owner: null }, { unrelate: true });

      const { data } = await Pet.query(knex).findById(3);
      expect(data).to.eql({ ownerId: null, color: 'red' });
    });

    it('should write a key into a NULL json column that it relates a row through', async () => {
      await knex('json_key_person').insert({ id: 2 });
      await knex('json_key_pet').insert({ id: 3, data: null });

      await Person.query(knex).upsertGraph({ id: 2, sitted: [{ id: 3 }] }, { relate: true });

      const { data } = await Pet.query(knex).findById(3);
      expect(data).to.eql({ sitterId: 2 });
    });

    it('should keep the other values of a json column that it relates a row through under noUpdate', async () => {
      await knex('json_key_person').insert([{ id: 1 }, { id: 2 }]);
      await knex('json_key_pet').insert({
        id: 3,
        data: JSON.stringify({ ownerId: 1, color: 'red' }),
      });

      await Person.query(knex).upsertGraph(
        { id: 2, sitted: [{ id: 3 }] },
        { relate: true, noUpdate: true },
      );

      const { data } = await Pet.query(knex).findById(3);
      expect(data).to.eql({ ownerId: 1, color: 'red', sitterId: 2 });
    });

    // The places use different json paths of one column, which the relate and
    // the unrelate write separately:
    it('should unrelate a row that another relation on another key keeps', async () => {
      await knex('json_key_person').insert([{ id: 1 }, { id: 2 }]);
      await knex('json_key_pet').insert({ id: 3, data: JSON.stringify({ ownerId: 1 }) });

      const queries = [];
      // With the bindings, which have the json paths on MySQL.
      const onQuery = ({ sql, bindings }) => queries.push(`${sql} ${JSON.stringify(bindings)}`);
      knex.on('query', onQuery);

      try {
        await Person.query(knex).upsertGraph(
          [
            { id: 1, pets: [] },
            { id: 2, sitted: [{ id: 3 }] },
          ],
          { relate: true },
        );
      } finally {
        knex.removeListener('query', onQuery);
      }

      expect(queries.filter((sql) => /^update .*ownerId/i.test(sql))).to.have.length(1);
    });
  });
};
