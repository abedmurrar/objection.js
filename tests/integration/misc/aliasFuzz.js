const fc = require('fast-check');
const expect = require('expect.js');
const { Model, raw, ref } = require('../../../');

// `alias()` only gives the table of a query another name. Each run makes a random find or
// write with and without it, and both must give the same result and leave the same rows.
// So must a find that reads the same rows from a subquery in `from()` or a `with()`.
//
// ALIAS_FUZZ_RUNS sets the number of runs per property (100 by default), and
// ALIAS_FUZZ_SEED the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.ALIAS_FUZZ_SEED || 1717);
const RUNS = Number(process.env.ALIAS_FUZZ_RUNS || 100);

module.exports = (session) => {
  describe('random queries with an alias', function () {
    const knex = session.knex;
    this.timeout(120000);

    class Owner extends Model {
      static tableName = 'al_owners';
      static relationMappings = () => ({
        items: {
          relation: Model.HasManyRelation,
          modelClass: Item,
          join: { from: 'al_owners.id', to: 'al_items.ownerId' },
        },
        liked: {
          relation: Model.ManyToManyRelation,
          modelClass: Item,
          join: {
            from: 'al_owners.id',
            through: { from: 'al_likes.ownerId', to: 'al_likes.itemId', extra: ['stars'] },
            to: 'al_items.id',
          },
        },
      });
    }

    class Item extends Model {
      static tableName = 'al_items';
      static modifiers = {
        fewStock: (query) =>
          query.where((group) =>
            group
              .where(`${query.tableRef()}.stock`, '<', 4)
              .orWhereNull(`${query.tableRef()}.stock`),
          ),
      };
      static relationMappings = () => ({
        owner: {
          relation: Model.BelongsToOneRelation,
          modelClass: Owner,
          join: { from: 'al_items.ownerId', to: 'al_owners.id' },
        },
      });
    }

    class SortedItem extends Item {
      static orderPagesById = true;
    }

    const TABLES = ['al_likes', 'al_items', 'al_owners'];

    before(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('al_owners', (table) => {
        table.integer('id').primary();
        table.string('name', 10);
        table.integer('price');
      });
      await knex.schema.createTable('al_items', (table) => {
        table.integer('id').primary();
        table.integer('ownerId');
        table.string('name', 10);
        table.integer('price');
        table.integer('stock');
      });
      await knex.schema.createTable('al_likes', (table) => {
        table.integer('ownerId');
        table.integer('itemId');
        table.integer('stars');
      });

      const ids = Array.from({ length: 24 }, (_, i) => i + 1);
      await knex('al_owners').insert([1, 2, 3].map((id) => ({ id, name: `o${id}`, price: id })));
      await knex('al_items').insert(
        ids.map((id) => ({
          id,
          ownerId: (id % 3) + 1,
          name: `n${id % 4}`,
          price: id % 5,
          stock: id % 6 === 0 ? null : id % 6,
        })),
      );
      await knex('al_likes').insert(
        ids.map((id) => ({ ownerId: ((id + 1) % 3) + 1, itemId: id, stars: id % 4 })),
      );
    });

    after(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    const roots = {
      query: (trx) => Item.query(trx),
      'query, pages sorted by id': (trx) => SortedItem.query(trx),
      '$relatedQuery(items)': (trx) => Owner.fromJson({ id: 2 }).$relatedQuery('items', trx),
      '$relatedQuery(liked)': (trx) => Owner.fromJson({ id: 2 }).$relatedQuery('liked', trx),
      'relatedQuery(items)': (trx) => Owner.relatedQuery('items', trx).for([1, 2]),
      'relatedQuery(liked)': (trx) => Owner.relatedQuery('liked', trx).for([1, 2]),
      'relatedQuery(items).for(query)': (trx) =>
        Owner.relatedQuery('items', trx).for(Owner.query(trx).where('price', '>', 1)),
    };

    // `t` is the name of the table in the query.
    const conditions = {
      where: (query, t) => query.where(`${t}.price`, '>', 0),
      whereNot: (query, t) => query.whereNot(`${t}.name`, 'n3'),
      whereIn: (query, t) => query.whereIn(`${t}.ownerId`, [2, 3]),
      whereGroup: (query, t) =>
        query.where((group) => group.where(`${t}.price`, 1).orWhere(`${t}.stock`, '>', 1)),
      whereRef: (query, t) => query.where(`${t}.id`, '>', ref(`${t}.price`)),
      modify: (query) => query.modify('fewStock'),
      joinRelated: (query) => query.joinRelated('owner as holder'),
      whereJoined: (query) => query.joinRelated('owner as boss').where('boss.name', '!=', 'o3'),
      whereExists: (query) => query.whereExists(Item.relatedQuery('owner').where('price', '<', 3)),
      whereOwn: (query, t) =>
        query.whereIn(
          `${t}.id`,
          Item.query().select('al_items.id').where('al_items.price', '<', 4),
        ),
    };

    const reads = {
      select: (query, t) => query.select(`${t}.id`, `${t}.price`),
      selectTable: (query, t) => query.select(`${t}.*`),
      selectCount: (query, t) =>
        query.select(`${t}.id`, Item.relatedQuery('owner').select('owner.price').as('ownerPrice')),
      withGraphFetched: (query) => query.withGraphFetched('owner.liked'),
      modifyGraph: (query) => query.modifyGraph('owner', (owner) => owner.select('name')),
      orderByPrice: (query, t) => query.orderBy(`${t}.price`, 'desc'),
      orderByStock: (query, t) => query.orderBy(`${t}.stock`, 'asc', 'last'),
    };

    // At most one of these.
    const ends = {
      none: (query) => query,
      limit: (query) => query.limit(5).offset(2),
      page: (query) => query.page(1, 4),
      cursorPage: (query, after) => query.cursorPage(4, after),
      first: (query) => query.first(),
      findById: (query) => query.findById(7),
      findByIds: (query) => query.findByIds([2, 7, 8, 9]),
      limitPerParent: (query) => query.limitPerParent(2),
      resultSize: (query) => query.resultSize(),
      withGraphJoined: (query) => query.withGraphJoined('owner'),
    };

    const verbs = {
      patch: (query) => query.patch({ name: 'new' }),
      'patch with a column': (query, t) => query.patch({ stock: ref(`${t}.price`) }),
      increment: (query) => query.increment({ price: 3, ownerId: 1 }),
      delete: (query) => query.delete(),
    };

    const writeEnds = {
      none: (query) => query,
      findById: (query) => query.findById(7),
      'orderBy and limit': (query, t) => query.orderBy(`${t}.id`, 'desc').limit(3),
    };

    // The related rows have no order of their own.
    const sortRelated = (key, value) =>
      key === 'liked' ? value.toSorted((a, b) => a.id - b.id) : value;
    const plain = (value) => JSON.parse(JSON.stringify(value ?? null), sortRelated);

    async function outcomeOf(run) {
      try {
        return plain(await run());
      } catch (err) {
        return `error: ${err.constructor.name} ${err.nativeError?.message ?? err.message}`;
      }
    }

    const failed = (outcome) => typeof outcome === 'string' && outcome.startsWith('error: ');
    const aliases = fc.constantFrom('a', 'al_owners', 'select');

    // The table of the items in other words, with the same rows and name.
    const sources = {
      subquery: (query) => query.from(Item.query().as('al_items')),
      'subquery with a where': (query) =>
        query.from(Item.query().where('id', '>', 0).as('al_items')),
      union: (query) =>
        query.from(
          Item.query()
            .where('id', '<', 9)
            .unionAll(Item.query().where('id', '>=', 9))
            .as('al_items'),
        ),
      'knex query': (query) => query.from(knex('al_items').as('al_items')),
      'raw SQL': (query) => query.from(raw('(select * from ??)', 'al_items').as('al_items')),
      'with()': (query) => query.with('al_all', Item.query()).from('al_all as al_items'),
    };

    // `change(query, variant)` makes the query that has to find the same.
    async function findTheSame(variants, change, nameOf) {
      const errors = new Map();
      const all = { ...conditions, ...reads };

      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(...Object.keys(roots)),
          fc.subarray(Object.keys(all), { maxLength: 6 }),
          fc.constantFrom(...Object.keys(ends)),
          variants,
          async (root, picked, end, variant) => {
            const isCursor = end === 'cursorPage';
            const ofMany = root.startsWith('relatedQuery');
            fc.pre(end !== 'limitPerParent' || ofMany);
            // `cursorPage()` needs the sort columns in the rows, and the count of a page
            // can't have a column twice.
            const [select] = picked.filter((name) => /^select/.test(name));
            const names = picked.filter(
              (name) => !/^select/.test(name) || (name === select && !isCursor),
            );

            const joins = names.some((name) => name.includes('Joined') || name === 'joinRelated');

            const build = (variant, after) => {
              const query = roots[root](knex);
              const t = nameOf(variant);

              if (variant) {
                change(query, variant);
              }

              for (const name of names) {
                all[name](query, t);
              }

              // Without a select, a subquery with a join has the joined columns too.
              if (joins && select === undefined) {
                query.select(`${t}.*`);
              }

              if (!isCursor && end !== 'resultSize') {
                query.orderBy(`${t}.id`);
              }

              return ends[end](query, after);
            };

            let after;

            for (let page = 0; page < (isCursor ? 2 : 1); page++) {
              const wanted = await outcomeOf(() => build(undefined, after));
              const found = await outcomeOf(() => build(variant, after));

              if (failed(wanted)) {
                errors.set(wanted, `${root} ${names} ${end}`);
                return;
              }

              if (isCursor && !failed(found)) {
                expect(found.results).to.eql(wanted.results);
                expect(Boolean(found.next)).to.be(Boolean(wanted.next));
                after = wanted.next ?? undefined;

                if (!after) {
                  return;
                }
              } else {
                expect(found).to.eql(wanted);
              }
            }
          },
        ),
        { numRuns: RUNS, seed: SEED },
      );

      expect([...errors]).to.eql([]);
    }

    it('should find the same rows', () =>
      findTheSame(
        aliases,
        (query, alias) => query.alias(alias),
        (alias) => alias ?? 'al_items',
      ));

    it('should find the same rows in a subquery or a with()', () =>
      findTheSame(
        fc.constantFrom(...Object.keys(sources)),
        (query, source) => sources[source](query),
        () => 'al_items',
      ));

    it('should write the same rows', async () => {
      const errors = new Map();
      const rollback = new Error('rollback');

      async function written(run) {
        let outcome;

        await knex
          .transaction(async (trx) => {
            const count = await outcomeOf(() => run(trx));
            // A failed statement ends the transaction on PostgreSQL.
            outcome = failed(count)
              ? count
              : { count, rows: plain(await trx('al_items').orderBy('id')) };
            throw rollback;
          })
          .catch((err) => {
            if (err !== rollback) {
              throw err;
            }
          });

        return outcome;
      }

      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(...Object.keys(roots)),
          fc.constantFrom(...Object.keys(verbs)),
          fc.subarray(Object.keys(conditions), { maxLength: 4 }),
          fc.constantFrom(...Object.keys(writeEnds)),
          aliases,
          async (root, verb, names, end, alias) => {
            const run = (alias) => (trx) => {
              const query = roots[root](trx);
              const t = alias ?? 'al_items';

              if (alias) {
                query.alias(alias);
              }

              verbs[verb](query, t);

              for (const name of names) {
                conditions[name](query, t);
              }

              return writeEnds[end](query, t);
            };

            const wanted = await written(run());
            const found = await written(run(alias));

            if (failed(wanted)) {
              errors.set(wanted, `${root} ${verb} ${names} ${end}`);
              return;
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
