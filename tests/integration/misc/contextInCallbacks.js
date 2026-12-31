const expect = require('expect.js');
const { Model, raw } = require('../../../');

// `context()` of the query builder that a callback gets, which is a part of the query.
module.exports = (session) => {
  const { knex } = session;

  describe('context() in callbacks', () => {
    class Note extends Model {
      static tableName = 'cc_notes';
      static modifiers = {
        ofUser(query) {
          if (query.context().userId) {
            query.where('userId', query.context().userId);
          }
        },
      };
      static relationMappings = {
        parent: {
          relation: Model.BelongsToOneRelation,
          modelClass: Note,
          join: { from: 'cc_notes.parentId', to: 'cc_notes.id' },
        },
      };
    }

    before(async () => {
      Note.knex(knex);

      await knex.schema.dropTableIfExists('cc_notes');
      await knex.schema.createTable('cc_notes', (table) => {
        table.integer('id').primary();
        table.integer('userId');
        table.integer('parentId');
        table.boolean('isPublic');
      });
    });

    beforeEach(async () => {
      await Note.query().delete();
      await Note.query().insert([
        { id: 1, userId: 1, parentId: null, isPublic: false },
        { id: 2, userId: 2, parentId: 1, isPublic: false },
        { id: 3, userId: 2, parentId: 2, isPublic: true },
        { id: 4, userId: 1, parentId: 2, isPublic: false },
      ]);
    });

    after(() => knex.schema.dropTableIfExists('cc_notes'));

    const ids = (rows) => rows.map((row) => row.id);
    const visible = (group) => group.modify('ofUser').orWhere('isPublic', true);

    it('is the one of the query, in finds, updates and deletes', async () => {
      const query = () => Note.query().context({ userId: 1 });

      expect(ids(await query().where(visible).orderBy('id'))).to.eql([1, 3, 4]);
      expect(
        ids(
          await query()
            .where((group) => group.where((inner) => visible(inner)).where('id', '>', 1))
            .orderBy('id'),
        ),
      ).to.eql([3, 4]);

      expect(await query().patch({ parentId: null }).where(visible)).to.equal(3);
      expect(await query().delete().where(visible)).to.equal(3);
      expect(ids(await Note.query())).to.eql([2]);
    });

    it('is the one of the query in the callback of a join', async () => {
      let seen;
      await Note.query()
        .context({ userId: 7 })
        .join('cc_notes as other', (join) => {
          seen = join.context().userId;
          join.on('other.id', 'cc_notes.parentId');
        });

      expect(seen).to.equal(7);
    });

    it('is the one of the relation in its modifier', async () => {
      const notes = await Note.query()
        .context({ userId: 1 })
        .withGraphFetched('parent')
        .modifyGraph('parent', (query) => query.where(visible))
        .orderBy('id');

      expect(notes.map((note) => note.parent && note.parent.id)).to.eql([null, 1, null, null]);
    });

    it('changes only for the callback when the callback changes it', async () => {
      const query = Note.query()
        .context({ userId: 1 })
        .where((group) => group.context({ userId: 2 }).modify('ofUser'))
        .orderBy('id');

      expect(ids(await query)).to.eql([2, 3]);
      expect(query.context().userId).to.equal(1);
    });

    it("doesn't run the onBuild hook of the context again", async () => {
      let calls = 0;
      const rows = await Note.query()
        .context({
          onBuild(query) {
            ++calls;
            query.where('userId', 2);
          },
        })
        .where((group) => group.where('id', 1).orWhere((inner) => inner.where('id', '>', 1)))
        .orderBy('id');

      expect(ids(rows)).to.eql([2, 3]);
      expect(calls).to.equal(1);
    });

    it('has the transaction of the query', async () => {
      await Note.transaction(async (trx) => {
        let seen;
        await Note.query(trx).where((group) => {
          seen = group.context().transaction;
          group.where(raw('1 = 1'));
        });

        expect(seen).to.equal(trx);
      });
    });
  });
};
