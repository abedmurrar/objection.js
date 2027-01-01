const expect = require('expect.js');
const { Model, ValidationError, snakeCaseMappers } = require('../..');

module.exports = (session) => {
  describe('cursorPage()', () => {
    const knex = session.knex;
    const ROWS = 37;

    class Item extends Model {
      static get tableName() {
        return 'cursor_page_items';
      }

      static get idColumn() {
        return ['k1', 'k2'];
      }

      static get columnNameMappers() {
        return snakeCaseMappers();
      }
    }

    class Tag extends Model {
      static get tableName() {
        return 'cursor_page_tags';
      }

      static get relationMappings() {
        return {
          item: {
            relation: Model.BelongsToOneRelation,
            modelClass: Item,
            join: {
              from: ['cursor_page_tags.item_k1', 'cursor_page_tags.item_k2'],
              to: ['cursor_page_items.k1', 'cursor_page_items.k2'],
            },
          },
        };
      }
    }

    Item.relationMappings = {
      tags: {
        relation: Model.HasManyRelation,
        modelClass: Tag,
        join: {
          from: ['cursor_page_items.k1', 'cursor_page_items.k2'],
          to: ['cursor_page_tags.item_k1', 'cursor_page_tags.item_k2'],
        },
      },
    };

    const BoundItem = Item.bindKnex(knex);
    const queries = [];
    const onQuery = (query) => queries.push(query);

    before(async () => {
      await knex.schema.dropTableIfExists('cursor_page_tags');
      await knex.schema.dropTableIfExists('cursor_page_items');
      await knex.schema.createTable('cursor_page_items', (table) => {
        table.integer('k1').notNullable();
        table.string('k2', 16).notNullable();
        table.string('group_name').notNullable();
        table.integer('score').notNullable();
        // Null in every third row.
        table.integer('rating');
        table.string('note', 16);
        table.dateTime('created_at').notNullable();
        table.primary(['k1', 'k2']);
      });
      await knex.schema.createTable('cursor_page_tags', (table) => {
        table.increments('id');
        table.integer('item_k1');
        table.string('item_k2', 16);
        table.string('label');
      });

      const items = [];
      const tags = [];

      for (let i = 0; i < ROWS; ++i) {
        const k1 = i % 4;
        const k2 = `k${String(i).padStart(2, '0')}`;
        // Many equal values, so that the id breaks the ties.
        items.push({
          k1,
          k2,
          group_name: `g${i % 3}`,
          score: i % 5,
          rating: i % 3 === 0 ? null : i % 4,
          note: i % 7 < 3 ? null : `n${i % 2}`,
          created_at: new Date(Date.UTC(2026, 0, 1 + (i % 7))),
        });
        tags.push({ item_k1: k1, item_k2: k2, label: `tag ${i}` });
      }

      await knex.batchInsert('cursor_page_items', items, 20);
      await knex.batchInsert('cursor_page_tags', tags, 20);
    });

    after(async () => {
      await knex.schema.dropTableIfExists('cursor_page_tags');
      await knex.schema.dropTableIfExists('cursor_page_items');
    });

    beforeEach(() => {
      queries.length = 0;
      knex.on('query', onQuery);
    });

    afterEach(() => {
      knex.off('query', onQuery);
    });

    const key = (item) => `${item.k1}/${item.k2}`;

    async function walk(build, limit) {
      const keys = [];
      let after = null;
      let pages = 0;

      do {
        const page = await build().cursorPage(limit, after);
        expect(page.results.length).to.be.lessThan(limit + 1);
        keys.push(...page.results.map(key));
        after = page.next;
        pages++;
        expect(pages).to.be.lessThan(ROWS + 2);
      } while (after !== null);

      return { keys, pages };
    }

    // The ids go in the direction of the last column, which is `desc` for the third item.
    const orders = [
      ['the ids only', (qb) => qb],
      ['one column, ascending', (qb) => qb.orderBy('score')],
      ['one column, descending', (qb) => qb.orderBy('score', 'desc'), 'desc'],
      [
        'two columns, mixed directions',
        (qb) => qb.orderBy('group_name').orderBy('score', 'desc'),
        'desc',
      ],
      [
        'an array of columns',
        (qb) => qb.orderBy([{ column: 'cursor_page_items.group_name', order: 'desc' }, 'score']),
      ],
      ['a date column', (qb) => qb.orderBy('created_at', 'desc'), 'desc'],
      ['part of the id, descending', (qb) => qb.orderBy('k2', 'desc'), 'desc'],
      ['a column with nulls, ascending', (qb) => qb.orderBy('rating')],
      ['a column with nulls, descending', (qb) => qb.orderBy('rating', 'desc'), 'desc'],
      ['a column with nulls first, ascending', (qb) => qb.orderBy('rating', 'asc', 'first')],
      ['a column with nulls last, ascending', (qb) => qb.orderBy('rating', 'asc', 'last')],
      [
        'a column with nulls first, descending',
        (qb) => qb.orderBy('rating', 'desc', 'first'),
        'desc',
      ],
      [
        'a column with nulls last, descending',
        (qb) => qb.orderBy('rating', 'desc', 'last'),
        'desc',
      ],
      ['two columns with nulls', (qb) => qb.orderBy('rating', 'desc').orderBy('note')],
      [
        'two columns with nulls, the second descending',
        (qb) => qb.orderBy('rating').orderBy('note', 'desc'),
        'desc',
      ],
      [
        'an array of columns with nulls',
        (qb) =>
          qb.orderBy([
            { column: 'group_name' },
            { column: 'note', order: 'asc', nulls: 'last' },
            { column: 'rating', order: 'desc', nulls: 'first' },
          ]),
        'desc',
      ],
    ];

    for (const [name, order, idOrder = 'asc'] of orders) {
      it(`should page through every row once, ordered by ${name}`, async () => {
        const ids = name === 'part of the id, descending' ? ['k1'] : ['k1', 'k2'];
        const sorted = ids.reduce((qb, id) => qb.orderBy(id, idOrder), order(BoundItem.query()));
        const full = (await sorted).map(key);
        const { keys, pages } = await walk(() => order(BoundItem.query()), 5);

        expect(full).to.have.length(ROWS);
        expect(keys).to.eql(full);
        expect(pages).to.equal(Math.ceil(ROWS / 5));
      });
    }

    it('should have the same pages when it is called before orderBy()', async () => {
      for (const order of ['asc', 'desc']) {
        const { keys: wanted } = await walk(() => BoundItem.query().orderBy('score', order), 5);
        const keys = [];

        for (let after; after !== null && keys.length <= ROWS; ) {
          const page = await BoundItem.query().cursorPage(5, after).orderBy('score', order);
          keys.push(...page.results.map(key));
          after = page.next;
        }

        expect(keys).to.eql(wanted);
      }
    });

    it('should return next: null on the last page, also when it is full', async () => {
      const page = await BoundItem.query().cursorPage(ROWS);
      expect(page.results).to.have.length(ROWS);
      expect(page.next).to.equal(null);

      const empty = await BoundItem.query().where('score', '>', 100).cursorPage(10);
      expect(empty).to.eql({ results: [], next: null });
    });

    describe('rows whose sort column is null', () => {
      const nullsOf = (page) => page.results.filter((it) => it.rating === null).length;

      it('should read them with a second query, for the page that they start on', async () => {
        const build = () => BoundItem.query().orderBy('rating', 'desc', 'last');
        const rated = (await BoundItem.query().whereNotNull('rating')).length;
        const first = await build().cursorPage(rated - 2);

        queries.length = 0;
        const second = await build().cursorPage(5, first.next);

        expect(second.results).to.have.length(5);
        expect(nullsOf(second)).to.equal(3);
        expect(queries).to.have.length(2);

        queries.length = 0;
        const third = await build().cursorPage(100, second.next);

        expect(third.results).to.have.length(ROWS - rated - 3);
        expect(third.next).to.equal(null);
        expect(queries).to.have.length(1);
      });

      it('should read the other rows with a second query when the nulls are first', async () => {
        const build = () => BoundItem.query().orderBy('rating', 'asc', 'first');
        const unrated = (await BoundItem.query().whereNull('rating')).length;
        const first = await build().cursorPage(unrated - 2);

        queries.length = 0;
        const second = await build().cursorPage(5, first.next);

        expect(second.results).to.have.length(5);
        expect(nullsOf(second)).to.equal(2);
        expect(queries).to.have.length(2);

        queries.length = 0;
        await build().cursorPage(5, second.next);

        expect(queries).to.have.length(1);
      });

      it('should keep the conditions of the query in the second query', async () => {
        const build = () =>
          BoundItem.query().where('score', 0).orWhere('score', 4).orderBy('rating', 'desc', 'last');
        const full = (await build().orderBy('k1', 'desc').orderBy('k2', 'desc')).map(key);
        const { keys } = await walk(build, 4);

        expect(keys).to.eql(full);
      });

      it('should load the relations of the rows of both queries at once', async () => {
        const build = () =>
          BoundItem.query().withGraphFetched('tags').orderBy('rating', 'desc', 'last');
        const rated = (await BoundItem.query().whereNotNull('rating')).length;
        const first = await build().cursorPage(rated - 2);

        queries.length = 0;
        const second = await build().cursorPage(5, first.next);

        expect(second.results.map((it) => it.tags.length)).to.eql([1, 1, 1, 1, 1]);
        expect(queries).to.have.length(3);
      });
    });

    it('should keep the conditions of the query, also with orWhere()', async () => {
      const build = () =>
        BoundItem.query().where('score', 0).orWhere('score', 4).orderBy('group_name');
      const full = (await build().orderBy('k1').orderBy('k2')).map(key);
      const { keys } = await walk(build, 3);

      expect(keys).to.eql(full);
    });

    it('should not count the rows', async () => {
      const first = await BoundItem.query().orderBy('score').cursorPage(5);
      queries.length = 0;
      await BoundItem.query().orderBy('score').cursorPage(5, first.next);

      expect(queries).to.have.length(1);
      expect(queries[0].sql).not.to.match(/count\(/i);
      expect(queries[0].sql).to.match(/limit/i);
    });

    it('should bind the values of the cursor', async () => {
      const cursor = Buffer.from(JSON.stringify(["x' or 1=1 --", 0, 'k00'])).toString('base64url');
      queries.length = 0;
      const page = await BoundItem.query().orderBy('group_name').cursorPage(5, cursor);

      expect(page.results).to.eql([]);
      expect(queries.some((it) => it.sql.includes('1=1'))).to.equal(false);
      // Where nulls sort last, a second query reads the rows with a null.
      expect(queries[0].bindings).to.contain("x' or 1=1 --");
    });

    it('should take a cursor of the same columns, written in another way', async () => {
      const query = () => BoundItem.query().orderBy('score');
      const all = await query();
      const { next } = await query().cursorPage(5);
      const ids = (rows) => rows.map((it) => [it.k1, it.k2]);
      // The cursors of older versions are only the values.
      const { v } = JSON.parse(Buffer.from(next, 'base64url').toString());
      const old = Buffer.from(JSON.stringify(v)).toString('base64url');

      const pages = [
        await query().cursorPage(5, old),
        await BoundItem.query().orderBy('cursor_page_items.score').cursorPage(5, next),
        await BoundItem.query()
          .orderBy([{ column: 'score', order: 'asc' }])
          .cursorPage(5, next),
      ];

      const [second] = pages;
      expect(second.results).to.have.length(5);
      expect(second.results.every((it) => it.score >= all[4].score)).to.equal(true);

      for (const page of pages) {
        expect(ids(page.results)).to.eql(ids(second.results));
      }
    });

    // The ids were always ascending before 5.26.0, as in `orderBy('score', 'desc').orderBy('k1')`.
    it('should go on in the order of a cursor of an older version', async () => {
      const query = () => BoundItem.query().orderBy('score', 'desc');
      const inOldOrder = () => query().orderBy('k1').orderBy('k2');
      const full = (await inOldOrder()).map(key);
      const first = await inOldOrder().cursorPage(3);
      // Before 5.18.0, a cursor was only the values.
      const { v } = JSON.parse(Buffer.from(first.next, 'base64url').toString());
      const values = Buffer.from(JSON.stringify(v)).toString('base64url');

      for (const cursor of [first.next, values]) {
        const keys = first.results.map(key);

        for (let after = cursor; after !== null && keys.length <= ROWS; ) {
          const page = await query().cursorPage(3, after);
          keys.push(...page.results.map(key));
          after = page.next;
        }

        expect(keys).to.eql(full);
      }
    });

    it('should read the rows before a cursor with the opposite order, without the ids', async () => {
      for (const [order, opposite] of [
        ['asc', 'desc'],
        ['desc', 'asc'],
      ]) {
        const first = await BoundItem.query().orderBy('score', order).cursorPage(5);
        const before = await BoundItem.query()
          .orderBy('score', opposite)
          .cursorPage(10, first.next);

        expect(before.next).to.equal(null);
        expect(before.results.map(key)).to.eql(first.results.slice(0, 4).reverse().map(key));
      }
    });

    it('should read the rows before a cursor with the opposite order', async () => {
      const order = (direction) =>
        ['score', 'k1', 'k2'].map((column) => ({ column, order: direction }));
      const first = await BoundItem.query().orderBy(order('asc')).cursorPage(5);
      const before = await BoundItem.query().orderBy(order('desc')).cursorPage(10, first.next);

      expect(before.next).to.equal(null);
      expect(before.results.map((it) => [it.k1, it.k2])).to.eql(
        first.results
          .slice(0, 4)
          .reverse()
          .map((it) => [it.k1, it.k2]),
      );
    });

    it('should load relations with withGraphFetched() for the page only', async () => {
      const page = await BoundItem.query().withGraphFetched('tags').orderBy('score').cursorPage(4);

      expect(page.results).to.have.length(4);
      expect(page.results.every((it) => it.tags.length === 1)).to.equal(true);

      const tagQuery = queries.find((it) => /cursor_page_tags/.test(it.sql));
      // The fifth row, which only tells that there's a next page, isn't loaded.
      expect(tagQuery.bindings.length).to.equal(8);
    });

    // The rows that a join gives an item have the same place in the order, so a page
    // can't end between them.
    for (const column of ['score', 'rating']) {
      it(`should page through a union in from(), ordered by ${column}`, async () => {
        const union = () =>
          BoundItem.query()
            .where('score', '<=', 2)
            .union(BoundItem.query().where('score', '>=', 2));
        const full = (await BoundItem.query().orderBy([column, 'k1', 'k2'])).map(key);
        const { keys } = await walk(
          () => BoundItem.query().from(union().as('cursor_page_items')).orderBy(column),
          5,
        );

        expect(full).to.have.length(ROWS);
        expect(keys).to.eql(full);
      });
    }

    describe('with a condition on several joined rows of each item', () => {
      before(async () => {
        const tags = await knex('cursor_page_tags').select('item_k1', 'item_k2');
        const more = tags.flatMap((tag) => ['b', 'c'].map((label) => ({ ...tag, label })));
        await knex.batchInsert('cursor_page_tags', more, 20);
      });

      after(async () => {
        await knex('cursor_page_tags').whereIn('label', ['b', 'c']).delete();
      });

      const ways = {
        'groupBy()': () =>
          BoundItem.query()
            .select('cursor_page_items.*')
            .count('tags.id as tagCount')
            .joinRelated('tags')
            .groupBy('cursor_page_items.k1', 'cursor_page_items.k2'),
        'whereExists()': () => BoundItem.query().whereExists(BoundItem.relatedQuery('tags')),
      };

      for (const [name, build] of Object.entries(ways)) {
        for (const column of ['score', 'rating']) {
          it(`should page through every item once with ${name}, ordered by ${column}`, async () => {
            const full = (await BoundItem.query().orderBy([column, 'k1', 'k2'])).map(key);
            const { keys } = await walk(() => build().orderBy(column), 5);

            expect(full).to.have.length(ROWS);
            expect(keys).to.eql(full);
          });
        }
      }

      it('should count the joined rows of each item with groupBy()', async () => {
        const { results } = await ways['groupBy()']().cursorPage(5);
        expect(results.map((item) => Number(item.tagCount))).to.eql([3, 3, 3, 3, 3]);
      });
    });

    describe('invalid cursors', () => {
      const cursors = [
        ['with characters outside base64url', 'abc$'],
        ['that is not JSON', Buffer.from('not json').toString('base64url')],
        ['that is not an array', Buffer.from('{"a":1}').toString('base64url')],
        ['without values', Buffer.from('{"k":"abc","v":null}').toString('base64url')],
        ['with too few values', Buffer.from('[1]').toString('base64url')],
        ['with an object value', Buffer.from('["g0",{"a":1},"k00"]').toString('base64url')],
        ['with an array value', Buffer.from('["g0",[1],"k00"]').toString('base64url')],
        ['with a null for an id column', Buffer.from('["g0",null,"k00"]').toString('base64url')],
        [
          'with an invalid date',
          Buffer.from('["g0",{"$date":"nope"},"k00"]').toString('base64url'),
        ],
        ['that is too long', 'a'.repeat(5000)],
        [
          'with a date text that is not a date',
          Buffer.from(
            `["g0",{"$date":"2026-01-01T00:00:00.000Z","$text":"1' or '1'='1"},"k00"]`,
          ).toString('base64url'),
        ],
        [
          'with a date text and another key',
          Buffer.from(
            '["g0",{"$date":"2026-01-01T00:00:00.000Z","$text":"2026-01-01","x":1},"k00"]',
          ).toString('base64url'),
        ],
      ];

      // On MySQL and MariaDB, the first query by a column asks for its type.
      before(() => BoundItem.query().orderBy('group_name').cursorPage(1));

      for (const [name, cursor] of cursors) {
        it(`should reject a cursor ${name} without a query`, async () => {
          let error = null;

          try {
            await BoundItem.query().orderBy('group_name').cursorPage(5, cursor);
          } catch (err) {
            error = err;
          }

          expect(error).to.be.a(ValidationError);
          expect(error.type).to.equal('InvalidCursor');
          expect(error.statusCode).to.equal(400);
          expect(queries).to.have.length(0);
        });
      }

      it('should reject a cursor of a query with as many other sort columns', async () => {
        const page = await BoundItem.query().orderBy('score').cursorPage(5);
        queries.length = 0;
        let error = null;

        try {
          await BoundItem.query().orderBy('rating').cursorPage(5, page.next);
        } catch (err) {
          error = err;
        }

        expect(error).to.be.a(ValidationError);
        expect(error.type).to.equal('InvalidCursor');
        expect(queries).to.have.length(0);
      });

      it('should reject a cursor of a query with other sort columns', async () => {
        const page = await BoundItem.query().orderBy('score').cursorPage(5);
        let error = null;

        try {
          await BoundItem.query().orderBy('score').orderBy('group_name').cursorPage(5, page.next);
        } catch (err) {
          error = err;
        }

        expect(error).to.be.a(ValidationError);
      });
    });

    describe('queries that cursorPage() rejects', () => {
      const cases = [
        ['limit()', () => BoundItem.query().limit(3), /limit\(\)/],
        ['offset()', () => BoundItem.query().offset(3), /offset\(\)/],
        ['page()', () => BoundItem.query().page(0, 3), /page\(\)/],
        ['first()', () => BoundItem.query().first(), /first\(\)/],
        ['orderByRaw()', () => BoundItem.query().orderByRaw('score'), /orderByRaw\(\)/],
        [
          'a raw orderBy() column',
          () => BoundItem.query().orderBy(Item.raw('score')),
          /column names/,
        ],
        [
          'withGraphJoined()',
          () => BoundItem.query().withGraphJoined('tags'),
          /withGraphJoined\(\)/,
        ],
        ['a write', () => BoundItem.query().patch({ score: 1 }), /find rows/],
        ...['union', 'unionAll', 'intersect', 'except'].map((name) => [
          `${name}()`,
          () => BoundItem.query()[name](BoundItem.query().where('score', 1)),
          /union in its from\(\)/,
        ]),
      ];

      for (const [name, build, message] of cases) {
        it(`should reject ${name}`, async () => {
          let error = null;

          try {
            await build().cursorPage(5);
          } catch (err) {
            error = err;
          }

          expect(error.message).to.match(/^cursorPage\(\): /);
          expect(error.message).to.match(message);
          expect(queries).to.have.length(0);
        });
      }

      it('should reject a limit that is not a positive integer', () => {
        for (const limit of [0, -1, 1.5, '5', null, Number.NaN]) {
          expect(() => BoundItem.query().cursorPage(limit)).to.throwError(/positive integer/);
        }
      });

      it('should reject a sort column that is not selected', async () => {
        let error = null;

        try {
          await BoundItem.query().select('k1', 'k2').orderBy('score').cursorPage(2);
        } catch (err) {
          error = err;
        }

        expect(error.message).to.match(/score/);
      });
    });
  });
};
