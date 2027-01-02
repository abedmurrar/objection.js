const fc = require('fast-check');
const expect = require('expect.js');
const { Model } = require('../../../');

// A row has one value for each name, so a joined table's column replaces the model's own
// column of that name. Nothing else may change: each run takes a random query with a join,
// makes it with and without such columns, and compares the rows, their order, their
// relations and the pages.
//
// SAME_NAME_RUNS sets the number of runs (100 by default), and SAME_NAME_SEED the seed. A
// failure prints the seed and the smallest case.
const SEED = Number(process.env.SAME_NAME_SEED || 2727);
const RUNS = Number(process.env.SAME_NAME_RUNS || 100);

module.exports = (session) => {
  describe('random queries with a joined column of the same name', function () {
    const knex = session.knex;
    // It refuses rows with two columns of one name.
    const refusesSameNames = knex.client.config.client === 'mariadb';
    this.timeout(120000);

    class Owner extends Model {
      static tableName = 'sn_owners';
      static relationMappings = () => ({
        items: {
          relation: Model.HasManyRelation,
          modelClass: Item,
          join: { from: 'sn_owners.id', to: 'sn_items.ownerId' },
        },
        liked: {
          relation: Model.ManyToManyRelation,
          modelClass: Item,
          join: {
            from: 'sn_owners.id',
            through: { from: 'sn_likes.ownerId', to: 'sn_likes.itemId' },
            to: 'sn_items.id',
          },
        },
      });
    }

    class Item extends Model {
      static tableName = 'sn_items';
      static relationMappings = () => ({
        owner: {
          relation: Model.BelongsToOneRelation,
          modelClass: Owner,
          join: { from: 'sn_items.ownerId', to: 'sn_owners.id' },
        },
        parent: {
          relation: Model.BelongsToOneRelation,
          modelClass: Item,
          join: { from: 'sn_items.parentId', to: 'sn_items.id' },
        },
        children: {
          relation: Model.HasManyRelation,
          modelClass: Item,
          join: { from: 'sn_items.id', to: 'sn_items.parentId' },
        },
        fans: {
          relation: Model.ManyToManyRelation,
          modelClass: Owner,
          join: {
            from: 'sn_items.id',
            through: { from: 'sn_likes.itemId', to: 'sn_likes.ownerId' },
            to: 'sn_owners.id',
          },
        },
      });
    }

    class SortedItem extends Item {
      static orderPagesById = true;
    }

    class OtherItem extends Item {}

    const TABLES = ['sn_likes', 'sn_items', 'sn_owners'];

    before(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('sn_owners', (table) => {
        table.integer('id').primary();
        table.string('name', 10);
        table.integer('price');
        table.integer('ownerId');
        table.integer('parentId');
      });
      await knex.schema.createTable('sn_items', (table) => {
        table.integer('id').primary();
        table.string('name', 10);
        table.integer('price');
        table.integer('ownerId');
        table.integer('parentId');
      });
      await knex.schema.createTable('sn_likes', (table) => {
        table.integer('ownerId');
        table.integer('itemId');
      });

      // The ids of the owners are ids of items too, and so are their other keys, so that
      // a key read from the wrong table finds rows.
      const ids = Array.from({ length: 18 }, (_, i) => i + 1);
      await knex('sn_owners').insert(
        [1, 2, 3, 4].map((id) => ({
          id,
          name: `o${id}`,
          price: 10 - id,
          ownerId: (id % 4) + 1,
          parentId: id + 4,
        })),
      );
      await knex('sn_items').insert(
        ids.map((id) => ({
          id,
          name: `n${id % 5}`,
          price: id % 4,
          ownerId: ((id * 3) % 4) + 1,
          parentId: id > 3 ? id % 3 || null : null,
        })),
      );
      await knex('sn_likes').insert(
        ids.flatMap((id) => [
          { ownerId: (id % 4) + 1, itemId: id },
          { ownerId: ((id + 1) % 4) + 1, itemId: id },
        ]),
      );
    });

    after(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    const roots = {
      query: () => Item.query(knex),
      'query, pages sorted by id': () => SortedItem.query(knex),
      'query cast to a subclass': () => Item.query(knex).castTo(OtherItem),
      'from(subquery)': () =>
        Item.query(knex).from(Item.query().where('id', '>', 0).as('sn_items')),
      'from(union)': () =>
        Item.query(knex).from(
          Item.query()
            .where('id', '<', 9)
            .unionAll(Item.query().where('id', '>=', 9))
            .as('sn_items'),
        ),
      '$relatedQuery(items)': () => Owner.fromJson({ id: 2 }).$relatedQuery('items', knex),
      '$relatedQuery(liked)': () => Owner.fromJson({ id: 2 }).$relatedQuery('liked', knex),
      '$relatedQuery(children)': () => Item.fromJson({ id: 2 }).$relatedQuery('children', knex),
      'relatedQuery(liked)': () => Owner.relatedQuery('liked', knex).for([1, 2]),
    };

    const parts = {
      where: (query) => query.where('sn_items.price', '>', 0),
      whereJoined: (query) => query.where('j.name', '!=', 'o3'),
      orderByPrice: (query) => query.orderBy('sn_items.price', 'desc'),
      orderByName: (query) => query.orderBy('sn_items.name'),
      modifyGraph: (query) => query.modifyGraph('children', (items) => items.orderBy('id', 'desc')),
    };

    const graphs = ['owner', 'parent.owner', 'children.fans', 'fans'];

    const ends = {
      none: (query) => query,
      limit: (query) => query.limit(5).offset(1),
      page: (query) => query.page(1, 4),
      range: (query) => query.range(2, 6),
      cursorPage: (query, after) => query.cursorPage(4, after),
      first: (query) => query.first(),
      findByIds: (query) => query.findByIds([2, 7, 8, 9]),
      limitPerParent: (query) => query.limitPerParent(2),
    };

    const COLUMNS = ['id', 'name', 'price', 'ownerId', 'parentId'];
    const plain = (value) => JSON.parse(JSON.stringify(value ?? null));
    const rowsOf = (result) => (Array.isArray(result) ? result : (result?.results ?? [result]));
    const errors = new Map();

    async function outcomeOf(query) {
      try {
        return plain(await query);
      } catch (err) {
        return `error: ${err.nativeError?.message ?? err.message}`;
      }
    }

    // The rows without the columns that the joined ones replace.
    const without = (result, columns) =>
      rowsOf(result).map((row) =>
        Object.fromEntries(Object.entries(row ?? {}).filter(([name]) => !columns.includes(name))),
      );

    it('should keep the own columns without a select', async function () {
      if (refusesSameNames) {
        this.skip();
      }

      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom('from(subquery)', 'from(union)', 'query'),
          fc.subarray(Object.keys(parts)),
          fc.subarray(graphs, { maxLength: 3 }),
          fc.constantFrom('none', 'limit', 'page', 'range', 'first', 'findByIds'),
          async (root, picked, graph, end) => {
            const build = () => {
              const query = roots[root]().join('sn_owners as j', 'j.id', 'sn_items.ownerId');

              for (const name of picked) {
                parts[name](query);
              }

              if (graph.length > 0) {
                query.withGraphFetched(`[${graph.join(', ')}]`);
              }

              return ends[end](query.orderBy('sn_items.id'));
            };

            const wanted = plain(await build().select('sn_items.*'));
            expect(plain(await build())).to.eql(wanted);
          },
        ),
        { numRuns: RUNS, seed: SEED },
      );
    });

    it('should only change the columns of that name', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.record({
            root: fc.constantFrom(...Object.keys(roots)),
            picked: fc.subarray(Object.keys(parts)),
            graph: fc.subarray(graphs, { maxLength: 3 }),
            end: fc.constantFrom(...Object.keys(ends)),
            joined: fc.subarray(COLUMNS, { minLength: 1 }),
            // `sn_items.*` or only the columns that no joined column replaces.
            star: fc.boolean(),
          }),
          async ({ root, picked, graph, end, joined, star }) => {
            fc.pre(end !== 'limitPerParent' || root === 'relatedQuery(liked)');
            const isCursor = end === 'cursorPage';
            const own = COLUMNS.filter((name) => !joined.includes(name));
            const selects = (own) => own.map((name) => `sn_items.${name}`);

            const build = (columns, after) => {
              const query = roots[root]()
                .join('sn_owners as j', 'j.id', 'sn_items.ownerId')
                .select('sn_items.id as rowId', ...columns);

              for (const name of picked) {
                parts[name](query);
              }

              if (graph.length > 0) {
                query.withGraphFetched(`[${graph.join(', ')}]`);
              }

              if (!isCursor) {
                query.orderBy('sn_items.id');
              }

              return ends[end](query, after);
            };

            const replaced = [
              ...(star && !refusesSameNames ? ['sn_items.*'] : selects(own)),
              ...joined.map((name) => `j.${name}`),
            ];
            let after;

            for (let page = 0; page < (isCursor ? 3 : 1); page++) {
              const wanted = await outcomeOf(build(['sn_items.*'], after));
              const found = await outcomeOf(build(replaced, after));

              if (typeof found === 'string') {
                // Loud: collected, and checked below.
                errors.set(found.replace(/`[^`]*`|"[^"]*"/g, '?').slice(0, 160), {
                  root,
                  picked,
                  graph,
                  end,
                  replaced,
                });
                expect(wanted).to.not.be.a('string');
                return;
              }

              expect(without(found, joined)).to.eql(without(wanted, joined));

              if (found.total !== undefined) {
                expect(found.total).to.eql(wanted.total);
              }

              if (isCursor) {
                expect(Boolean(found.next)).to.be(Boolean(wanted.next));
                // The next page starts where this one ended.
                after = found.next ?? undefined;

                if (!after) {
                  return;
                }
              }
            }
          },
        ),
        { numRuns: RUNS, seed: SEED },
      );

      expect([...errors]).to.eql([]);
    });
  });
};
