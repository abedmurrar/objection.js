const expect = require('expect.js');
const { Model } = require('../../../');

// `#ref` models that reference existing models in upsertGraph(). From the tests
// of ditojs/objection 39875454 and 8a7e8999 (dito #356).
module.exports = (session) => {
  describe('upsertGraph() with #ref models of existing models', () => {
    const knex = session.knex;
    let Person;

    before(async () => {
      await knex.schema.dropTableIfExists('ref_existing_person');
      await knex.schema.createTable('ref_existing_person', (table) => {
        table.increments('id').primary();
        table.string('name');
        table.integer('bossId');
        table.string('mentorName');
      });

      Person = class Person extends Model {
        static tableName = 'ref_existing_person';

        static relationMappings = () => ({
          boss: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'ref_existing_person.bossId', to: 'ref_existing_person.id' },
          },
          mentor: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'ref_existing_person.mentorName', to: 'ref_existing_person.name' },
          },
        });
      };

      Person.knex(knex);
    });

    after(() => knex.schema.dropTableIfExists('ref_existing_person'));

    beforeEach(async () => {
      await knex('ref_existing_person').delete();
      await knex('ref_existing_person').insert([
        { id: 1, name: 'p1' },
        { id: 2, name: 'p2' },
      ]);

      // The rows above have their ids, which don't move the sequence.
      if (session.isPostgres()) {
        await knex.raw(`select setval('"ref_existing_person_id_seq"', 1000)`);
      }
    });

    const getPerson = (id) => knex('ref_existing_person').where('id', id).first();

    it('should relate a model to itself', async () => {
      await Person.query().upsertGraph(
        { id: 1, '#id': 'a', boss: { '#ref': 'a' } },
        { allowRefs: true, relate: true },
      );

      expect((await getPerson(1)).bossId).to.equal(1);
    });

    // The key that the relation reads from the referenced model is filled in by
    // the graph, so the `#ref` waits for it.
    it('should read the key of a #ref once the graph fills it in', async () => {
      await Person.query().upsertGraph(
        [
          { '#id': 'a', id: 1, name: 'renamed #ref{n.name}' },
          { id: 2, mentor: { '#ref': 'a' } },
          { '#id': 'n', name: 'new' },
        ],
        { allowRefs: true, insertMissing: true },
      );

      expect((await getPerson(1)).name).to.equal('renamed new');
      expect((await getPerson(2)).mentorName).to.equal('renamed new');
    });
  });
};
