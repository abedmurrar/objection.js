const expect = require('expect.js');
const { Model } = require('../../../');

// `upsertGraph()` with `relate` relates a model of a BelongsToOneRelation or a
// ManyToManyRelation whose key isn't the id, like `persons.code`, by that key
// alone. It used to write the key, and then throw `undefined was passed to
// findById` while patching the related row by its id, after the first write
// (dito #473).
module.exports = (session) => {
  describe('upsertGraph() relating a model by the key of the relation alone', () => {
    let knex = null;
    let queries = [];

    class Tag extends Model {
      static get tableName() {
        return 'keyRelTag';
      }
    }

    class Person extends Model {
      static get tableName() {
        return 'keyRelPerson';
      }

      static get relationMappings() {
        return {
          tags: {
            relation: Model.ManyToManyRelation,
            modelClass: Tag,
            join: {
              from: 'keyRelPerson.id',
              through: { from: 'keyRelPersonTag.personId', to: 'keyRelPersonTag.tagCode' },
              to: 'keyRelTag.code',
            },
          },
        };
      }
    }

    class Pet extends Model {
      static get tableName() {
        return 'keyRelPet';
      }

      static get relationMappings() {
        return {
          owner: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'keyRelPet.ownerCode', to: 'keyRelPerson.code' },
          },
        };
      }
    }

    const tables = ['keyRelPersonTag', 'keyRelTag', 'keyRelPet', 'keyRelPerson'];
    const onQuery = (query) => queries.push(query.sql);

    before(async () => {
      knex = session.knex;

      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('keyRelPerson', (table) => {
        table.integer('id').primary();
        table.string('code');
        table.string('label');
      });

      await knex.schema.createTable('keyRelPet', (table) => {
        table.integer('id').primary();
        table.string('ownerCode');
      });

      await knex.schema.createTable('keyRelTag', (table) => {
        table.integer('id').primary();
        table.string('code');
        table.string('label');
      });

      await knex.schema.createTable('keyRelPersonTag', (table) => {
        table.integer('personId');
        table.string('tagCode');
      });
    });

    after(async () => {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    beforeEach(async () => {
      for (const table of tables) {
        await knex(table).delete();
      }

      await knex('keyRelPerson').insert([
        { id: 1, code: 'c1', label: null },
        { id: 2, code: 'c2', label: null },
      ]);
      await knex('keyRelPet').insert([{ id: 1, ownerCode: null }]);
      await knex('keyRelTag').insert([
        { id: 1, code: 'a', label: null },
        { id: 2, code: 'b', label: null },
      ]);

      queries = [];
      knex.on('query', onQuery);
    });

    afterEach(() => {
      knex.removeListener('query', onQuery);
    });

    const people = () => knex('keyRelPerson').orderBy('id').select('id', 'code', 'label');
    const tags = () => knex('keyRelTag').orderBy('id').select('id', 'code', 'label');
    const ownerCode = async () => (await knex('keyRelPet').where('id', 1).first()).ownerCode;
    const writes = () => queries.filter((sql) => !/^\s*select/i.test(sql));

    it('should relate a BelongsToOneRelation model by its key without writing to its row', async () => {
      await Pet.query(knex).upsertGraph({ id: 1, owner: { code: 'c1' } }, { relate: true });

      expect(await ownerCode()).to.equal('c1');
      expect(writes()).to.have.length(1);
      expect(writes()[0]).to.match(/^update .keyRelPet. set .ownerCode. = /);
    });

    it('should write the other props of the model to the row that has the key', async () => {
      await Pet.query(knex).upsertGraph(
        { id: 1, owner: { code: 'c2', label: 'L' } },
        { relate: true },
      );

      expect(await ownerCode()).to.equal('c2');
      expect(await people()).to.eql([
        { id: 1, code: 'c1', label: null },
        { id: 2, code: 'c2', label: 'L' },
      ]);
    });

    it('should write only the key with noUpdate', async () => {
      await Pet.query(knex).upsertGraph(
        { id: 1, owner: { code: 'c2', label: 'L' } },
        { relate: true, noUpdate: true },
      );

      expect(await ownerCode()).to.equal('c2');
      expect(await people()).to.eql([
        { id: 1, code: 'c1', label: null },
        { id: 2, code: 'c2', label: null },
      ]);
    });

    it('should name the key when a model is given by its id alone, before writing', async () => {
      const error = await Pet.query(knex)
        .upsertGraph({ id: 1, owner: { id: 2 } }, { relate: true })
        .catch((err) => err);

      expect(error).to.be.a(Model.NotFoundError);
      expect(error.message).to.equal(
        'model (id=2) can\'t be related to model (id=1) by its id: relation "owner" relates Person by "code", which the model doesn\'t have. Give it to relate the model.',
      );
      expect(writes()).to.eql([]);
    });

    it('should relate a ManyToManyRelation model by its key without writing to its row', async () => {
      await Person.query(knex).upsertGraph(
        { id: 1, tags: [{ code: 'a' }] },
        { relate: true, noDelete: true },
      );

      expect(await knex('keyRelPersonTag').select('personId', 'tagCode')).to.eql([
        { personId: 1, tagCode: 'a' },
      ]);
      expect(
        writes().filter((sql) => /keyRelTag\W/.test(sql) && !/keyRelPersonTag/.test(sql)),
      ).to.eql([]);
    });

    it('should write the other props of a ManyToManyRelation model to the row that has the key', async () => {
      await Person.query(knex).upsertGraph(
        { id: 1, tags: [{ code: 'b', label: 'L' }] },
        { relate: true, noDelete: true },
      );

      expect(await knex('keyRelPersonTag').select('personId', 'tagCode')).to.eql([
        { personId: 1, tagCode: 'b' },
      ]);
      expect(await tags()).to.eql([
        { id: 1, code: 'a', label: null },
        { id: 2, code: 'b', label: 'L' },
      ]);
    });
  });
};
