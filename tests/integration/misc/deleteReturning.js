const expect = require('expect.js');
const { Model } = require('../../../');

// `delete().returning()`. knex 3.3 left `returning` out of deletes on SQLite
// and resolved them with the number of deleted rows. MySQL has no `returning`.
module.exports = (session) => {
  const knex = session.knex;
  const returnsRows =
    session.isSqlite() || session.isPostgres() || knex.client.driverName === 'mariadb';

  if (!returnsRows) {
    return;
  }

  describe('delete().returning()', () => {
    class Note extends Model {
      static tableName = 'dr_note';
    }

    before(async () => {
      await knex.schema.dropTableIfExists('dr_note');
      await knex.schema.createTable('dr_note', (table) => {
        table.integer('id').primary();
        table.string('text');
      });
    });

    after(async () => {
      await knex.schema.dropTableIfExists('dr_note');
    });

    beforeEach(async () => {
      await knex('dr_note').delete();
      await knex('dr_note').insert([
        { id: 1, text: 'a' },
        { id: 2, text: 'b' },
        { id: 3, text: 'c' },
      ]);
    });

    it('returns the deleted rows as models', async () => {
      const notes = await Note.query(knex).delete().where('id', '<', 3).returning('*');

      expect(notes.map((note) => note instanceof Note)).to.eql([true, true]);
      expect(notes.map((note) => [note.id, note.text]).sort()).to.eql([
        [1, 'a'],
        [2, 'b'],
      ]);
      expect((await knex('dr_note').select('id')).map((row) => row.id)).to.eql([3]);
    });

    it('returns the columns asked for', async () => {
      const notes = await Note.query(knex).delete().where('id', 2).returning('text');

      expect(notes.map((note) => note.toJSON())).to.eql([{ text: 'b' }]);
    });

    it('returns an empty array when the conditions can match no row', async () => {
      const none = await Note.query(knex).delete().whereIn('id', []).returning('*');
      const never = await Note.query(knex).delete().whereRaw('1 = 0').returning('*');
      const patched = await Note.query(knex).patch({ text: 'd' }).whereIn('id', []).returning('*');

      expect(none).to.eql([]);
      expect(never).to.eql([]);
      // The number of rows on MariaDB before 13, whose updates have no `returning`.
      expect(patched === 0 ? [] : patched).to.eql([]);

      const note = await Note.query(knex).findById(1);
      await knex('dr_note').delete();
      expect(await note.$query(knex).delete().returning('*')).to.equal(undefined);
      expect(note.toJSON()).to.eql({ id: 1, text: 'a' });
    });

    it('returns an empty array when nothing is deleted', async () => {
      const notes = await Note.query(knex).delete().where('id', 9).returning('*');

      expect(notes).to.eql([]);
    });

    it('$query().delete().returning() returns the deleted row', async () => {
      const note = await Note.query(knex).findById(1);
      const deleted = await note.$query(knex).delete().returning('*');

      expect(deleted).to.be.a(Note);
      expect([deleted.id, deleted.text]).to.eql([1, 'a']);
    });

    it('a delete without returning() still returns the number of rows', async () => {
      expect(await Note.query(knex).delete().where('id', '>', 1)).to.equal(2);
    });
  });
};
