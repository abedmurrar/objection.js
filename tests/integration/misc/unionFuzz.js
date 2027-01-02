const fc = require('fast-check');
const expect = require('expect.js');
const { Model } = require('../../../');

// A query with a union, an intersection or a difference must find what its two queries
// find on their own, put together here: for random queries, orders, limits, pages, counts
// and relations.
//
// UNION_FUZZ_RUNS sets the number of random queries (150 by default), and UNION_FUZZ_SEED
// the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.UNION_FUZZ_SEED || 2121);
const RUNS = Number(process.env.UNION_FUZZ_RUNS || 150);

module.exports = (session) => {
  describe('random queries with a union', function () {
    const { knex } = session;
    this.timeout(120000);

    class Owner extends Model {
      static tableName = 'uf_owners';
      static relationMappings = () => ({
        items: {
          relation: Model.HasManyRelation,
          modelClass: Item,
          join: { from: 'uf_owners.id', to: 'uf_items.ownerId' },
        },
        liked: {
          relation: Model.ManyToManyRelation,
          modelClass: Item,
          join: {
            from: 'uf_owners.id',
            through: { from: 'uf_likes.ownerId', to: 'uf_likes.itemId' },
            to: 'uf_items.id',
          },
        },
      });
    }

    class Item extends Model {
      static tableName = 'uf_items';
      static relationMappings = () => ({
        owner: {
          relation: Model.BelongsToOneRelation,
          modelClass: Owner,
          join: { from: 'uf_items.ownerId', to: 'uf_owners.id' },
        },
      });
    }

    const TABLES = ['uf_likes', 'uf_items', 'uf_owners'];
    const dropTables = async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async () => {
      await dropTables();
      await knex.schema.createTable('uf_owners', (table) => {
        table.integer('id').primary();
        table.string('name', 10);
      });
      await knex.schema.createTable('uf_items', (table) => {
        table.integer('id').primary();
        table.integer('ownerId');
        table.string('name', 10);
        table.integer('price');
      });
      await knex.schema.createTable('uf_likes', (table) => {
        table.integer('ownerId');
        table.integer('itemId');
      });

      const ids = Array.from({ length: 14 }, (_, i) => i + 1);
      await knex('uf_owners').insert([1, 2, 3].map((id) => ({ id, name: `o${id}` })));
      await knex('uf_items').insert(
        ids.map((id) => ({
          id,
          ownerId: id % 4 === 0 ? null : id % 4,
          name: `n${id % 3}`,
          price: id % 5 === 0 ? null : id % 5,
        })),
      );
      await knex('uf_likes').insert(ids.map((id) => ({ ownerId: (id % 3) + 1, itemId: id })));
    });

    after(dropTables);

    const roots = {
      query: () => Item.query(knex),
      '$relatedQuery(items)': () => Owner.fromJson({ id: 2 }).$relatedQuery('items', knex),
      '$relatedQuery(liked)': () => Owner.fromJson({ id: 2 }).$relatedQuery('liked', knex),
      'relatedQuery(items)': () => Owner.relatedQuery('items', knex).for([1, 2]),
      'relatedQuery(liked)': () => Owner.relatedQuery('liked', knex).for([1, 3]),
    };

    const conditions = {
      where: (query) => query.where('uf_items.price', '<', 3),
      whereIn: (query) => query.whereIn('uf_items.ownerId', [2, 3]),
      whereGroup: (query) =>
        query.where((group) => group.where('uf_items.price', 1).orWhereNull('uf_items.ownerId')),
      orWhere: (query) => query.orWhere('uf_items.name', 'n1'),
      joinRelated: (query) => query.joinRelated('owner as o').where('o.name', '!=', 'o1'),
      whereExists: (query) => query.whereExists(Item.relatedQuery('owner').where('name', 'o2')),
      orderAndLimit: (query) => query.orderBy('uf_items.id', 'desc').limit(3),
    };

    // Both queries have the same. SQLite sorts a union with a join only by a name that an `as`
    // gives.
    const selects = {
      nothing: (query) => query,
      table: (query) => query.select('uf_items.*'),
      'id and price': (query) => query.select('uf_items.id as id', 'uf_items.price'),
      'id and key': (query) => query.select('uf_items.id as id', 'uf_items.ownerId'),
      subquery: (query) =>
        query.select(
          'uf_items.id as id',
          Item.relatedQuery('owner').select('name').as('ownerName'),
        ),
    };

    const key = (row) => JSON.stringify(Object.entries(row).sort(([a], [b]) => (a < b ? -1 : 1)));
    const unique = (rows) => [...new Map(rows.map((row) => [key(row), row])).values()];
    const has = (rows) => {
      const keys = new Set(rows.map(key));
      return (row) => keys.has(key(row));
    };

    const sets = {
      unionAll: (a, b) => [...a, ...b],
      union: (a, b) => unique([...a, ...b]),
      intersect: (a, b) => unique(a).filter(has(b)),
      except: (a, b) => unique(a).filter((row) => !has(b)(row)),
    };

    const forms = {
      query: (query) => query(),
      array: (query) => [query()],
      knexQuery: (query) => query().toKnexQuery(),
    };

    const sorted = (rows) => rows.toSorted((a, b) => a.id - b.id);

    // What ends the query, and what it makes of the rows.
    const ends = {
      none: [(query) => query, (rows) => rows.map(key).sort()],
      orderBy: [(query) => query.orderBy('id'), sorted],
      limit: [
        (query) => query.orderBy('id').limit(4).offset(1),
        (rows) => sorted(rows).slice(1, 5),
      ],
      first: [(query) => query.orderBy('id').first(), (rows) => sorted(rows)[0] ?? null],
      resultSize: [(query) => query.resultSize(), (rows) => rows.length],
      page: [
        (query) => query.orderBy('id').page(1, 3),
        (rows) => ({ results: sorted(rows).slice(3, 6), total: rows.length }),
      ],
      range: [
        (query) => query.orderBy('id').range(0, 2),
        (rows) => ({ results: sorted(rows).slice(0, 3), total: rows.length }),
      ],
    };

    const plain = (value) => JSON.parse(JSON.stringify(value ?? null));
    const queryPart = fc.record({
      root: fc.constantFrom(...Object.keys(roots)),
      names: fc.subarray(Object.keys(conditions), { maxLength: 3 }),
    });

    it('should find what the queries find', async () => {
      const errors = new Map();

      await fc.assert(
        fc.asyncProperty(
          queryPart,
          queryPart,
          fc.constantFrom(...Object.keys(selects)),
          fc.constantFrom(...Object.keys(sets)),
          fc.constantFrom(...Object.keys(forms)),
          fc.constantFrom(...Object.keys(ends)),
          fc.boolean(),
          async (first, second, select, set, form, end, graph) => {
            // Its order and limit would be those of the union.
            fc.pre(!first.names.includes('orderAndLimit'));
            // Each query has to select the key of the relation.
            fc.pre(!graph || ['nothing', 'table', 'id and key'].includes(select));

            const build = ({ root, names }) => {
              const query = selects[select](roots[root]());
              names.forEach((name) => conditions[name](query));
              return query;
            };
            const withGraph = (query) => (graph ? query.withGraphFetched('owner') : query);
            const limited = second.names.includes('orderAndLimit');
            const [finish, wantedOf] = ends[end];

            const query = withGraph(build(first))[set](
              forms[form](() => build(second)),
              limited,
            );

            // SQLite has no parentheses around the queries of a union.
            fc.pre(!limited || knex.client.config.client !== 'sqlite3');

            const a = plain(await withGraph(build(first)));
            const b = plain(await withGraph(build(second)));
            const wanted = wantedOf(sets[set](a, b));

            let found;

            try {
              found = plain(await finish(query));
            } catch (err) {
              const message = err.nativeError?.message ?? err.message;
              errors.set(
                message.slice(-120),
                JSON.stringify({ first, second, select, set, form, end, graph }),
              );
              return;
            }

            if (end === 'none') {
              found = found.map(key).sort();
            }

            expect(found).to.eql(wanted);
          },
        ),
        { numRuns: RUNS, seed: SEED },
      );

      expect([...errors]).to.eql([]);
    });
  });
};
