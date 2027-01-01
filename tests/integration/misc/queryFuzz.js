const fc = require('fast-check');
const expect = require('expect.js');
const { Model } = require('../../../');
const { randomFilter, applyFilter, keepsRow } = require('../../../testUtils/randomFilters');

// Random queries checked against what the data says, computed here and not by
// objection:
//
// - Walking every page of cursorPage() with random sort columns, directions
//   and page sizes gives every row once, in the order of the full query.
// - The where clauses a user adds to a relation query, with any mix of where,
//   orWhere and whereNot, only filter the rows of that relation: an orWhere
//   never returns the rows of another owner.
//
// QUERY_FUZZ_RUNS sets the number of runs per property (30 by default), and
// QUERY_FUZZ_SEED the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.QUERY_FUZZ_SEED || 4242);
const RUNS = Number(process.env.QUERY_FUZZ_RUNS || 30);

module.exports = (session) => {
  describe('random queries', function () {
    const knex = session.knex;
    this.timeout(120000);

    describe('cursorPage()', () => {
      class Row extends Model {
        static get tableName() {
          return 'fzRows';
        }
      }

      const BoundRow = Row.bindKnex(knex);
      const hasMicroseconds = session.isPostgres() || session.isMySql();

      before(async () => {
        await knex.schema.dropTableIfExists('fzRows');
        await knex.schema.createTable('fzRows', (table) => {
          table.increments('id').primary();
          table.integer('a');
          table.string('b', 8);
          table.datetime('c', { precision: 6 });
        });
      });

      after(() => knex.schema.dropTableIfExists('fzRows'));

      const rowArb = fc.record({
        a: fc.option(fc.integer({ min: 0, max: 3 }), { freq: 2 }),
        b: fc.option(fc.constantFrom('x', 'y', 'z'), { freq: 2 }),
        // Microseconds within two milliseconds, so that many rows tie at the
        // millisecond.
        c: fc.option(fc.integer({ min: 0, max: 1999 }), { freq: 4 }),
      });

      const orderArb = fc.uniqueArray(
        fc.record({
          column: fc.constantFrom('a', 'b', 'c'),
          desc: fc.boolean(),
          nulls: fc.constantFrom(undefined, undefined, 'first', 'last'),
        }),
        { minLength: 0, maxLength: 3, selector: (it) => it.column },
      );

      const timestamp = (micros) => {
        if (micros === null) {
          return null;
        }

        const ms = String(Math.floor(micros / 1000)).padStart(3, '0');
        const rest = String(micros % 1000).padStart(3, '0');
        return hasMicroseconds ? `2026-01-01 00:00:00.${ms}${rest}` : `2026-01-01 00:00:00.${ms}`;
      };

      it('should page through every row once, in order', async () => {
        await fc.assert(
          fc.asyncProperty(
            fc.array(rowArb, { maxLength: 25 }),
            orderArb,
            fc.integer({ min: 1, max: 7 }),
            async (rows, order, limit) => {
              await knex('fzRows').delete();

              if (rows.length > 0) {
                await knex('fzRows').insert(rows.map((it) => ({ ...it, c: timestamp(it.c) })));
              }

              const build = () => {
                let qb = BoundRow.query();

                for (const { column, desc, nulls } of order) {
                  qb = nulls
                    ? qb.orderBy(column, desc ? 'desc' : 'asc', nulls)
                    : qb.orderBy(column, desc ? 'desc' : 'asc');
                }

                return qb;
              };

              // The ids go in the direction of the last column.
              const idOrder = order.at(-1)?.desc ? 'desc' : 'asc';
              const full = (await build().orderBy('id', idOrder)).map((it) => it.id);
              const seen = [];
              let after = null;
              let pages = 0;

              do {
                const page = await build().cursorPage(limit, after);
                seen.push(...page.results.map((it) => it.id));
                after = page.next;
                pages++;

                if (pages > rows.length + 2) {
                  throw new Error('cursorPage() did not end');
                }
              } while (after !== null);

              expect(seen).to.eql(full);
            },
          ),
          { numRuns: RUNS, seed: SEED },
        );
      });
    });

    describe('where clauses of relation queries', () => {
      class Owner extends Model {
        static get tableName() {
          return 'fzOwners';
        }

        static get relationMappings() {
          return {
            pets: {
              relation: Model.HasManyRelation,
              modelClass: Pet,
              join: { from: 'fzOwners.id', to: 'fzPets.ownerId' },
            },
            friends: {
              relation: Model.ManyToManyRelation,
              modelClass: Pet,
              join: {
                from: 'fzOwners.id',
                through: { from: 'fzFriends.ownerId', to: 'fzFriends.petId' },
                to: 'fzPets.id',
              },
            },
          };
        }
      }

      class Pet extends Model {
        static get tableName() {
          return 'fzPets';
        }
      }

      const BoundOwner = Owner.bindKnex(knex);

      before(async () => {
        for (const table of ['fzFriends', 'fzPets', 'fzOwners']) {
          await knex.schema.dropTableIfExists(table);
        }

        await knex.schema.createTable('fzOwners', (table) => {
          table.integer('id').primary();
        });
        await knex.schema.createTable('fzPets', (table) => {
          table.integer('id').primary();
          table.integer('ownerId').notNullable();
          table.string('name', 4).notNullable();
          table.integer('n').notNullable();
        });
        await knex.schema.createTable('fzFriends', (table) => {
          table.integer('ownerId').notNullable();
          table.integer('petId').notNullable();
        });

        // Three owners with 12 pets between them, every pet a friend of the
        // owners whose id differs from its owner's.
        const pets = [];

        for (let id = 1; id <= 12; ++id) {
          pets.push({ id, ownerId: (id % 3) + 1, name: 'abc'[id % 3], n: id % 5 });
        }

        await knex('fzOwners').insert([{ id: 1 }, { id: 2 }, { id: 3 }]);
        await knex('fzPets').insert(pets);
        await knex('fzFriends').insert(
          pets.flatMap((pet) =>
            [1, 2, 3]
              .filter((it) => it !== pet.ownerId)
              .map((ownerId) => ({ ownerId, petId: pet.id })),
          ),
        );

        PETS.push(...pets);
      });

      after(async () => {
        for (const table of ['fzFriends', 'fzPets', 'fzOwners']) {
          await knex.schema.dropTableIfExists(table);
        }
      });

      const PETS = [];

      const userFilterArb = randomFilter(
        { n: fc.integer({ min: 0, max: 4 }), name: fc.constantFrom('a', 'b', 'c') },
        { minLength: 1 },
      );

      const sortedIds = (models) => models.map((it) => it.id).sort((a, b) => a - b);

      const expectedPets = (ownerId, relation, filter) =>
        PETS.filter((pet) =>
          relation === 'pets' ? pet.ownerId === ownerId : pet.ownerId !== ownerId,
        )
          .filter((pet) => keepsRow(filter, pet))
          .map((it) => it.id)
          .sort((a, b) => a - b);

      for (const relation of ['pets', 'friends']) {
        it(`should only filter the rows of the relation ${relation}`, async () => {
          const owners = await BoundOwner.query().orderBy('id');

          await fc.assert(
            fc.asyncProperty(
              fc.integer({ min: 0, max: 2 }),
              userFilterArb,
              async (ownerIndex, filter) => {
                const owner = owners[ownerIndex];
                const want = expectedPets(owner.id, relation, filter);
                const qualified = (column) => `fzPets.${column}`;

                const related = await applyFilter(owner.$relatedQuery(relation), filter, qualified);
                const forQuery = await applyFilter(
                  BoundOwner.relatedQuery(relation).for(owner.id),
                  filter,
                  qualified,
                );
                const [fetched] = await BoundOwner.query()
                  .findByIds([owner.id])
                  .withGraphFetched(`${relation}(filter)`)
                  .modifiers({ filter: (qb) => applyFilter(qb, filter, qualified) });

                expect(sortedIds(related)).to.eql(want);
                expect(sortedIds(forQuery)).to.eql(want);
                expect(sortedIds(fetched[relation])).to.eql(want);
              },
            ),
            { numRuns: RUNS, seed: SEED },
          );
        });
      }
    });
  });
};
