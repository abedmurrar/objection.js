const expect = require('expect.js');
const { Model, fn, raw, ref } = require('../../../');

// MySQL ran a subquery of the table that a write changes again for each row,
// after it had changed the rows before it. `delete()` with
// `whereNotExists(Person.relatedQuery('children'))` deleted a person without
// children, then the parent whose only child that was, and so on.
module.exports = (session) => {
  describe('writes that read their own table', () => {
    const { knex } = session;

    // Two chains, 1 -> 2 -> 3 and 13 -> 12 -> 11, so that a database that reads
    // the rows in either order changes a row before one that depends on it.
    const ROWS = [
      { id: 1, parentId: 2, n: 1 },
      { id: 2, parentId: 3, n: 2 },
      { id: 3, parentId: null, n: 3 },
      { id: 11, parentId: null, n: 1 },
      { id: 12, parentId: 11, n: 2 },
      { id: 13, parentId: 12, n: 3 },
    ];

    class BasePerson extends Model {
      static tableName = 'owPeople';
      static jsonAttributes = ['data'];
      static relationMappings = () => ({
        parent: {
          relation: Model.BelongsToOneRelation,
          modelClass: BasePerson,
          join: { from: 'owPeople.parentId', to: 'owPeople.id' },
        },
        children: {
          relation: Model.HasManyRelation,
          modelClass: BasePerson,
          join: { from: 'owPeople.id', to: 'owPeople.parentId' },
        },
        friends: {
          relation: Model.ManyToManyRelation,
          modelClass: BasePerson,
          join: {
            from: 'owPeople.id',
            through: { from: 'owFriends.personId', to: 'owFriends.friendId' },
            to: 'owPeople.id',
          },
        },
        tags: {
          relation: Model.HasManyRelation,
          modelClass: BaseTag,
          join: { from: 'owPeople.id', to: 'owTags.personId' },
        },
      });
    }

    class BaseTag extends Model {
      static tableName = 'owTags';
    }

    class BasePair extends Model {
      static tableName = 'owPairs';
      static idColumn = ['a', 'b'];
      static relationMappings = () => ({
        children: {
          relation: Model.HasManyRelation,
          modelClass: BasePair,
          join: {
            from: ['owPairs.a', 'owPairs.b'],
            to: ['owPairs.parentA', 'owPairs.parentB'],
          },
        },
      });
    }

    const Person = BasePerson.bindKnex(knex);
    const Tag = BaseTag.bindKnex(knex);
    const Pair = BasePair.bindKnex(knex);

    // The conditions, and the ids of the rows that match them.
    const CONDITIONS = {
      'whereNotExists()': [(q) => q.whereNotExists(Person.relatedQuery('children')), [1, 13]],
      'whereExists()': [(q) => q.whereExists(Person.relatedQuery('parent')), [1, 2, 12, 13]],
      'a where group': [
        (q) =>
          q.where((group) =>
            group.where('n', 77).orWhereNotExists(Person.relatedQuery('children')),
          ),
        [1, 13],
      ],
      'orWhereExists()': [
        (q) => q.where('id', 3).orWhereExists(Person.relatedQuery('parent')),
        [1, 2, 3, 12, 13],
      ],
      'a count': [(q) => q.where(Person.relatedQuery('children').count(), 0), [1, 13]],
      'raw()': [(q) => q.where(raw('(?) = 0', Person.relatedQuery('children').count())), [1, 13]],
      'whereNotIn()': [
        (q) => q.whereNotIn('id', Person.query().select('parentId').whereNotNull('parentId')),
        [1, 13],
      ],
      'ref().in()': [
        (q) => q.where(ref('id').in(Person.query().select('parentId').whereNotNull('parentId'))),
        [2, 3, 11, 12],
      ],
      'a list': [
        (q) => q.whereIn('owPeople.id', [Person.relatedQuery('children').max('parentId'), 77]),
        [2, 3, 11, 12],
      ],
      'an object': [
        (q) => q.where({ 'owPeople.id': Person.relatedQuery('children').max('parentId') }),
        [2, 3, 11, 12],
      ],
      'a subquery of another table': [
        (q) =>
          q.whereExists(
            Person.relatedQuery('tags').whereNotIn(
              'tags.personId',
              Person.query().select('parentId').whereNotNull('parentId'),
            ),
          ),
        [1, 13],
      ],
      'a subquery in from()': [
        (q) =>
          q.whereNotExists(
            Model.query()
              .from(Person.query().select('parentId').as('children'))
              .select(1)
              .whereColumn('children.parentId', 'owPeople.id'),
          ),
        [1, 13],
      ],
      'a hook': [
        (q) => q.onBuild((query) => query.whereNotExists(Person.relatedQuery('children'))),
        [1, 13],
      ],
    };

    before(async () => {
      await dropTables();
      await knex.schema.createTable('owPeople', (table) => {
        table.integer('id').primary();
        table.integer('parentId');
        table.integer('n');
        table.jsonb('data');
      });
      await knex.schema.createTable('owTags', (table) => {
        table.integer('id').primary();
        table.integer('personId');
        table.integer('m');
      });
      await knex.schema.createTable('owFriends', (table) => {
        table.integer('personId');
        table.integer('friendId');
      });
      await knex.schema.createTable('owPairs', (table) => {
        table.integer('a').notNullable();
        table.integer('b').notNullable();
        table.integer('parentA');
        table.integer('parentB');
        table.integer('n');
        table.primary(['a', 'b']);
      });
      await knex('owTags').insert(ROWS.map(({ id }) => ({ id, personId: id, m: id * 100 })));
      await knex('owFriends').insert(ROWS.map(({ id }) => ({ personId: 1, friendId: id })));
    });

    beforeEach(resetPeople);

    after(dropTables);

    async function resetPeople() {
      await knex('owPeople').delete();
      await knex('owPeople').insert(ROWS);
    }

    async function dropTables() {
      for (const table of ['owPeople', 'owTags', 'owFriends', 'owPairs']) {
        await knex.schema.dropTableIfExists(table);
      }
    }

    const people = () => knex('owPeople').select('id', 'parentId', 'n').orderBy('id');

    // Checks that the write changed the rows `ids`, and only those.
    const expectDeleted = async (numDeleted, ids) => {
      expect(await people()).to.eql(ROWS.filter(({ id }) => !ids.includes(id)));
      expect(numDeleted).to.equal(ids.length);
    };
    const expectPatched = async (numPatched, ids, patch) => {
      expect(await people()).to.eql(
        ROWS.map((row) => (ids.includes(row.id) ? { ...row, ...patch(row) } : row)),
      );
      expect(numPatched).to.equal(ids.length);
    };

    // MySQL and MariaDB read the changed table first with a `straight_join`.
    const joinTags = (query) =>
      session.isMySql()
        ? query.joinRaw('straight_join owTags on owTags.personId = owPeople.id')
        : query.join('owTags', 'owTags.personId', 'owPeople.id');

    for (const [name, [filter, ids]] of Object.entries(CONDITIONS)) {
      describe(`with ${name}`, () => {
        // The column is ambiguous for some of the conditions with a join.
        const isJoinable = !['orWhereExists()', 'whereNotIn()', 'ref().in()'].includes(name);

        it('should delete the rows that matched before the write', async () => {
          await expectDeleted(await filter(Person.query().delete()), ids);
        });

        it('should patch the rows that matched before the write', async () => {
          const patch = { parentId: null, n: 9 };
          await expectPatched(await filter(Person.query().patch(patch)), ids, () => patch);
        });

        it('should patch them with SQL values', async () => {
          const query = Person.query().patch({ parentId: null, n: raw('?? + 1', 'n') });
          await expectPatched(await filter(query), ids, ({ n }) => ({ parentId: null, n: n + 1 }));
        });

        it('should delete the first rows of a limit', async () => {
          const query = filter(Person.query().delete())
            .orderBy('id')
            .limit(ids.length - 1);
          await expectDeleted(await query, ids.slice(0, -1));
        });

        it('should patch the last rows of a limit', async () => {
          const patch = { parentId: null, n: 9 };
          const query = filter(Person.query().patch(patch)).orderBy('id', 'desc');
          await expectPatched(await query.limit(ids.length - 1), ids.slice(1), () => patch);
        });

        for (const direction of ['asc', 'desc']) {
          it(`should write all of them with a larger limit, ${direction}`, async () => {
            const patch = { parentId: null, n: 9 };
            const patchQuery = filter(Person.query().patch(patch)).orderBy('id', direction);
            await expectPatched(await patchQuery.limit(100), ids, () => patch);

            await resetPeople();
            const deleteQuery = filter(Person.query().delete()).orderBy('id', direction);
            await expectDeleted(await deleteQuery.limit(100), ids);
          });
        }

        if (isJoinable) {
          it('should delete the rows with a join', async () => {
            await expectDeleted(await filter(joinTags(Person.query().delete())), ids);
          });

          it('should patch the rows with a join', async () => {
            const patch = { parentId: null, n: 9 };
            const query = filter(joinTags(Person.query().patch(patch)));
            await expectPatched(await query, ids, () => patch);
          });

          it('should patch the rows with a value of a joined table', async () => {
            const query = joinTags(Person.query().patch({ parentId: null, n: ref('owTags.m') }));
            await expectPatched(await filter(query).where('owTags.m', '>', 0), ids, ({ id }) => ({
              parentId: null,
              n: id * 100,
            }));
          });
        }
      });
    }

    it('should use the alias of the write', async () => {
      const patch = { parentId: null, n: 9 };
      const query = Person.query()
        .alias('p')
        .patch(patch)
        .whereNotExists(Person.query().alias('c').whereColumn('c.parentId', 'p.id'));

      await expectPatched(await query, [1, 13], () => patch);
    });

    it('should use the alias of a delete', async () => {
      const query = Person.query()
        .alias('p')
        .delete()
        .whereNotExists(Person.query().alias('c').whereColumn('c.parentId', 'p.id'));

      await expectDeleted(await query, [1, 13]);
    });

    it('should use the alias of a delete with a limit and without a subquery', async () => {
      const query = Person.query().alias('p').delete().where('p.id', '>', 2);
      await expectDeleted(await query.orderBy('p.id').limit(1), [3]);
    });

    it('should filter the writes of a relation', async () => {
      const query = Person.relatedQuery('children')
        .for([2, 3, 11, 12])
        .delete()
        .whereNotExists(Person.relatedQuery('children'));

      await expectDeleted(await query, [1, 13]);
    });

    it('should filter the writes of a belongs-to-one relation', async () => {
      const patch = { parentId: null, n: 9 };
      const query = Person.relatedQuery('parent')
        .for([1, 2, 12, 13])
        .patch(patch)
        .whereExists(Person.relatedQuery('parent'));

      await expectPatched(await query, [2, 12], () => patch);
    });

    it('should filter the writes of a many-to-many relation', async () => {
      const query = Person.relatedQuery('friends')
        .for(1)
        .delete()
        .whereNotExists(Person.relatedQuery('children'));

      await expectDeleted(await query, [1, 13]);
    });

    it('should filter a patchMany()', async () => {
      const patch = { parentId: null, n: 9 };
      const query = Person.query()
        .patchMany(ROWS.map(({ id }) => ({ id, ...patch })))
        .whereNotExists(Person.relatedQuery('children'));

      await expectPatched(await query, [1, 13], () => patch);
    });

    it('should filter the rows of a two-column id', async () => {
      const rows = [
        { a: 1, b: 1, parentA: 1, parentB: 2, n: 1 },
        { a: 1, b: 2, parentA: 2, parentB: 1, n: 2 },
        { a: 2, b: 1, parentA: null, parentB: null, n: 3 },
      ];
      const reset = async () => {
        await knex('owPairs').delete();
        await knex('owPairs').insert(rows);
      };
      const values = async () => (await knex('owPairs').orderBy(['a', 'b'])).map(({ n }) => n);

      await reset();
      expect(await Pair.query().delete().whereNotExists(Pair.relatedQuery('children'))).to.equal(1);
      expect(await values()).to.eql([2, 3]);

      await reset();
      await Pair.query().patch({ n: Pair.relatedQuery('children').max('n') });
      expect(await values()).to.eql([null, 1, 2]);

      await reset();
      await Pair.query().patchMany(
        rows.map(({ a, b }) => ({ a, b, n: Pair.relatedQuery('children').max('n') })),
      );
      expect(await values()).to.eql([null, 1, 2]);
    });

    describe('inserts', () => {
      const maxN = () => Person.query().max('n');
      const rowOf = (id) => knex('owPeople').select('id', 'parentId', 'n').where({ id }).first();

      it('should insert a value of the table', async () => {
        const inserted = await Person.query().insertAndFetch({ id: 20, n: maxN() });

        expect(inserted.n).to.equal(3);
        expect(await rowOf(20)).to.eql({ id: 20, parentId: null, n: 3 });
      });

      it('should insert a value of a subquery in from()', async () => {
        const n = Model.query().from(Person.query().select('n').as('people')).max('people.n');
        await Person.query().insert({ id: 20, n });
        expect((await rowOf(20)).n).to.equal(3);
      });

      it('should insert a value with the subquery in a raw()', async () => {
        await Person.query().insert({ id: 20, n: raw('? + 1', [maxN()]) });
        expect((await rowOf(20)).n).to.equal(4);
      });

      it('should not insert several rows whose values see each other', async () => {
        const insert = Person.query().insert([
          { id: 20, n: raw('? + 1', [maxN()]) },
          { id: 21, n: raw('? + 2', [maxN()]) },
        ]);

        if (session.isMySql() && !session.isMariaDb()) {
          // In a derived table, the second value would be 6.
          const error = await insert.then(
            () => null,
            (err) => err,
          );

          expect(error.message).to.contain("You can't specify target table");
          expect(await rowOf(20)).to.equal(undefined);
        } else {
          await insert;
          expect((await rowOf(20)).n).to.equal(4);
          expect((await rowOf(21)).n).to.equal(5);
        }
      });

      it('should insert a value of another table, with a condition on the table', async () => {
        const n = Tag.query().max('m').whereIn('personId', Person.query().select('id'));

        await Person.query().insert({ id: 20, n });
        expect((await rowOf(20)).n).to.equal(1300);
      });

      it('should insert through a relation and a graph', async () => {
        await Person.relatedQuery('children').for(3).insert({ id: 20, n: maxN() });
        await Person.query().insertGraph({ id: 21, children: [{ id: 22, n: maxN() }] });

        expect(await rowOf(20)).to.eql({ id: 20, parentId: 3, n: 3 });
        expect(await rowOf(22)).to.eql({ id: 22, parentId: 21, n: 3 });
      });

      it('should merge the inserted value into a row', async () => {
        await Person.query().insert({ id: 2, n: maxN() }).onConflict('id').merge();
        await Person.query()
          .insert({ id: 3, n: maxN() })
          .onConflict('id')
          .merge({ n: ref('owPeople.n').plus(fn.excluded('n')) });

        expect((await rowOf(2)).n).to.equal(3);
        expect((await rowOf(3)).n).to.equal(6);
      });

      it('should merge a value that reads the related rows', async () => {
        await Person.query()
          .insert({ id: 2, n: 0 })
          .onConflict('id')
          .merge({ n: Person.relatedQuery('children').max('children.n') });

        expect((await rowOf(2)).n).to.equal(1);
      });

      it('should ignore a row that is there', async () => {
        for (const id of [2, 20]) {
          await Person.query().insert({ id, n: maxN() }).onConflict('id').ignore();
        }

        expect(await rowOf(2)).to.eql({ id: 2, parentId: 3, n: 2 });
        expect((await rowOf(20)).n).to.equal(3);
      });

      it('should insert the rows of a query of the table', async () => {
        const people = Person.query()
          .select(raw('?? + 20', ['id']), 'n')
          .where('id', '<', 3);

        expect(await Person.query().insertSelect(['id', 'n'], people)).to.equal(2);
        expect((await rowOf(22)).n).to.equal(2);
      });
    });

    it('should tell about an update without values', () => {
      const update = () => Person.query().update();
      expect(update().hasWheres()).to.equal(false);
      expect(update().whereIn('id', Person.query().select('id')).hasWheres()).to.equal(true);
    });

    it('should still write a model without an id', async () => {
      class Row extends Person {
        static idColumn = null;
      }

      const subquery = Row.query().select('parentId').whereNotNull('parentId');
      await expectDeleted(await Row.query().delete().whereIn('id', subquery), [2, 3, 11, 12]);
    });

    describe('values', () => {
      const related = (row, relation) =>
        ROWS.filter((it) =>
          relation === 'children' ? it.parentId === row.id : it.id === row.parentId,
        );
      const max = (row, relation) =>
        related(row, relation).reduce((n, it) => Math.max(n, it.n), 0) || null;
      const allIds = ROWS.map(({ id }) => id);

      // A class without a table, and a model of another one.
      for (const [name, query] of [
        ['Model', () => Model.query()],
        ['another model', () => Tag.query()],
      ]) {
        it(`should set a value of a subquery in the from() of ${name}`, async () => {
          const tags = Tag.query().select('personId', 'm').as('tags');
          const n = query().from(tags).max('tags.m').whereColumn('tags.personId', 'owPeople.id');

          await expectPatched(await Person.query().patch({ n }), allIds, ({ id }) => ({
            n: id * 100,
          }));
        });

        it(`should set a value of the table in the from() of ${name} before the write`, async () => {
          const children = Person.query().select('parentId', 'n').as('children');
          const n = query()
            .from(children)
            .max('children.n')
            .whereColumn('children.parentId', 'owPeople.id');

          await expectPatched(await Person.query().patch({ n }), allIds, (row) => ({
            n: max(row, 'children'),
          }));
        });

        it(`should set a value of the table deep in the from() of ${name} before the write`, async function () {
          if (session.isMariaDb()) {
            // MariaDB has no columns of an outer query in a derived table.
            this.skip();
          }

          const children = Person.query()
            .alias('c')
            .select('c.n')
            .whereColumn('c.parentId', 'owPeople.id')
            .as('children');
          const n = query().from(children).max('children.n');

          await expectPatched(await Person.query().patch({ n }), allIds, (row) => ({
            n: max(row, 'children'),
          }));
        });
      }

      for (const relation of ['children', 'parent']) {
        it(`should set the max of the ${relation} before the write`, async () => {
          const query = Person.query().patch({ n: Person.relatedQuery(relation).max('n') });
          await expectPatched(await query, allIds, (row) => ({ n: max(row, relation) }));
        });

        it(`should add the ${relation} in raw SQL, next to a plain value`, async () => {
          const query = Person.query().patch({
            parentId: null,
            n: raw('?? + coalesce((?), 0)', ['n', Person.relatedQuery(relation).max('n')]),
          });

          await expectPatched(await query, allIds, (row) => ({
            parentId: null,
            n: row.n + (max(row, relation) ?? 0),
          }));
        });

        it(`should set the max of the ${relation} with a condition`, async () => {
          const query = Person.query()
            .patch({ n: Person.relatedQuery(relation).max('n') })
            .whereExists(Person.relatedQuery(relation));
          const ids = ROWS.filter((row) => max(row, relation) !== null).map(({ id }) => id);

          await expectPatched(await query, ids, (row) => ({ n: max(row, relation) }));
        });

        // The rows of a batch are only related to each other.
        for (const batchSize of [100, 3]) {
          it(`should set the max of the ${relation} with patchMany(), ${batchSize} rows at a time`, async () => {
            for (const rows of [ROWS, ROWS.toReversed()]) {
              await resetPeople();
              const patches = rows.map(({ id }) => ({
                id,
                n: Person.relatedQuery(relation).max('n'),
              }));
              const query = Person.query().patchMany(patches, { batchSize });
              await expectPatched(await query, allIds, (row) => ({ n: max(row, relation) }));
            }
          });
        }

        it(`should set the max of the ${relation} and other values with patchMany()`, async () => {
          const query = Person.query()
            .patchMany([
              { id: 1, n: 7 },
              { id: 2, n: Person.relatedQuery(relation).max('n') },
              { id: 3, n: Person.relatedQuery(relation).max('n'), parentId: 11 },
              { id: 12, parentId: null },
              { id: 13, n: Person.relatedQuery(relation).max('n') },
            ])
            .where('id', '<', 13);

          await expectPatched(await query, [1, 2, 3, 12], (row) => {
            return {
              1: { n: 7 },
              2: { n: max(row, relation) },
              3: { n: max(row, relation), parentId: 11 },
              12: { parentId: null },
            }[row.id];
          });
        });

        for (const direction of ['asc', 'desc']) {
          it(`should set the max of the ${relation} in the order ${direction}`, async () => {
            const patch = () =>
              Person.query()
                .patch({ n: Person.relatedQuery(relation).max('n') })
                .orderBy('id', direction);
            const ids = direction === 'asc' ? allIds : allIds.toReversed();
            const expected = (row) => ({ n: max(row, relation) });

            await expectPatched(await patch(), allIds, expected);
            await resetPeople();
            await expectPatched(await patch().limit(4), ids.slice(0, 4), expected);
            await resetPeople();
            await expectPatched(await patch().limit(100), allIds, expected);
          });
        }
      }

      if (session.isSqlite() || session.isPostgres()) {
        it('should return the changed rows', async () => {
          const rows = await Person.query()
            .patch({ n: Person.relatedQuery('children').max('n') })
            .where('id', '<', 10)
            .returning('*');

          expect(rows.map(({ id, n }) => [id, n]).sort((a, b) => a[0] - b[0])).to.eql([
            [1, null],
            [2, 1],
            [3, 2],
          ]);
        });
      }

      it('should set a field of a JSON column', async () => {
        await Person.query()
          .patch({ 'data:best': Person.relatedQuery('children').max('n') })
          .whereExists(Person.relatedQuery('children'));

        const rows = await Person.query().orderBy('id');
        expect(rows.map(({ data }) => data?.best ?? null)).to.eql([null, 1, 2, 2, 3, null]);
      });

      it('should set a value with patchAndFetchById() and patchAndFetch()', async () => {
        const patch = () => ({ n: Person.relatedQuery('children').max('n') });

        expect((await Person.query().patchAndFetchById(3, patch())).n).to.equal(2);
        expect((await Person.query().updateAndFetchById(2, patch())).n).to.equal(1);
        expect(
          (await Person.relatedQuery('friends').for(1).patchAndFetchById(11, patch())).n,
        ).to.equal(2);

        const person = await Person.query().findById(12);
        expect((await person.$query().patchAndFetch(patch())).n).to.equal(3);

        const filtered = Person.query()
          .patchAndFetchById(1, { n: 9 })
          .whereNotExists(Person.relatedQuery('children'));
        expect((await filtered).n).to.equal(9);
        expect((await people()).map(({ n }) => n)).to.eql([9, 1, 2, 2, 3, 3]);
      });

      it('should set a value of a joined table with patchAndFetchById()', async () => {
        const query = Person.query().patchAndFetchById(1, { n: ref('tags.m') });
        expect((await query.joinRelated('tags')).n).to.equal(100);
        expect((await people()).map(({ n }) => n)).to.eql([100, 2, 3, 1, 2, 3]);
      });

      it('should set a value of a joined row of the table', async () => {
        const patch = () =>
          Person.query()
            .patch({ n: ref('parent.n') })
            .joinRelated('parent');
        const expected = (row) => ({ n: ROWS.find((it) => it.id === row.parentId).n });

        await expectPatched(await patch(), [1, 2, 12, 13], expected);
        await resetPeople();
        const limited = patch().orderBy('owPeople.id', 'desc').limit(3);
        await expectPatched(await limited, [2, 12, 13], expected);
      });

      it('should set a value through $query() and a relation', async () => {
        const person = await Person.query().findById(3);
        await person.$query().patch({ n: Person.relatedQuery('children').max('n') });
        expect((await person.$query()).n).to.equal(2);

        const tag = await Tag.query().findById(1);
        expect(tag.m).to.equal(100);

        await Person.relatedQuery('friends')
          .for(1)
          .patch({ n: Person.relatedQuery('parent').max('n') });
        expect((await people()).map(({ n }) => n)).to.eql([2, 2, null, null, 1, 2]);
      });
    });
  });
};
