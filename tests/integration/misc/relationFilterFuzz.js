const fc = require('fast-check');
const expect = require('expect.js');
const { Model } = require('../../../');

// A query can filter its rows by their relations with `joinRelated()`, `withGraphJoined()`
// and `whereExists(relatedQuery())`. For random paths of up to three relations, with
// modifiers, aliases and a condition on the last one, all of them must find the rows that
// JavaScript finds in the same data.
//
// RELATION_FILTER_RUNS sets the number of random filters (150 by default), and
// RELATION_FILTER_SEED the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.RELATION_FILTER_SEED || 4141);
const RUNS = Number(process.env.RELATION_FILTER_RUNS || 150);

module.exports = (session) => {
  describe('random filters by relations', function () {
    const { knex } = session;
    this.timeout(120000);

    class Base extends Model {
      static modifiers = {
        cheap: (query) => query.where('price', '<', 3),
        either: (query) => query.where('price', 1).orWhere('name', 'n1'),
      };
    }

    class Person extends Base {
      static tableName = 'rf_people';
      static relationMappings = () => ({
        boss: {
          relation: Model.BelongsToOneRelation,
          modelClass: Person,
          join: { from: 'rf_people.bossId', to: 'rf_people.id' },
        },
        team: {
          relation: Model.HasManyRelation,
          modelClass: Person,
          join: { from: 'rf_people.id', to: 'rf_people.bossId' },
        },
        friends: {
          relation: Model.ManyToManyRelation,
          modelClass: Person,
          join: {
            from: 'rf_people.id',
            through: { from: 'rf_friends.personId', to: 'rf_friends.friendId' },
            to: 'rf_people.id',
          },
        },
        toys: {
          relation: Model.HasManyRelation,
          modelClass: Toy,
          join: { from: 'rf_people.id', to: 'rf_toys.ownerId' },
        },
        cheapToys: {
          relation: Model.HasManyRelation,
          modelClass: Toy,
          modify: 'cheap',
          join: { from: 'rf_people.id', to: 'rf_toys.ownerId' },
        },
      });
    }

    class Toy extends Base {
      static tableName = 'rf_toys';
      static relationMappings = () => ({
        owner: {
          relation: Model.BelongsToOneRelation,
          modelClass: Person,
          join: { from: 'rf_toys.ownerId', to: 'rf_people.id' },
        },
        fans: {
          relation: Model.ManyToManyRelation,
          modelClass: Person,
          join: {
            from: 'rf_toys.id',
            through: { from: 'rf_fans.toyId', to: 'rf_fans.personId' },
            to: 'rf_people.id',
          },
        },
      });
    }

    const ids = (count) => Array.from({ length: count }, (_, i) => i + 1);
    const data = {
      rf_people: ids(7).map((id) => ({
        id,
        bossId: id < 3 ? null : id % 3 === 0 ? 1 : id - 1,
        name: `n${id % 3}`,
        price: id % 5 === 0 ? null : id % 5,
      })),
      rf_toys: ids(8).map((id) => ({
        id,
        ownerId: id % 4 === 0 ? null : (id % 4) + 1,
        name: `n${id % 4}`,
        price: id % 3 === 0 ? null : id % 5,
      })),
      rf_friends: ids(9).map((id) => ({ personId: (id % 5) + 1, friendId: (id % 7) + 1 })),
      rf_fans: ids(8).map((id) => ({ toyId: (id % 6) + 1, personId: (id % 4) + 2 })),
    };

    const dropTables = async () => {
      for (const table of Object.keys(data)) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async () => {
      await dropTables();

      for (const [name, key] of [
        ['rf_people', 'bossId'],
        ['rf_toys', 'ownerId'],
      ]) {
        await knex.schema.createTable(name, (table) => {
          table.integer('id').primary();
          table.integer(key);
          table.string('name', 10);
          table.integer('price');
        });
      }

      for (const [name, from, to] of [
        ['rf_friends', 'personId', 'friendId'],
        ['rf_fans', 'toyId', 'personId'],
      ]) {
        await knex.schema.createTable(name, (table) => {
          table.integer(from);
          table.integer(to);
        });
      }

      for (const [name, rows] of Object.entries(data)) {
        await knex(name).insert(rows);
      }
    });

    after(dropTables);

    const { rf_people: people, rf_toys: toys, rf_friends: friends, rf_fans: fans } = data;
    const isCheap = (row) => row.price !== null && row.price < 3;
    const through = (rows, from, to, target) => (row) =>
      rows.filter((it) => it[from] === row.id).map((it) => target.find(({ id }) => id === it[to]));

    // The related rows of a row.
    const related = {
      boss: (row) => people.filter(({ id }) => id === row.bossId),
      team: (row) => people.filter(({ bossId }) => bossId === row.id),
      friends: through(friends, 'personId', 'friendId', people),
      toys: (row) => toys.filter(({ ownerId }) => ownerId === row.id),
      cheapToys: (row) => toys.filter((it) => it.ownerId === row.id && isCheap(it)),
      owner: (row) => people.filter(({ id }) => id === row.ownerId),
      fans: through(fans, 'toyId', 'personId', people),
    };

    const modifiers = {
      none: () => true,
      cheap: isCheap,
      either: (row) => row.price === 1 || row.name === 'n1',
    };

    // The condition on the last relation of the path: `t` is its name.
    const conditions = {
      none: [(query) => query, () => true],
      name: [(query, t) => query.where(`${t}.name`, 'n2'), (row) => row.name === 'n2'],
      noPrice: [(query, t) => query.whereNull(`${t}.price`), (row) => row.price === null],
      either: [
        (query, t) =>
          query.where((group) => group.where(`${t}.price`, 2).orWhere(`${t}.name`, 'n0')),
        (row) => row.price === 2 || row.name === 'n0',
      ],
    };

    const step = fc.record({
      pick: fc.nat(100),
      modifier: fc.constantFrom(...Object.keys(modifiers)),
      alias: fc.boolean(),
    });

    // Without it, `withGraphJoined()` also finds the rows without related ones.
    const innerJoin = { joinOperation: 'innerJoin' };

    // The names of random relations, each of the model of the one before.
    function pathOf(rootClass, steps) {
      let modelClass = rootClass;

      return steps.map(({ pick, modifier, alias }, i) => {
        const names = modelClass.getRelationNames();
        const name = names[pick % names.length];
        const owner = modelClass;
        modelClass = owner.getRelation(name).relatedModelClass;
        return { owner, name, modifier, alias: alias ? `a${i}` : null };
      });
    }

    const expressionOf = (path) =>
      path
        .map(
          ({ name, modifier, alias }) =>
            name + (modifier === 'none' ? '' : `(${modifier})`) + (alias ? ` as ${alias}` : ''),
        )
        .join('.');

    const wanted = (rows, path) =>
      path.reduce(
        (found, { name, modifier }) => found.flatMap(related[name]).filter(modifiers[modifier]),
        rows,
      );

    // The related rows of the first relation that have a match at the end of the path.
    function subqueryOf(path, steps, alias, filter) {
      const names = path.map(({ name }) => name);
      return path.reduceRight((inner, { owner, name: relation, modifier }, i) => {
        const related = owner.relatedQuery(relation);

        if (modifier !== 'none') {
          // `modify()` adds the conditions without parentheses.
          related.where((group) => group.modify(modifier));
        }

        // The subquery has the name of the relation without an alias, which can't be the
        // name of the query around it.
        const named = alias !== null || steps[i].alias || names[i] === names[i - 1];
        const name = named ? `s${i}` : relation;

        if (named) {
          related.alias(name);
        }

        if (i === path.length - 1) {
          filter(related, name);
        }

        return inner ? related.whereExists(inner) : related;
      }, null);
    }

    it('should find the rows that JavaScript finds', () =>
      fc.assert(
        fc.asyncProperty(
          fc.constantFrom('Person', 'Toy'),
          fc.array(step, { minLength: 1, maxLength: 3 }),
          fc.constantFrom(...Object.keys(conditions)),
          fc.constantFrom(null, 'root', 'boss'),
          async (root, steps, condition, alias) => {
            const rootClass = { Person, Toy }[root];
            const path = pathOf(rootClass, steps);
            const [filter, matches] = conditions[condition];
            const last = path.map((it) => it.alias ?? it.name).join(':');
            const expression = expressionOf(path);
            const t = alias ?? rootClass.tableName;
            // A joined table can't have the name of the root.
            fc.pre(alias !== 'boss' || (path[0].alias ?? path[0].name) !== 'boss');

            const query = () => {
              const query = rootClass.query(knex).orderBy(`${t}.id`);
              return alias ? query.alias(alias) : query;
            };

            const matchesOf = (row) => wanted([row], path).filter(matches).length;
            const rows = data[rootClass.tableName];
            const found = rows.filter(matchesOf).map(({ id }) => id);
            const idsOf = async (query) => (await query).map(({ id }) => id);

            const joined = await idsOf(filter(query().joinRelated(expression), last));
            // A row for each match.
            expect(joined).to.eql(rows.flatMap((row) => Array(matchesOf(row)).fill(row.id)));

            const graph = await idsOf(filter(query().withGraphJoined(expression, innerJoin), last));
            expect(graph).to.eql(found);

            const exists = subqueryOf(path, steps, alias, filter);

            expect(await idsOf(query().whereExists(exists.clone()))).to.eql(found);
            expect(await idsOf(query().whereNotExists(exists))).to.eql(
              rows.map(({ id }) => id).filter((id) => !found.includes(id)),
            );
          },
        ),
        { numRuns: RUNS, seed: SEED },
      ));

    it('should count the rows that JavaScript counts', () =>
      fc.assert(
        fc.asyncProperty(
          fc.constantFrom('Person', 'Toy'),
          fc.array(step, { minLength: 1, maxLength: 2 }),
          fc.constantFrom(...Object.keys(conditions)),
          fc.constantFrom(null, 'root'),
          async (root, steps, condition, alias) => {
            const rootClass = { Person, Toy }[root];
            const path = pathOf(rootClass, steps);
            const [filter, matches] = conditions[condition];
            const [first, ...rest] = path;
            const rows = data[rootClass.tableName];
            const t = alias ?? rootClass.tableName;

            const countOf = (row) =>
              wanted([row], [first]).filter((it) => wanted([it], rest).some(matches)).length;
            const count = () => subqueryOf(path, steps, alias, filter).count();
            const query = (trx = knex) => {
              const query = rootClass.query(trx);
              return alias ? query.alias(alias) : query;
            };
            const counts = rows.map((row) => ({ id: row.id, count: countOf(row) }));
            const plain = (found) => found.map(({ id, count }) => ({ id, count: Number(count) }));

            const selected = await query()
              .select(`${t}.id`, count().as('count'))
              .orderBy(`${t}.id`);
            expect(plain(selected)).to.eql(counts);

            const ordered = await query().orderBy(count(), 'desc').orderBy(`${t}.id`);
            expect(ordered.map(({ id }) => id)).to.eql(
              counts.toSorted((a, b) => b.count - a.count || a.id - b.id).map(({ id }) => id),
            );

            const compared = await query().where(count(), '>=', 2).orderBy(`${t}.id`);
            expect(compared.map(({ id }) => id)).to.eql(
              counts.filter((it) => it.count >= 2).map(({ id }) => id),
            );

            const rollback = new Error('rollback');

            await knex
              .transaction(async (trx) => {
                await query(trx).patch({ price: count() });
                const written = await trx(rootClass.tableName).select('id', 'price').orderBy('id');
                expect(written.map(({ id, price }) => ({ id, count: price }))).to.eql(counts);
                throw rollback;
              })
              .catch((err) => {
                if (err !== rollback) {
                  throw err;
                }
              });
          },
        ),
        { numRuns: RUNS, seed: SEED },
      ));

    describe('a relation in itself', () => {
      // The people whose boss has a boss named `name`.
      const byBossOfBoss = (nest, inner) =>
        nest(Person.query(knex), Person.relatedQuery('boss').whereExists(inner)).orderBy('id');
      const nests = {
        whereExists: (query, subquery) => query.whereExists(subquery),
        'whereExists in a callback': (query, subquery) =>
          query.where((group) => group.whereExists(subquery)),
        whereNotExists: (query, subquery) => query.whereNot((not) => not.whereNotExists(subquery)),
      };
      const message =
        "relatedQuery('boss') and the query that it's used in are both named 'boss', so it can't read the columns of that query. " +
        "Give it another name with alias(), like relatedQuery('boss').alias('boss2').";

      for (const [name, nest] of Object.entries(nests)) {
        it(`should throw without an alias: ${name}`, async () => {
          const query = byBossOfBoss(nest, Person.relatedQuery('boss').where('name', 'n1'));

          try {
            await query;
          } catch (err) {
            expect(err.message).to.equal(message);
            return;
          }

          throw new Error('should have thrown');
        });

        it(`should find the rows with an alias: ${name}`, async () => {
          const found = await byBossOfBoss(
            nest,
            Person.relatedQuery('boss').alias('boss2').where('boss2.name', 'n1'),
          );
          const bosses = (row) => related.boss(row).flatMap(related.boss);

          expect(found.map(({ id }) => id)).to.eql(
            people.filter((row) => bosses(row).some((it) => it.name === 'n1')).map(({ id }) => id),
          );
          expect(found).to.not.be.empty();
        });
      }

      it('should throw when the query has the name of the relation', async () => {
        try {
          await Person.query(knex).alias('boss').whereExists(Person.relatedQuery('boss'));
        } catch (err) {
          expect(err.message).to.equal(message);
          return;
        }

        throw new Error('should have thrown');
      });
    });
  });
};
