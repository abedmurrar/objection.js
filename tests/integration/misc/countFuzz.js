const fc = require('fast-check');
const expect = require('expect.js');
const { Model, raw, ref, fn } = require('../../../');

// The total of `page()` and the result of `resultSize()` must be the number of rows that
// the query finds without a page, for random selects, joins, groups and conditions.
//
// COUNT_FUZZ_RUNS sets the number of random queries (200 by default), and COUNT_FUZZ_SEED
// the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.COUNT_FUZZ_SEED || 3131);
const RUNS = Number(process.env.COUNT_FUZZ_RUNS || 200);

module.exports = (session) => {
  describe('the count of random queries', function () {
    const knex = session.knex;
    // It refuses rows with two columns of one name.
    const refusesSameNames = knex.client.config.client === 'mariadb';
    this.timeout(120000);

    class Owner extends Model {
      static tableName = 'cf_owners';
      static relationMappings = () => ({
        items: {
          relation: Model.HasManyRelation,
          modelClass: Item,
          join: { from: 'cf_owners.id', to: 'cf_items.ownerId' },
        },
      });
    }

    class Item extends Model {
      static tableName = 'cf_items';
      static relationMappings = () => ({
        owner: {
          relation: Model.BelongsToOneRelation,
          modelClass: Owner,
          join: { from: 'cf_items.ownerId', to: 'cf_owners.id' },
        },
      });
    }

    const TABLES = ['cf_items', 'cf_owners'];

    before(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('cf_owners', (table) => {
        table.integer('id').primary();
        table.string('name', 10);
        table.integer('price');
      });
      await knex.schema.createTable('cf_items', (table) => {
        table.integer('id').primary();
        table.integer('ownerId');
        table.string('name', 10);
        table.integer('price');
      });

      await knex('cf_owners').insert([1, 2, 3].map((id) => ({ id, name: `o${id}`, price: id })));
      await knex('cf_items').insert(
        Array.from({ length: 14 }, (_, i) => i + 1).map((id) => ({
          id,
          ownerId: id % 4 === 0 ? null : id % 4,
          name: `n${id % 3}`,
          price: id % 5 === 0 ? null : id % 5,
        })),
      );
    });

    after(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    const roots = {
      query: () => Item.query(knex),
      alias: () => Item.query(knex).alias('a'),
      '$relatedQuery()': () => Owner.fromJson({ id: 2 }).$relatedQuery('items', knex),
      'relatedQuery()': () => Owner.relatedQuery('items', knex).for([1, 2]),
      // `t` of a union is the name of the table that it has in the `from()`.
      union: () =>
        Item.query(knex).from(
          Item.query()
            .where('id', '<', 9)
            .unionAll(Item.query().where('id', '>', 6))
            .as('cf_items'),
        ),
    };

    const selects = {
      id: (query, t) => query.select(`${t}.id`),
      star: (query, t) => query.select(`${t}.*`),
      price: (query, t) => query.select(ref(`${t}.price`)),
      renamed: (query, t) => query.select(`${t}.price as id`),
      upperCase: (query, t) => query.select(`${t}.name as ID`),
      raw: (query) => query.select(raw('1 + 1').as('two')),
      fn: (query, t) => query.select(fn.coalesce(ref(`${t}.price`), 0).as('price')),
      subquery: (query) => query.select(Owner.query().count('cf_owners.id').as('owners')),
      subqueryOfRow: (query, t) =>
        query.select(
          Owner.query()
            .where('cf_owners.id', ref(`${t}.ownerId`))
            .select('cf_owners.name')
            .as('name'),
        ),
      window: (query, t) => query.select(raw('row_number() over (order by ??)', `${t}.id`).as('n')),
    };

    const parts = {
      where: (query, t) => query.where(`${t}.price`, '>', 1),
      orWhere: (query, t) =>
        query.where((group) => group.where(`${t}.name`, 'n1').orWhereNull(`${t}.price`)),
      none: (query, t) => query.where(`${t}.id`, '<', 0),
      join: (query) => query.joinRelated('owner'),
      leftJoin: (query, t) => query.leftJoin('cf_items as o', 'o.ownerId', `${t}.ownerId`),
      orderBy: (query, t) => query.orderBy(`${t}.id`),
    };

    // At most one of these, which decide what a row is.
    const groups = {
      none: null,
      distinct: (query, t) => query.distinct(`${t}.name`, `${t}.price`),
      distinctRows: (query, t) => query.select(`${t}.name`).distinct(),
      groupBy: (query, t) => query.select(`${t}.name`).groupBy(`${t}.name`),
      groupByWithCount: (query, t) =>
        query.select(`${t}.name`).count(`${t}.id as items`).groupBy(`${t}.name`),
      having: (query, t) =>
        query.select(`${t}.name`).groupBy(`${t}.name`).havingRaw('count(*) > ?', [2]),
      aggregate: (query, t) => query.count(`${t}.id as items`).max(`${t}.price as price`),
    };

    it('should be the number of rows', async () => {
      const errors = new Map();

      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(...Object.keys(roots)),
          fc.uniqueArray(fc.constantFrom(...Object.keys(selects)), { maxLength: 4 }),
          fc.subarray(Object.keys(parts)),
          fc.constantFrom('none', 'none', ...Object.keys(groups)),
          async (root, picked, names, group) => {
            const build = () => {
              const query = roots[root]();
              const t = root === 'alias' ? 'a' : 'cf_items';

              // The groups have selects of their own.
              if (groups[group]) {
                groups[group](query, t);
              } else {
                picked.forEach((name) => void selects[name](query, t));
              }

              for (const name of names) {
                // The order would need the column in the groups.
                if (name !== 'orderBy' || !groups[group]) {
                  parts[name](query, t);
                }
              }

              return query;
            };

            const what = `${root}: ${group === 'none' ? picked : group} | ${names}`;
            let rows;

            try {
              rows = await build();
            } catch (err) {
              const message = err.nativeError?.message ?? err.message;

              if (!refusesSameNames || !/duplicate field name/i.test(message)) {
                errors.set(message.slice(0, 200), what);
              }

              return;
            }

            expect({ what, size: await build().resultSize() }).to.eql({ what, size: rows.length });
            const page = await build().page(0, 2);
            expect({ what, total: page.total }).to.eql({ what, total: rows.length });
          },
        ),
        { numRuns: RUNS, seed: SEED },
      );

      // A query that the database rejects tests nothing.
      expect([...errors]).to.eql([]);
    });
  });
};
