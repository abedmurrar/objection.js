const expect = require('expect.js');
const { Model, fn, ref } = require('../../../');

// On MySQL 8.0.19+, an upsert updates from a row alias, `as excluded`, instead
// of `values(col)`, which MySQL deprecated in 8.0.20 with a warning on every
// statement. MariaDB has no row alias and keeps `values(col)`.
module.exports = (session) => {
  if (!session.isMySql()) {
    return;
  }

  describe('upserts on MySQL and MariaDB', () => {
    const knex = session.knex;
    // From the server: the mysql2 driver also runs on MariaDB.
    let isMariaDb;

    class Counter extends Model {
      static tableName = 'ura_counter';
    }

    before(async () => {
      const [[{ version }]] = await knex.raw('select version() as version');
      isMariaDb = /mariadb/i.test(version);

      await knex.schema.dropTableIfExists('ura_counter');
      await knex.schema.createTable('ura_counter', (table) => {
        table.increments('id').primary();
        table.string('name').unique();
        table.integer('hits').notNullable().defaultTo(0);
        table.string('note');
      });
    });

    after(async () => {
      await knex.schema.dropTableIfExists('ura_counter');
    });

    beforeEach(async () => {
      await knex('ura_counter').delete();
      await knex('ura_counter').insert([
        { id: 1, name: 'a', hits: 1, note: 'first' },
        { id: 2, name: 'b', hits: 5, note: 'first' },
      ]);
    });

    // Runs `upsert(trx)` in a transaction, so `show warnings` reads the
    // warnings of its statement, on the same connection.
    async function upsertWithWarnings(upsert) {
      const sql = [];

      return Model.transaction(knex, async (trx) => {
        const result = await upsert(trx).onBuildKnex((knexBuilder) => {
          knexBuilder.on('query', (query) => sql.push(query.sql));
        });
        const [warnings] = await trx.raw('show warnings');

        return { result, sql: sql.join('\n'), codes: warnings.map((row) => row.Code) };
      });
    }

    it('merge() updates every inserted column', async () => {
      const { sql, codes } = await upsertWithWarnings((trx) =>
        Counter.query(trx)
          .insert([
            { name: 'a', hits: 10, note: 'second' },
            { name: 'c', hits: 3, note: 'second' },
          ])
          .onConflict('name')
          .merge(),
      );

      const rows = await knex('ura_counter').orderBy('name');

      expect(rows.map((row) => [row.name, row.hits, row.note])).to.eql([
        ['a', 10, 'second'],
        ['b', 5, 'first'],
        ['c', 3, 'second'],
      ]);

      if (isMariaDb) {
        expect(sql).to.match(/values\(`hits`\)/i);
      } else {
        expect(sql).to.contain('as `excluded` on duplicate key update');
        expect(sql).not.to.match(/values\(`/i);
        expect(codes).to.eql([]);
      }
    });

    it('merge([columns]) updates only those', async () => {
      const { result, sql, codes } = await upsertWithWarnings((trx) =>
        Counter.query(trx)
          .insert({ name: 'b', hits: 9, note: 'second' })
          .onConflict('name')
          .merge(['hits']),
      );

      const row = await knex('ura_counter').where('name', 'b').first();

      expect([row.hits, row.note]).to.eql([9, 'first']);
      expect(result.id).to.equal(2);

      if (!isMariaDb) {
        expect(sql).to.contain('`hits` = `excluded`.`hits`');
        expect(codes).to.eql([]);
      }
    });

    it('an object of updates keeps values(), where a column without a table is not ambiguous', async () => {
      const { sql } = await upsertWithWarnings((trx) =>
        Counter.query(trx)
          .insert({ name: 'a', hits: 4, note: 'second' })
          .onConflict('name')
          .merge({ hits: ref('hits').plus(fn.excluded('hits')) }),
      );

      const row = await knex('ura_counter').where('name', 'a').first();

      expect([row.hits, row.note]).to.eql([5, 'first']);
      expect(sql).to.contain('VALUES(`hits`)');
      expect(sql).not.to.contain('as `excluded`');
    });

    it('the id of the existing row, also when the insert sets the id to null', async () => {
      const { result, sql, codes } = await upsertWithWarnings((trx) =>
        Counter.query(trx)
          .insert({ id: null, name: 'b', hits: 7 })
          .onConflict('name')
          .merge(['hits']),
      );

      const row = await knex('ura_counter').where('name', 'b').first();

      expect(row.hits).to.equal(7);
      expect(result.id).to.equal(2);

      if (!isMariaDb) {
        expect(sql).to.contain('`id` = LAST_INSERT_ID(`ura_counter`.`id`)');
        expect(codes).to.eql([]);
      }
    });

    it('withSchema()', async () => {
      const [[{ db }]] = await knex.raw('select database() as db');
      const { result } = await upsertWithWarnings((trx) =>
        Counter.query(trx)
          .withSchema(db)
          .insert({ name: 'b', hits: 8 })
          .onConflict('name')
          .merge(['hits']),
      );

      const row = await knex('ura_counter').where('name', 'b').first();

      expect(row.hits).to.equal(8);
      expect(result.id).to.equal(2);
    });

    it('a model in merge() and the id of the existing row', async () => {
      const { result } = await upsertWithWarnings((trx) =>
        Counter.query(trx)
          .insert({ name: 'b', hits: 1 })
          .onConflict('name')
          .merge({ note: 'merged' }),
      );

      const row = await knex('ura_counter').where('name', 'b').first();

      expect([row.hits, row.note]).to.eql([5, 'merged']);
      expect(result.id).to.equal(2);
    });
  });
};
