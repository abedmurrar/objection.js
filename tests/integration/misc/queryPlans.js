const expect = require('expect.js');
const { Model } = require('../../../');

// The plans of the SQL that objection writes for eager loading, `page()`,
// `cursorPage()` and `limitPerParent()` on MySQL and MariaDB, for 10, 1,000
// and 10,000 keys: no table may be read in full when an index can find the
// rows. A change to that SQL that stops an index from being used, like a
// function around the key column or a key list the optimizer gives up on,
// fails here.
//
// A full scan is `type: ALL`, or `type: index`, a scan of a whole index, which
// MySQL picks when an index has every column the query reads. The tables are
// 5 times larger than the largest key list, so that reading all of one is
// never the right plan. Only base tables count: a derived table
// (`<derived2>`, the rows of the window query of `limitPerParent()`) and the
// table that MariaDB makes of an IN list of more than 1,000 values
// (`<subquery2>`) are read in full by design.
module.exports = (session) => {
  describe('query plans of eager loading and paging on MySQL and MariaDB', () => {
    const knex = session.knex;
    const PARENTS = 50000;

    class Parent extends Model {
      static tableName = 'qp_parent';

      static relationMappings = () => ({
        children: {
          relation: Model.HasManyRelation,
          modelClass: Child,
          join: { from: 'qp_parent.id', to: 'qp_child.parentId' },
        },
      });
    }

    class Tag extends Model {
      static tableName = 'qp_tag';
    }

    class Child extends Model {
      static tableName = 'qp_child';

      static modifiers = {
        top: (query) => query.orderBy('rank', 'desc').limitPerParent(2),
      };

      static relationMappings = () => ({
        parent: {
          relation: Model.BelongsToOneRelation,
          modelClass: Parent,
          join: { from: 'qp_child.parentId', to: 'qp_parent.id' },
        },
        tags: {
          relation: Model.ManyToManyRelation,
          modelClass: Tag,
          join: {
            from: 'qp_child.id',
            through: { from: 'qp_child_tag.childId', to: 'qp_child_tag.tagId' },
            to: 'qp_tag.id',
          },
        },
      });
    }

    class Pair extends Model {
      static tableName = 'qp_pair';
      static idColumn = ['a', 'b'];

      static relationMappings = () => ({
        items: {
          relation: Model.HasManyRelation,
          modelClass: PairItem,
          join: { from: ['qp_pair.a', 'qp_pair.b'], to: ['qp_pair_item.pa', 'qp_pair_item.pb'] },
        },
      });
    }

    class PairItem extends Model {
      static tableName = 'qp_pair_item';
    }

    const TABLES = ['qp_child_tag', 'qp_child', 'qp_tag', 'qp_parent', 'qp_pair_item', 'qp_pair'];

    // The numbers 1 to 1,000,000, made by the server.
    const DIGITS =
      '(select 0 d union all select 1 union all select 2 union all select 3 union all select 4 ' +
      'union all select 5 union all select 6 union all select 7 union all select 8 union all select 9)';
    const NUMBERS = `(select a.d + 10 * b.d + 100 * c.d + 1000 * e.d + 10000 * f.d + 100000 * g.d + 1 as n from ${DIGITS} a, ${DIGITS} b, ${DIGITS} c, ${DIGITS} e, ${DIGITS} f, ${DIGITS} g) numbers`;

    before(async function () {
      if (!session.isMySql()) {
        this.skip();
      }

      // It inserts 550,000 rows.
      this.timeout(120000);

      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('qp_parent', (table) => {
        table.integer('id').primary();
      });
      await knex.schema.createTable('qp_tag', (table) => {
        table.integer('id').primary();
      });
      await knex.schema.createTable('qp_child', (table) => {
        table.integer('id').primary();
        table.integer('parentId').notNullable();
        table.integer('rank').notNullable();
        table.index(['parentId', 'rank']);
      });
      await knex.schema.createTable('qp_child_tag', (table) => {
        table.integer('childId').notNullable();
        table.integer('tagId').notNullable();
        table.primary(['childId', 'tagId']);
        table.index('tagId');
      });
      await knex.schema.createTable('qp_pair', (table) => {
        table.integer('a');
        table.integer('b');
        table.primary(['a', 'b']);
      });
      await knex.schema.createTable('qp_pair_item', (table) => {
        table.integer('id').primary();
        table.integer('pa').notNullable();
        table.integer('pb').notNullable();
        table.index(['pa', 'pb']);
      });

      // 50,000 parents with 3 children each, 50,000 tags, a tag for each
      // child, spread over the tags, and 50,000 pairs with 2 items each.
      await knex.raw(`insert into qp_parent (id) select n from ${NUMBERS} where n <= ${PARENTS}`);
      await knex.raw(`insert into qp_tag (id) select n from ${NUMBERS} where n <= ${PARENTS}`);
      await knex.raw(
        `insert into qp_child (id, parentId, \`rank\`) select n, floor((n - 1) / 3) + 1, (n - 1) % 3 from ${NUMBERS} where n <= ${PARENTS * 3}`,
      );
      await knex.raw(
        `insert into qp_child_tag (childId, tagId) select n, n * 7919 % ${PARENTS} + 1 from ${NUMBERS} where n <= ${PARENTS * 3}`,
      );
      await knex.raw(
        `insert into qp_pair (a, b) select floor((n - 1) / 100) + 1, (n - 1) % 100 + 1 from ${NUMBERS} where n <= ${PARENTS}`,
      );
      await knex.raw(
        `insert into qp_pair_item (id, pa, pb) select n, floor((n - 1) / 200) + 1, floor((n - 1) / 2) % 100 + 1 from ${NUMBERS} where n <= ${PARENTS * 2}`,
      );

      // The plans depend on the statistics, which MySQL updates for a bulk
      // load only later.
      await knex.raw(`analyze table ${TABLES.join(', ')}`);
    });

    after(async () => {
      if (session.isMySql()) {
        for (const table of TABLES) {
          await knex.schema.dropTableIfExists(table);
        }
      }
    });

    // The base tables that a statement reads in full.
    async function fullScansOf(sql, bindings) {
      const [plan] = await knex.raw(`explain format=traditional ${sql}`, bindings);

      return plan
        .filter(
          (row) =>
            (row.type === 'ALL' || row.type === 'index') && row.table && !row.table.startsWith('<'),
        )
        .map((row) => row.table);
    }

    // Runs `run` and returns the full scans of the selects it sent, with the
    // start of their SQL.
    async function fullScansOfQueries(run) {
      const queries = [];
      const listener = (query) => {
        if (/^\s*select/i.test(query.sql) && /\bqp_/.test(query.sql)) {
          queries.push(query);
        }
      };

      knex.on('query', listener);
      let result;
      try {
        result = await run();
      } finally {
        knex.removeListener('query', listener);
      }

      expect(queries.length).to.be.greaterThan(0);
      const scans = [];
      for (const { sql, bindings } of queries) {
        for (const table of await fullScansOf(sql, bindings || [])) {
          scans.push(`${table} in ${sql.slice(0, 80)}`);
        }
      }

      return { scans, result };
    }

    const ids = (count) => Array.from({ length: count }, (_, i) => i + 1);

    it('finds a full scan when there is one', async () => {
      // A function around the key column hides it from the index.
      expect(
        await fullScansOf('select * from qp_child where cast(parentId as char) = ?', ['5']),
      ).to.eql(['qp_child']);
      expect(await fullScansOf('select * from qp_child where parentId = ?', [5])).to.eql([]);
    });

    for (const count of [10, 1000, 10000]) {
      describe(`for ${count} keys`, () => {
        it('a has-many relation', async () => {
          const parents = await Parent.query(knex).whereIn('id', ids(count));
          const { scans } = await fullScansOfQueries(() =>
            Parent.fetchGraph(parents, 'children', { transaction: knex }),
          );

          expect(scans).to.eql([]);
          expect(parents.reduce((sum, it) => sum + it.children.length, 0)).to.equal(count * 3);
        });

        it('a belongs-to-one relation', async () => {
          const children = await Child.query(knex).whereIn('id', ids(count));
          const { scans } = await fullScansOfQueries(() =>
            Child.fetchGraph(children, 'parent', { transaction: knex }),
          );

          expect(scans).to.eql([]);
          expect(children.every((it) => it.parent.id === it.parentId)).to.be(true);
        });

        it('a many-to-many relation', async () => {
          const children = await Child.query(knex).whereIn('id', ids(count));
          const { scans } = await fullScansOfQueries(() =>
            Child.fetchGraph(children, 'tags', { transaction: knex }),
          );

          expect(scans).to.eql([]);
          expect(children.every((it) => it.tags.length === 1)).to.be(true);
        });

        it('limitPerParent()', async () => {
          const parents = await Parent.query(knex).whereIn('id', ids(count));
          const { scans } = await fullScansOfQueries(() =>
            Parent.fetchGraph(parents, 'children(top)', { transaction: knex }),
          );

          expect(scans).to.eql([]);
          expect(parents.every((it) => it.children.length === 2)).to.be(true);
        });

        it('a relation with a composite key', async () => {
          const pairs = await Pair.query(knex).orderBy(['a', 'b']).limit(count);
          const { scans } = await fullScansOfQueries(() =>
            Pair.fetchGraph(pairs, 'items', { transaction: knex }),
          );

          expect(scans).to.eql([]);
          expect(pairs.every((it) => it.items.length === 2)).to.be(true);
        });
      });
    }

    it('page()', async () => {
      const { scans, result } = await fullScansOfQueries(() =>
        Child.query(knex).where('parentId', '<=', 50).orderBy('id').page(2, 20),
      );

      expect(scans).to.eql([]);
      expect(result.total).to.equal(150);
    });

    it('cursorPage()', async () => {
      const query = () => Child.query(knex).where('parentId', '<=', 50).orderBy('rank');
      const { scans, result } = await fullScansOfQueries(async () => {
        const first = await query().cursorPage(20);
        return query().cursorPage(20, first.next);
      });

      expect(scans).to.eql([]);
      expect(result.results.length).to.equal(20);
    });

    // An index ends with the primary key, and can be read backwards. With the ids in the
    // other direction, every page read and sorted all the rows.
    it('cursorPage() should read the rows in the order of the index, in both directions', async () => {
      for (const order of ['asc', 'desc']) {
        const queries = [];
        const listener = (query) => queries.push(query);
        const query = () =>
          Child.query(knex).orderBy([
            { column: 'parentId', order },
            { column: 'rank', order },
          ]);

        knex.on('query', listener);

        try {
          const first = await query().cursorPage(20);
          await query().cursorPage(20, first.next);
        } finally {
          knex.off('query', listener);
        }

        const pages = queries.filter((it) => it.sql.includes('objectioncursortext0'));
        expect(pages).to.have.length(2);

        for (const { sql, bindings } of pages) {
          const [[row]] = await knex.raw(`explain format=traditional ${sql}`, bindings);
          expect(row.key).to.be.ok();
          expect(row.Extra ?? '').not.to.contain('filesort');
        }
      }
    });
  });
};
