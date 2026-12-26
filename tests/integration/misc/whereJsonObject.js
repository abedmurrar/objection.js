const expect = require('expect.js');
const { Model } = require('../../../');

// whereJsonObject() compares a JSON column with a JSON value. On PostgreSQL
// jsonb compares by value: keys in any order, arrays in order. knex compared
// the JSON as text on SQLite, so the same object with its keys in another
// order didn't match there. MySQL compiles json_contains(), which also finds
// the objects that have more keys.
module.exports = (session) => {
  describe('whereJsonObject()', () => {
    const knex = session.knex;

    class Doc extends Model {
      static tableName = 'jo_doc';
      static jsonAttributes = ['meta'];
    }

    const ids = (rows) => rows.map((row) => row.id);
    const query = () => Doc.query(knex).select('id').orderBy('id');

    before(async () => {
      await knex.schema.dropTableIfExists('jo_doc');
      await knex.schema.createTable('jo_doc', (table) => {
        table.integer('id').primary();

        if (session.isPostgres()) {
          table.jsonb('meta');
        } else {
          table.json('meta');
        }
      });
      await Doc.query(knex).insert([
        { id: 1, meta: { year: 2005, lang: 'fr' } },
        { id: 2, meta: { year: 2005 } },
        { id: 3, meta: { lang: 'fr', year: 2005, extra: true } },
        { id: 4, meta: { tags: [1, 2], o: { a: 1, b: 2 }, 'k"x': null } },
        { id: 5, meta: null },
      ]);
    });

    after(async () => {
      await knex.schema.dropTableIfExists('jo_doc');
    });

    it('finds the same object with its keys in another order', async () => {
      const inOrder = await query().whereJsonObject('meta', { year: 2005, lang: 'fr' });
      const reordered = await query().whereJsonObject('meta', { lang: 'fr', year: 2005 });

      if (session.isMySql()) {
        expect(ids(inOrder)).to.eql([1, 3]);
      } else {
        expect(ids(inOrder)).to.eql([1]);
      }

      expect(ids(reordered)).to.eql(ids(inOrder));
    });

    it('compares nested objects by value and arrays in order', async () => {
      const nested = await query().whereJsonObject('meta', {
        'k"x': null,
        o: { b: 2, a: 1 },
        tags: [1, 2],
      });
      expect(ids(nested)).to.eql([4]);

      if (!session.isMySql()) {
        expect(
          ids(
            await query().whereJsonObject('meta', { 'k"x': null, o: { a: 1, b: 2 }, tags: [2, 1] }),
          ),
        ).to.eql([]);
      }
    });

    it('takes the JSON in a string, as knex does', async () => {
      expect(ids(await query().whereJsonObject('meta', '{"lang": "fr", "year": 2005}'))).to.eql(
        session.isMySql() ? [1, 3] : [1],
      );
    });

    it('whereNotJsonObject() and orWhereJsonObject()', async () => {
      const notEqual = await query().whereNotJsonObject('meta', { lang: 'fr', year: 2005 });
      expect(ids(notEqual)).to.eql(session.isMySql() ? [2, 4] : [2, 3, 4]);

      const either = await query()
        .where('id', 2)
        .orWhereJsonObject('meta', { lang: 'fr', year: 2005 });
      expect(ids(either)).to.eql(session.isMySql() ? [1, 2, 3] : [1, 2]);
    });
  });
};
