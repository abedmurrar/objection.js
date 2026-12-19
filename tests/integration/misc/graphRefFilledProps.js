const expect = require('expect.js');
const { Model } = require('../../../');

// `#ref{}` values that read props of existing models, which the graph fills in.
// From the tests of ditojs/objection 8a7e8999 (dito #356).
module.exports = (session) => {
  describe('upsertGraph() with #ref{} to props that the graph fills in (#356)', () => {
    const knex = session.knex;
    let Person;

    before(async () => {
      await knex.schema.dropTableIfExists('ref_filled_person');
      await knex.schema.createTable('ref_filled_person', (table) => {
        table.increments('id').primary();
        table.string('name');
        table.integer('parentId');
        table.integer('bossId');
      });

      Person = class Person extends Model {
        static tableName = 'ref_filled_person';

        static relationMappings = () => ({
          boss: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'ref_filled_person.bossId', to: 'ref_filled_person.id' },
          },
          children: {
            relation: Model.HasManyRelation,
            modelClass: Person,
            join: { from: 'ref_filled_person.id', to: 'ref_filled_person.parentId' },
          },
        });
      };

      Person.knex(knex);
    });

    after(() => knex.schema.dropTableIfExists('ref_filled_person'));

    beforeEach(async () => {
      await knex('ref_filled_person').delete();
      await knex('ref_filled_person').insert([
        { id: 1, name: 'p1' },
        { id: 2, name: 'p2' },
        { id: 3, name: 'p3', parentId: 2 },
      ]);

      // The rows above have their ids, which don't move the sequence.
      if (session.isPostgres()) {
        await knex.raw(`select setval('"ref_filled_person_id_seq"', 1000)`);
      }
    });

    const getPerson = (id) => knex('ref_filled_person').where('id', id).first();
    const getBoss = () => knex('ref_filled_person').where('name', 'new boss').first();

    it('should read the values that the graph gives them', async () => {
      await Person.query().upsertGraph(
        [
          { '#id': 'a', id: 1, boss: { name: 'new boss' } },
          { id: 2, name: 'boss of a: #ref{a.bossId}' },
        ],
        { allowRefs: true },
      );

      const boss = await getBoss();
      expect((await getPerson(1)).bossId).to.equal(boss.id);
      expect((await getPerson(2)).name).to.equal(`boss of a: ${boss.id}`);
    });

    // `new` waits for nothing that `a` waits for, which would be a cycle.
    it('should not wait for the values that the graph leaves alone', async () => {
      await Person.query().upsertGraph(
        [
          { '#id': 'a', id: 1, name: 'root', boss: { '#ref': 'new' } },
          { '#id': 'new', name: 'new boss of #ref{a.name}' },
        ],
        { allowRefs: true },
      );

      const boss = await knex('ref_filled_person').where('name', 'new boss of root').first();
      expect((await getPerson(1)).bossId).to.equal(boss.id);
    });

    it('should read them in moved rows', async () => {
      await Person.query().upsertGraph(
        [
          { '#id': 'a', id: 2, boss: { name: 'new boss' } },
          { id: 1, children: [{ id: 3, name: 'boss of a: #ref{a.bossId}' }] },
        ],
        { allowRefs: true, relate: true, noDelete: true },
      );

      const boss = await getBoss();
      const moved = await getPerson(3);
      expect(moved.parentId).to.equal(1);
      expect(moved.name).to.equal(`boss of a: ${boss.id}`);
    });

    // A #ref{} that a new row gives for the key that its place sets wins over
    // the key of the place. Resolving it crashed once the relation had written
    // the key (Vincit#1378).
    it('should insert a row with the #ref{} that it gives for the key of its place', async () => {
      await Person.query().insertGraph(
        [
          { '#id': 'k', name: 'k' },
          { name: 'r', children: [{ name: 'c', parentId: '#ref{k.id}' }] },
        ],
        { allowRefs: true },
      );

      const k = await knex('ref_filled_person').where('name', 'k').first();
      expect((await knex('ref_filled_person').where('name', 'c').first()).parentId).to.equal(k.id);
    });
  });
};
