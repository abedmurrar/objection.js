const expect = require('expect.js');
const { Model, fn, ref } = require('../../../');

// `fn.jsonTable()`, a table of the items of a JSON array, and `collate()`.
module.exports = (session) => {
  const { knex } = session;

  describe('fn.jsonTable()', () => {
    // On MySQL, the texts of `JSON_TABLE()` have the collation of the connection, and
    // can't be compared with a column that has another one.
    const collation = session.isMySql() ? 'utf8mb4_unicode_ci' : null;
    const sameCollation = (column) => (collation ? ref(column).collate(collation) : ref(column));

    class Shop extends Model {
      static tableName = 'jt_shops';
      static jsonAttributes = ['data'];
    }

    before(async () => {
      Shop.knex(knex);

      await knex.schema.dropTableIfExists('jt_shops');
      await knex.schema.createTable('jt_shops', (table) => {
        table.integer('id').primary();
        const name = table.string('name');
        if (collation) {
          name.collate(collation);
        }
        table.jsonb('data');
      });
      await Shop.query().insert([
        { id: 1, name: 'North', data: { items: [{ sku: 'a', count: 2 }, { sku: 'b' }] } },
        { id: 2, name: 'south', data: { items: [{ sku: 'a', count: 5 }] } },
        { id: 3, name: 'West', data: { items: [] } },
      ]);
    });

    after(() => knex.schema.dropTableIfExists('jt_shops'));

    if (session.isSqlite()) {
      it('throws', async () => {
        const table = fn.jsonTable([1], '$[*]', { id: 'int' }).as('ids');
        let error = null;

        try {
          await Shop.query().crossJoin(table);
        } catch (err) {
          error = err;
        }

        expect(error.message).to.contain('SQLite has no JSON_TABLE()');
      });
    } else {
      describe('in queries', () => {
        before(async function () {
          if (session.isPostgres()) {
            const { rows } = await knex.raw('show server_version_num');

            // PostgreSQL has `JSON_TABLE()` since version 17.
            if (Number(rows[0].server_version_num) < 170000) {
              this.skip();
            }
          }
        });

        it('joins the items of a value', async () => {
          const wanted = [{ name: 'North' }, { name: 'it\'s ? \\ "x"' }, { name: 'West' }];
          const names = fn.jsonTable(wanted, '$[*]', { name: 'varchar(50)', n: 'for ordinality' });

          const rows = await Shop.query()
            .select('jt_shops.id', 'wanted.n')
            .join(names.as('wanted'), sameCollation('wanted.name'), 'jt_shops.name')
            .orderBy('jt_shops.id');

          expect(rows.map((row) => [row.id, Number(row.n)])).to.eql([
            [1, 1],
            [3, 3],
          ]);

          const all = await Shop.query()
            .select('wanted.name')
            .from(names.as('wanted'))
            .orderBy('n');
          expect(all.map((row) => row.name)).to.eql(wanted.map((it) => it.name));
        });

        it('joins the items of a column, for each row', async () => {
          const items = fn
            .jsonTable(Shop.ref('data'), '$.items[*]', {
              sku: 'varchar(20)',
              amount: { type: 'int', path: '$.count' },
            })
            .as('items');
          const sold = () => Shop.query().select('jt_shops.id', 'items.sku', 'items.amount');

          expect(await sold().crossJoin(items).orderBy(['jt_shops.id', 'items.sku'])).to.eql([
            { id: 1, sku: 'a', amount: 2 },
            { id: 1, sku: 'b', amount: null },
            { id: 2, sku: 'a', amount: 5 },
          ]);
          expect(
            await sold()
              .leftJoin(items, (join) => join.on(ref('items.amount').gt(2)))
              .orderBy('jt_shops.id'),
          ).to.eql([
            { id: 1, sku: null, amount: null },
            { id: 2, sku: 'a', amount: 5 },
            { id: 3, sku: null, amount: null },
          ]);
        });

        it('takes JSON text, and works in a subquery', async () => {
          const ids = (json) =>
            Shop.query()
              .from(fn.jsonTable(json, '$[*]', { id: { type: 'int', path: '$' } }).as('ids'))
              .select('ids.id');
          const find = async (json) =>
            (await Shop.query().whereIn('id', ids(json)).orderBy('id')).map((row) => row.id);

          expect(await find([1, 3, 9])).to.eql([1, 3]);
          expect(await find('[2, 2]')).to.eql([2]);
          expect(await find([])).to.eql([]);
        });

        if (session.isMySql()) {
          it('works with prepared statements, and a collation in the type', async () => {
            class PreparedShop extends Shop {
              static usePreparedStatements = true;
            }

            const asked = fn.jsonTable(['North'], '$[*]', {
              name: { type: `varchar(9) collate ${collation}`, path: '$' },
            });
            const rows = await PreparedShop.query()
              .select('jt_shops.id')
              .join(asked.as('asked'), 'asked.name', 'jt_shops.name');

            expect(rows).to.eql([{ id: 1 }]);
          });
        }
      });
    }

    it("throws for what it can't write into the SQL", () => {
      const columns = { id: 'int' };
      const throwsFor =
        (...args) =>
        (message) =>
          expect(() => fn.jsonTable(...args)).to.throwException(message);

      throwsFor([], "$[*]' columns (x int path '$')) --", columns)(/is not a path/);
      throwsFor([], '$[*] ? (@ > 1)', columns)(/is not a path/);
      throwsFor([], '$.a\\', columns)(/is not a path/);
      throwsFor([], undefined, columns)(/is not a path/);
      throwsFor([], '$[*]')(/takes the columns as an object/);
      throwsFor([], '$[*]', {})(/takes the columns as an object/);
      throwsFor([], '$[*]', { id: "int path '$'" })(/column "id".*is not an SQL type name/);
      throwsFor([], '$[*]', { id: { path: '$' } })(/column "id".*is not an SQL type name/);
      throwsFor([], '$[*]', { id: { type: 'int', path: "'" } })(/is not a path/);
      throwsFor([], '$[*]', { "it's": 'int' })(/is not a path/);
    });
  });

  describe('collate()', () => {
    const { knex } = session;
    const collation = session.isMySql() ? 'utf8mb4_bin' : session.isSqlite() ? 'BINARY' : 'C';

    class Word extends Model {
      static tableName = 'jt_words';
    }

    before(async () => {
      Word.knex(knex);

      await knex.schema.dropTableIfExists('jt_words');
      await knex.schema.createTable('jt_words', (table) => {
        table.integer('id').primary();
        table.string('word');
      });
      await Word.query().insert(['b', 'B', 'a', 'A'].map((word, i) => ({ id: i + 1, word })));

      if (session.isMySql()) {
        await knex.raw('alter table jt_words convert to character set utf8mb4');
      }
    });

    after(() => knex.schema.dropTableIfExists('jt_words'));

    const words = (rows) => rows.map((row) => row.word);

    it('sorts and compares by the collation', async () => {
      const word = Word.ref('word').collate(collation);

      expect(words(await Word.query().orderBy(word))).to.eql(['A', 'B', 'a', 'b']);
      expect(words(await Word.query().where(word, 'a'))).to.eql(['a']);
      expect(
        words(
          await Word.query()
            .where(word.in(['a', 'B']))
            .orderBy(word),
        ),
      ).to.eql(['B', 'a']);
    });

    if (session.isSqlite()) {
      it('takes the names of the database', async () => {
        const rows = await Word.query().where(ref('word').collate('NOCASE').eq('A')).orderBy('id');
        expect(words(rows)).to.eql(['a', 'A']);
      });
    }

    it('throws for something else', () => {
      for (const name of ['', 'a b', 'a"', "a'", 'utf8mb4_bin) or 1=1 --', 'a--b', null, 'a;']) {
        expect(() => ref('word').collate(name)).to.throwException(/not the name of a collation/);
      }
    });
  });
};
