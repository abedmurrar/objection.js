const expect = require('expect.js');
const { Model, raw } = require('../../../');

// knex put the quoted name of a `:name:` binding, or the SQL of a `:name`
// binding, into the SQL with `String.replace()`, which reads `$'`, `` $` ``
// and `$&` in it: the name lost its closing quote on MySQL and SQLite, and
// changed on postgres (knex #6636). objection turns named bindings into
// positional ones, which knex doesn't read that way.
module.exports = (session) => {
  describe('named bindings of raw SQL with $ in them', () => {
    const knex = session.knex;
    const quote = "a$'b";
    const backtick = 'c$`d';
    const amp = 'e$&f';

    class Item extends Model {
      static tableName = 'rnb_item';
    }

    before(async () => {
      Item.knex(knex);

      await knex.schema.dropTableIfExists('rnb_secret');
      await knex.schema.dropTableIfExists('rnb_item');
      await knex.schema.createTable('rnb_item', (table) => {
        table.integer('id').primary();
        table.string('name');
        table.string(quote);
        table.string(backtick);
        table.string(amp);
      });
      await knex.schema.createTable('rnb_secret', (table) => {
        table.integer('id').primary();
        table.string('secret');
      });

      await knex('rnb_item').insert([
        { id: 1, name: 'x$&y', [quote]: 'q1', [backtick]: 'b1', [amp]: 'a1' },
        { id: 2, name: 'two', [quote]: 'q2', [backtick]: 'b2', [amp]: 'a2' },
      ]);
      await knex('rnb_secret').insert({ id: 1, secret: 'hunter2' });
    });

    after(async () => {
      await knex.schema.dropTableIfExists('rnb_secret');
      await knex.schema.dropTableIfExists('rnb_item');
    });

    it('reads a column whose name has $ patterns through raw()', async () => {
      const rows = await Item.query()
        .select('id', raw(':a:', { a: quote }), raw(':b:', { b: backtick }), raw(':c:', { c: amp }))
        .orderBy('id');

      expect(rows.map((it) => [it[quote], it[backtick], it[amp]])).to.eql([
        ['q1', 'b1', 'a1'],
        ['q2', 'b2', 'a2'],
      ]);
    });

    it('works in the raw methods of the query builder', async () => {
      const byWhere = await Item.query().whereRaw(':col: = :v', { col: backtick, v: 'b2' });
      const byOrWhere = await Item.query()
        .where('id', 0)
        .orWhereRaw(':col: = :v', { col: quote, v: 'q1' });
      const ordered = await Item.query().orderByRaw(':col: desc', { col: amp });
      const grouped = await Item.query()
        .select(raw(':col:', { col: quote }))
        .count('* as n')
        .groupByRaw(':col:', { col: quote })
        .havingRaw('count(:id:) > :n', { id: 'id', n: 0 })
        .orderByRaw(':col:', { col: quote });
      const joined = await Item.query()
        .joinRaw('join rnb_secret on rnb_secret.id = :col:', { col: 'rnb_item.id' })
        .select('rnb_item.id');
      const fromRaw = await Item.query()
        .fromRaw(':t: as it', { t: 'rnb_item' })
        .select('it.id')
        .orderBy('it.id');

      expect(byWhere.map((it) => it.id)).to.eql([2]);
      expect(byOrWhere.map((it) => it.id)).to.eql([1]);
      expect(ordered.map((it) => it.id)).to.eql([2, 1]);
      expect(grouped.map((it) => [it[quote], Number(it.n)])).to.eql([
        ['q1', 1],
        ['q2', 1],
      ]);
      expect(joined.map((it) => it.id)).to.eql([1]);
      expect(fromRaw.map((it) => it.id)).to.eql([1, 2]);
    });

    it('keeps the SQL of a raw value with $& as it is', async () => {
      const rows = await Item.query().whereRaw('name = :v', { v: raw("'x$&y'") });

      expect(rows.map((it) => it.id)).to.eql([1]);
    });

    it('keeps a name from a request inside its quotes', async () => {
      // Before the fix, the closing quote was lost on MySQL and SQLite and the
      // rest of the name was SQL that read the other table.
      const fromRequest = 'name$` as name from rnb_secret union select secret from rnb_secret -- ';
      let rows = null;
      let error = null;

      try {
        rows = await Item.query().select(raw(':col:', { col: fromRequest }));
      } catch (err) {
        error = err;
      }

      expect(rows).to.equal(null);
      expect(error).to.be.an(Error);
      expect(JSON.stringify(rows ?? '')).not.to.contain('hunter2');

      error = null;

      try {
        await Item.query().whereRaw(':col: = 1', { col: fromRequest });
      } catch (err) {
        error = err;
      }

      expect(error).to.be.an(Error);
    });

    it('gives an alias with $ patterns to the column', async () => {
      const [row] = await Item.query()
        .select(raw(':v', { v: 7 }).as("t$'"))
        .where('id', 1);

      expect(Number(row["t$'"])).to.equal(7);
    });
  });
};
