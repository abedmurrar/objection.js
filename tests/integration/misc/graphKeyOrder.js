const expect = require('expect.js');
const { Model } = require('../../../');

// upsertGraph() patches a key that the graph changes before the writes that read
// it: the rows inserted by it, the join rows and the `#ref{}` values that copy
// it. They ran first, so their foreign keys failed (dito #428, #491). From the
// tests of ditojs/objection 5f9bdc4e and dedb4582.
module.exports = (session) => {
  describe('upsertGraph() writes a changed key before the rows that read it', () => {
    const knex = session.knex;
    let Person;
    let Badge;
    let Pet;
    let Note;

    const tables = ['kgo_note', 'kgo_award', 'kgo_badge', 'kgo_pet', 'kgo_person'];

    async function dropTables() {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }
    }

    before(async () => {
      await dropTables();

      await knex.schema.createTable('kgo_person', (table) => {
        table.increments('id').primary();
        table.string('name');
        table.string('code').unique();
        table.integer('parentId');
        table.string('mentorCode');
      });
      await knex.schema.alterTable('kgo_person', (table) => {
        table.foreign('mentorCode').references('kgo_person.code');
      });
      await knex.schema.createTable('kgo_badge', (table) => {
        table.increments('id').primary();
        table.string('name');
        table.string('personCode').references('kgo_person.code').onUpdate('CASCADE');
      });
      await knex.schema.createTable('kgo_award', (table) => {
        table.string('personCode').references('kgo_person.code').onUpdate('CASCADE');
        table.integer('badgeId');
      });
      // Without a foreign key, which would cascade a changed code to the notes.
      await knex.schema.createTable('kgo_note', (table) => {
        table.increments('id').primary();
        table.string('name');
        table.string('personCode');
      });
      await knex.schema.createTable('kgo_pet', (table) => {
        table.increments('id').primary();
        table.string('name');
        table.integer('ownerId');
      });

      Badge = class Badge extends Model {
        static tableName = 'kgo_badge';

        static relationMappings = () => ({
          person: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'kgo_badge.personCode', to: 'kgo_person.code' },
          },
        });
      };

      Note = class Note extends Model {
        static tableName = 'kgo_note';
      };

      Pet = class Pet extends Model {
        static tableName = 'kgo_pet';

        static relationMappings = () => ({
          siblings: {
            relation: Model.HasManyRelation,
            modelClass: Pet,
            join: { from: 'kgo_pet.ownerId', to: 'kgo_pet.ownerId' },
          },
        });
      };

      Person = class Person extends Model {
        static tableName = 'kgo_person';

        static relationMappings = () => ({
          mentor: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'kgo_person.mentorCode', to: 'kgo_person.code' },
          },
          parent: {
            relation: Model.BelongsToOneRelation,
            modelClass: Person,
            join: { from: 'kgo_person.parentId', to: 'kgo_person.id' },
          },
          children: {
            relation: Model.HasManyRelation,
            modelClass: Person,
            join: { from: 'kgo_person.id', to: 'kgo_person.parentId' },
          },
          badges: {
            relation: Model.HasManyRelation,
            modelClass: Badge,
            join: { from: 'kgo_person.code', to: 'kgo_badge.personCode' },
          },
          notes: {
            relation: Model.HasManyRelation,
            modelClass: Note,
            join: { from: 'kgo_person.code', to: 'kgo_note.personCode' },
          },
          firstBadge: {
            relation: Model.HasOneRelation,
            modelClass: Badge,
            join: { from: 'kgo_person.code', to: 'kgo_badge.personCode' },
          },
          awards: {
            relation: Model.ManyToManyRelation,
            modelClass: Badge,
            join: {
              from: 'kgo_person.code',
              through: { from: 'kgo_award.personCode', to: 'kgo_award.badgeId' },
              to: 'kgo_badge.id',
            },
          },
        });
      };

      for (const modelClass of [Person, Badge, Pet, Note]) {
        modelClass.knex(knex);
      }
    });

    after(dropTables);

    beforeEach(async () => {
      await knex('kgo_note').delete();
      await knex('kgo_award').delete();
      await knex('kgo_badge').delete();
      await knex('kgo_pet').delete();
      // MySQL checks the foreign key of `mentorCode` row by row while deleting.
      await knex('kgo_person').update({ mentorCode: null });
      await knex('kgo_person').delete();

      await knex('kgo_person').insert([
        { id: 1, name: 'p1', code: 'c1', parentId: 99 },
        { id: 2, name: 'p2', code: 'c2' },
        { id: 3, name: 'p3', code: 'c3' },
        { id: 99, name: 'root', code: 'c99' },
      ]);
      await knex('kgo_badge').insert([
        { id: 300, name: 'b1', personCode: 'c1' },
        { id: 301, name: 'b2', personCode: 'c2' },
      ]);
      await knex('kgo_pet').insert([
        { id: 10, name: 'Fluffy', ownerId: 1 },
        { id: 11, name: 'Rex', ownerId: 2 },
        { id: 12, name: 'Tom', ownerId: 1 },
        { id: 13, name: 'Kit', ownerId: 3 },
      ]);

      // The rows above have their ids, which don't move the sequences.
      if (session.isPostgres()) {
        for (const table of ['kgo_person', 'kgo_badge', 'kgo_pet']) {
          await knex.raw(`select setval('"${table}_id_seq"', 1000)`);
        }
      }
    });

    function selectBadges() {
      return knex('kgo_badge').select('id', 'name', 'personCode').orderBy('id');
    }

    function newBadge(badges) {
      return badges.filter((it) => it.name === 'nb').map((it) => it.personCode);
    }

    it('should patch the key before inserting the rows that relate by it', async () => {
      await Person.query().upsertGraph({
        id: 1,
        code: 'x',
        badges: [{ id: 300 }, { name: 'nb' }],
      });

      const badges = await selectBadges();
      expect(badges.map((it) => [it.name, it.personCode])).to.eql([
        ['b1', 'x'],
        ['b2', 'c2'],
        ['nb', 'x'],
      ]);
    });

    it('should patch the key of a related row before inserting the row that relates it by the key', async () => {
      await Badge.query().upsertGraph(
        { name: 'nb', person: { id: 3, code: 'x' } },
        { relate: true },
      );

      expect(newBadge(await selectBadges())).to.eql(['x']);
      expect(await knex('kgo_person').where('id', 3).first('code')).to.eql({ code: 'x' });
    });

    it('should patch the key of a related row before patching the row that relates it by the key', async () => {
      // noDelete keeps person 2, the badge's person before.
      await Badge.query().upsertGraph(
        { id: 301, person: { id: 3, code: 'x' } },
        { relate: true, noDelete: true },
      );

      expect((await selectBadges()).map((it) => [it.id, it.personCode])).to.eql([
        [300, 'c1'],
        [301, 'x'],
      ]);
      expect(await knex('kgo_person').orderBy('id').pluck('code')).to.eql(['c1', 'c2', 'x', 'c99']);
    });

    it('should insert a row whose #ref{} copies the key of a related row after its patch', async () => {
      // Person 3 is related to a new person, so its patch, which writes the
      // new code, waits for that insert.
      await Person.query().upsertGraph(
        [
          { name: 'new parent', code: 'np', children: [{ id: 3, '#id': 'moved', code: 'x' }] },
          { id: 2, children: [{ name: 'mentee', mentorCode: '#ref{moved.code}' }] },
        ],
        { relate: true, allowRefs: true },
      );

      const rows = await knex('kgo_person').select('name', 'code', 'mentorCode', 'parentId');
      const byName = Object.fromEntries(rows.map((row) => [row.name, row]));
      expect(byName.p3.code).to.equal('x');
      expect(byName.mentee.mentorCode).to.equal('x');
      expect(byName.p3.parentId).to.equal(
        (await knex('kgo_person').where('code', 'np').first('id')).id,
      );
    });

    it('should patch the key before inserting a row into a HasOneRelation by it', async () => {
      await Person.query().upsertGraph({ id: 3, code: 'x', firstBadge: { name: 'nb' } });

      expect(newBadge(await selectBadges())).to.eql(['x']);
    });

    it('should patch the key before inserting the join rows that read it', async () => {
      await Person.query().upsertGraph(
        { id: 3, code: 'x', awards: [{ name: 'nb' }, { id: 300 }] },
        { relate: true },
      );

      const awards = await knex('kgo_award').select('personCode', 'badgeId').orderBy('badgeId');
      expect(awards.map((it) => it.personCode)).to.eql(['x', 'x']);
      expect(awards[0].badgeId).to.equal(300);
    });

    it('should patch the key before inserting a row whose #ref{} copies it (#491)', async () => {
      await Person.query().upsertGraph(
        [
          { id: 3, code: 'x', '#id': 'p' },
          { id: 1, children: [{ name: 'np', mentorCode: '#ref{p.code}' }] },
        ],
        { allowRefs: true },
      );

      expect(await knex('kgo_person').select('name', 'mentorCode').where('name', 'np')).to.eql([
        { name: 'np', mentorCode: 'x' },
      ]);
    });

    it('should patch the key before patching a row whose #ref{} copies it (#491)', async () => {
      await Person.query().upsertGraph(
        [
          { id: 2, mentorCode: '#ref{p.code}' },
          { id: 3, code: 'x', '#id': 'p' },
        ],
        { allowRefs: true },
      );

      expect(await knex('kgo_person').select('id', 'mentorCode').where('id', 2)).to.eql([
        { id: 2, mentorCode: 'x' },
      ]);
    });

    // From the tests of ditojs/objection 90869e85.
    it('should patch a key that a #ref{} gives before inserting the rows that read it', async () => {
      await Person.query().upsertGraph(
        [
          { id: 2, '#id': 'p2', name: 'x' },
          { id: 3, code: '#ref{p2.name}', badges: [{ name: 'nb' }] },
        ],
        { allowRefs: true },
      );

      expect(await knex('kgo_person').select('id', 'code').where('id', 3)).to.eql([
        { id: 3, code: 'x' },
      ]);
      expect(newBadge(await selectBadges())).to.eql(['x']);
    });

    it('should patch a key that a #ref{} gives a part of before inserting the rows that read it', async () => {
      await Person.query().upsertGraph(
        [
          { id: 2, '#id': 'p2', name: 'x' },
          { id: 3, code: 'code-#ref{p2.name}', badges: [{ name: 'nb' }] },
        ],
        { allowRefs: true },
      );

      expect(newBadge(await selectBadges())).to.eql(['code-x']);
    });

    it('should patch the key before inserting a row that relates a #ref model of it', async () => {
      await Person.query().upsertGraph(
        [
          { '#id': 'p3', id: 3, code: 'x' },
          { name: 'np', mentor: { '#ref': 'p3' } },
        ],
        { allowRefs: true, relate: true },
      );

      expect(await knex('kgo_person').where('name', 'np').select('mentorCode')).to.eql([
        { mentorCode: 'x' },
      ]);
    });

    it('should patch the key before inserting a row whose #ref{} copies it through a #ref model (#491)', async () => {
      await Person.query().upsertGraph(
        [
          { id: 3, '#id': 'p', code: 'x' },
          {
            id: 1,
            parent: { '#ref': 'p', '#id': 'q' },
            children: [{ name: 'np', mentorCode: '#ref{q.code}' }],
          },
        ],
        { allowRefs: true },
      );

      expect(await knex('kgo_person').where('name', 'np').select('mentorCode')).to.eql([
        { mentorCode: 'x' },
      ]);
    });

    // The rows that a relation leaves out are found by the current key of their
    // owner, so the key is patched after they're deleted.
    it('should delete the rows that a relation leaves out at the key before it changes', async () => {
      await Pet.query().upsertGraph(
        { id: 10, ownerId: 2, siblings: [{ id: 10 }, { id: 11 }] },
        { relate: true },
      );

      expect(await knex('kgo_pet').select('id', 'ownerId').orderBy('id')).to.eql([
        { id: 10, ownerId: 2 },
        { id: 11, ownerId: 2 },
        { id: 13, ownerId: 3 },
      ]);
    });

    function selectCode(id) {
      return knex('kgo_person').where('id', id).first('code');
    }

    it('should relate new rows by the stored key of a row that noUpdate does not write', async () => {
      await Person.query().upsertGraph(
        { id: 1, code: 'x', badges: [{ id: 300 }, { name: 'nb' }], awards: [{ name: 'na' }] },
        { noUpdate: true, noDelete: true },
      );

      expect(await selectCode(1)).to.eql({ code: 'c1' });
      expect(newBadge(await selectBadges())).to.eql(['c1']);
      expect(await knex('kgo_award').select('personCode')).to.eql([{ personCode: 'c1' }]);
    });

    it('should relate new rows by the key that another place of a row under noUpdate writes', async () => {
      await Person.query().upsertGraph(
        [
          { id: 1, code: 'x' },
          { id: 99, children: [{ id: 1, code: 'x', badges: [{ id: 300 }, { name: 'nb' }] }] },
        ],
        { noUpdate: ['children'], noDelete: true },
      );

      expect(await selectCode(1)).to.eql({ code: 'x' });
      expect(newBadge(await selectBadges())).to.eql(['x']);
    });

    it('should give the related rows of a place the key that another place of the row patches', async () => {
      await Person.query().upsertGraph([
        { id: 3, code: 'x' },
        { id: 3, notes: [{ name: 'nn' }] },
      ]);

      expect(await selectCode(3)).to.eql({ code: 'x' });
      expect(await knex('kgo_note').select('name', 'personCode')).to.eql([
        { name: 'nn', personCode: 'x' },
      ]);
    });
  });
};
