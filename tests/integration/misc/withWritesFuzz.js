const fc = require('fast-check');
const expect = require('expect.js');
const { Model } = require('../../../');

// A write can choose its rows with a `with()`. For random writes of a table and of a
// relation, in a transaction that is rolled back, the rows that change must be the ones
// computed here, and the query must resolve to their number.
//
// WITH_WRITES_RUNS sets the number of random writes (150 by default), and WITH_WRITES_SEED
// the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.WITH_WRITES_SEED || 5151);
const RUNS = Number(process.env.WITH_WRITES_RUNS || 150);

module.exports = (session) => {
  describe('random writes with a with()', function () {
    const { knex } = session;
    this.timeout(120000);

    class Owner extends Model {
      static tableName = 'ww_owners';
      static relationMappings = () => ({
        items: {
          relation: Model.HasManyRelation,
          modelClass: Item,
          join: { from: 'ww_owners.id', to: 'ww_items.ownerId' },
        },
        liked: {
          relation: Model.ManyToManyRelation,
          modelClass: Item,
          join: {
            from: 'ww_owners.id',
            through: { from: 'ww_likes.ownerId', to: 'ww_likes.itemId' },
            to: 'ww_items.id',
          },
        },
      });
    }

    class Item extends Model {
      static tableName = 'ww_items';
    }

    const ids = Array.from({ length: 12 }, (_, i) => i + 1);
    const items = ids.map((id) => ({ id, ownerId: (id % 3) + 1, name: 'old', price: id % 5 }));
    const likes = ids.map((id) => ({ ownerId: ((id + 1) % 3) + 1, itemId: id, stars: id % 4 }));
    const TABLES = ['ww_likes', 'ww_items', 'ww_owners'];

    const dropTables = async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async () => {
      await dropTables();
      await knex.schema.createTable('ww_owners', (table) => {
        table.integer('id').primary();
      });
      await knex.schema.createTable('ww_items', (table) => {
        table.integer('id').primary();
        table.integer('ownerId');
        table.string('name', 10);
        table.integer('price');
      });
      await knex.schema.createTable('ww_likes', (table) => {
        table.integer('ownerId');
        table.integer('itemId');
        table.integer('stars');
      });
      await knex('ww_owners').insert([{ id: 1 }, { id: 2 }, { id: 3 }]);
      await knex('ww_items').insert(items);
      await knex('ww_likes').insert(likes);
    });

    after(dropTables);

    const likerOf = (id) => likes.find(({ itemId }) => itemId === id).ownerId;

    const roots = {
      query: [(trx) => Item.query(trx), () => true],
      '$relatedQuery(items)': [
        (trx) => Owner.fromJson({ id: 2 }).$relatedQuery('items', trx),
        (row) => row.ownerId === 2,
      ],
      'relatedQuery(items)': [
        (trx) => Owner.relatedQuery('items', trx).for([1, 2]),
        (row) => row.ownerId !== 3,
      ],
      '$relatedQuery(liked)': [
        (trx) => Owner.fromJson({ id: 2 }).$relatedQuery('liked', trx),
        (row) => likerOf(row.id) === 2,
      ],
      'relatedQuery(liked)': [
        (trx) => Owner.relatedQuery('liked', trx).for([1, 2]),
        (row) => likerOf(row.id) !== 3,
      ],
    };

    // The rows of the `with()`, by their `id`.
    const sources = {
      'its own table': [
        () => Item.query().select('id').where('price', '<', 3),
        (it) => it.price < 3,
      ],
      'another table': [
        () => knex('ww_likes').select('itemId as id').where('stars', '>', 1),
        ({ id }) => id % 4 > 1,
      ],
    };

    const uses = {
      whereIn: [
        (query) => query.whereIn('ww_items.id', (sub) => sub.select('found.id').from('found')),
        (isFound) => isFound,
      ],
      whereNotIn: [
        (query) => query.whereNotIn('ww_items.id', knex('found').select('found.id')),
        (isFound) => !isFound,
      ],
      whereExists: [
        (query) =>
          query.whereExists(
            knex('found').whereColumn('found.id', 'ww_items.id').select('found.id'),
          ),
        (isFound) => isFound,
      ],
      join: [(query) => query.join('found', 'found.id', 'ww_items.id'), (isFound) => isFound],
    };

    const verbs = {
      patch: [(query) => query.patch({ name: 'new' }), (row) => ({ ...row, name: 'new' })],
      // The `with()` must not see the new prices.
      increment: [
        (query) => query.increment('price', 1),
        (row) => ({ ...row, price: row.price + 1 }),
      ],
      delete: [(query) => query.delete(), () => null],
    };

    const ends = {
      none: [(query) => query, (rows) => rows],
      limit: [(query) => query.orderBy('ww_items.id', 'desc').limit(2), (rows) => rows.slice(-2)],
    };

    // Older versions of MariaDB have no `with` before an update or a delete.
    async function allowsWith() {
      const nothing = () => knex.select('id').from('ww_owners').where('id', -1);

      try {
        await Item.query(knex)
          .with('found', nothing())
          .whereIn('ww_items.id', knex('found').select('id'))
          .delete();
        return true;
      } catch (err) {
        expect(err.nativeError.errno).to.equal(1064);
        expect(knex.client.config.client === 'mariadb' || /mariadb/i.test(err.message)).to.be(true);
        return false;
      }
    }

    it('should write the rows that the with() finds', async function () {
      if (!(await allowsWith())) {
        this.skip();
      }

      const errors = new Map();
      const rollback = new Error('rollback');
      const names = (object) => fc.constantFrom(...Object.keys(object));

      await fc.assert(
        fc.asyncProperty(
          names(roots),
          names(sources),
          names(uses),
          names(verbs),
          names(ends),
          fc.boolean(),
          async (root, source, use, verb, end, verbFirst) => {
            const [start, isOwn] = roots[root];
            const [rowsOfWith, isInWith] = sources[source];
            const [filter, isWanted] = uses[use];
            const [write, change] = verbs[verb];
            const [finish, take] = ends[end];

            const changed = take(items.filter((row) => isOwn(row) && isWanted(isInWith(row))));
            const wanted = items
              .map((row) => (changed.includes(row) ? change(row) : row))
              .filter(Boolean);

            let result;

            await knex
              .transaction(async (trx) => {
                const query = start(trx);

                if (verbFirst) {
                  write(query);
                }

                filter(query.with('found', rowsOfWith()));

                if (!verbFirst) {
                  write(query);
                }

                try {
                  const count = await finish(query);
                  result = { count, rows: await trx('ww_items').orderBy('id') };
                } catch (err) {
                  const text =
                    err.nativeError?.sqlMessage ?? err.nativeError?.message ?? err.message;
                  errors.set(`${text.slice(-160)}`, [root, source, use, verb, end].join(', '));
                }

                throw rollback;
              })
              .catch((err) => {
                if (err !== rollback) {
                  throw err;
                }
              });

            if (result) {
              expect(result.rows.map((row) => ({ ...row }))).to.eql(wanted);
              expect(result.count).to.equal(changed.length);
            }
          },
        ),
        { numRuns: RUNS, seed: SEED },
      );

      expect([...errors]).to.eql([]);
    });
  });
};
