const fc = require('fast-check');
const chai = require('chai');
const { Model, ValidationError } = require('../../../');

// Random graphs for insertGraph() and upsertGraph(), checked against the
// database. The models have a composite primary key, a nullable self
// reference, a has-many relation with a nullable composite foreign key and a
// many-to-many relation with an extra column. Half of the upserts have
// `noUpdate`, which still writes the foreign keys of the rows.
//
// The same graphs also run through two variants of the models, each on tables
// of its own:
//
// - Hooks that set columns: `$beforeInsert()` and `$beforeUpdate()` of the
//   owners normalize the name, default the status and stamp the times, and the
//   static `beforeInsert()` and `beforeUpdate()` of the pets default the kind
//   and stamp the time. The values that the graph gives are kept, and a node
//   of upsertGraph() is only patched, and its hooks only called, when the graph
//   gives it values that differ from the database (#2233, #2605).
// - The same hooks, with `upsertGraph(..., { update: true })` and a schema on
//   the models: the same nodes are written, with `update()` instead of
//   `patch()`. So they are validated as updates: a changed node must give the
//   required properties, and the defaults of the schema replace the values
//   that it leaves out. The nodes that don't change aren't validated.
// - A custom query builder that leaves the hidden rows out of every find query
//   and overrides `findById()`. The rows it hides are left as they are.
//
// - `#delete` and `#unrelate` markers on single pets and tags, under random
//   options for the rows that the graph leaves out (deleted, kept with
//   `noDelete`, or unrelated), and pets moved between owners by id.
//
// GRAPH_FUZZ_RUNS sets the number of graphs per property (50 by default, 20 on
// SQLite, whose writes are slower), and GRAPH_FUZZ_SEED the seed. A failure prints the seed and the smallest graph
// that fails, which reruns with the same seed reproduce.
const SEED = Number(process.env.GRAPH_FUZZ_SEED || 4242);
const TAG_IDS = [1, 2, 3, 4, 5];

// The times that the hooks stamp: `clock.now` is set before each write.
const INSERT_STAMP = 100;
const UPSERT_STAMP = 200;

module.exports = (session) => {
  const knex = session.knex;
  const RUNS = Number(process.env.GRAPH_FUZZ_RUNS || (session.isSqlite() ? 20 : 50));

  describe('random graphs', function () {
    // A graph takes up to about 100 ms on MySQL.
    this.timeout(Math.max(60000, RUNS * 500));
    const t = tableNames('gf');
    let Owner;

    before(async () => {
      await dropTables(knex, t);
      await createTables(knex, t);
      ({ Owner } = defineModels(t));
    });

    after(() => dropTables(knex, t));

    it('insertGraph() writes the graph it was given', () =>
      fc.assert(
        fc.asyncProperty(ownersArbitrary(), async (owners) => {
          await reset(knex, t);
          await Owner.query(knex).insertGraph(toGraph(owners), {
            allowRefs: true,
            relate: ['tags'],
          });

          chai.expect(await fetchState(knex, Owner)).to.eql(expectedState(owners));
          await checkIntegrity(knex, t);
        }),
        { numRuns: RUNS, seed: SEED },
      ));

    // The same graphs write the same rows when a statement updates several rows.
    for (const updateBatchSize of [1, 3]) {
      it(`upsertGraph() leaves exactly the edited graph and nothing else changes, with updateBatchSize ${updateBatchSize}`, () =>
        fc.assert(
          fc.asyncProperty(
            ownersArbitrary().chain((owners) =>
              fc.tuple(
                fc.constant(owners),
                editsArbitrary(owners),
                mentorEditsArbitrary(owners),
                fc.boolean(),
              ),
            ),
            async ([owners, edits, mentors, noUpdate]) => {
              await reset(knex, t);
              await Owner.query(knex).insertGraph(toGraph(owners), {
                allowRefs: true,
                relate: ['tags'],
              });
              const before = await fetchState(knex, Owner);

              const pets = await knex(t.pet).select('id', 'name', 'ownerTenant', 'ownerId');
              const graph = edits.map((edit) => ({
                ...toUpsert(edit, owners, pets),
                ...toMentorUpsert(mentors[edit.index], owners),
              }));

              await Owner.query(knex).upsertGraph(graph, {
                relate: ['tags', 'mentor'],
                unrelate: ['tags', 'mentor'],
                noUpdate,
                updateBatchSize,
              });

              const expected = before.map((owner) => {
                const edit = edits.find((it) => it.index === indexOf(owners, owner));
                return edit
                  ? {
                      ...applyEdit(owner, edit, { noUpdate }),
                      mentor: editedMentor(owner, mentors[edit.index], owners),
                    }
                  : owner;
              });

              chai.expect(await fetchState(knex, Owner)).to.eql(expected);
              await checkIntegrity(knex, t);
              await checkPetsKept(knex, t, owners, edits, pets, graph);
            },
          ),
          { numRuns: RUNS, seed: SEED },
        ));
    }

    it('references between the graphs of related models resolve to the written model', () =>
      fc.assert(
        fc.asyncProperty(
          fc.stringMatching(/^[a-z]{1,6}$/),
          fc.constantFrom(1, 2),
          fc.boolean(),
          async (name, tenant, referFromFirst) => {
            await reset(knex, t);
            await Owner.query(knex).insert([
              { tenant, id: 1, name: 'root 1' },
              { tenant, id: 2, name: 'root 2' },
              { tenant, id: 3, name: 'mentor 3' },
              { tenant, id: 4, name: 'mentor 4' },
            ]);

            // Each root relates an existing owner as its mentor, with pets of
            // its own, so each mentor gets a recursive upsertGraph(). The new
            // pet of one mentor refers to the new pet of the other.
            const referenced = { tenant, id: 3, pets: [{ '#id': 'pet', name }] };
            const referring = { tenant, id: 4, pets: [{ name: 'copy of #ref{pet.name}' }] };
            const graph = [
              { tenant, id: 1, mentor: referFromFirst ? referring : referenced },
              { tenant, id: 2, mentor: referFromFirst ? referenced : referring },
            ];

            await Owner.query(knex).upsertGraph(graph, { relate: true, allowRefs: true });

            const pets = await knex(t.pet).orderBy('ownerId').select('name', 'ownerId');
            chai.expect(pets).to.eql([
              { name, ownerId: 3 },
              { name: `copy of ${name}`, ownerId: 4 },
            ]);

            const roots = await knex(t.owner).whereIn('id', [1, 2]).orderBy('id').pluck('mentorId');
            chai.expect(roots).to.eql(referFromFirst ? [4, 3] : [3, 4]);
            await checkIntegrity(knex, t);
          },
        ),
        { numRuns: RUNS, seed: SEED },
      ));
  });

  describe('random graphs with #delete and #unrelate markers and per-relation options', function () {
    this.timeout(Math.max(60000, RUNS * 500));
    const t = tableNames('gm');
    let Owner;

    before(async () => {
      await dropTables(knex, t);
      await createTables(knex, t);
      ({ Owner } = defineModels(t));
    });

    after(() => dropTables(knex, t));

    for (const updateBatchSize of [1, 3]) {
      it(`upsertGraph() deletes, unrelates, keeps and moves each row as its marker and the options say, with updateBatchSize ${updateBatchSize}`, () =>
        fc.assert(
          fc.asyncProperty(
            ownersArbitrary().chain((owners) =>
              fc.tuple(fc.constant(owners), markerEditsArbitrary(owners)),
            ),
            async ([owners, plan]) => {
              await reset(knex, t);
              await Owner.query(knex).insertGraph(toGraph(owners), {
                allowRefs: true,
                relate: ['tags'],
              });

              const pets = await knex(t.pet).select('id', 'name', 'ownerTenant', 'ownerId');
              const joins = await knex(t.ownerTag).select(
                'ownerTenant',
                'ownerId',
                'tagId',
                'note',
              );
              const graph = toMarkerUpsert(plan, owners, pets, joins);

              await Owner.query(knex).upsertGraph(graph, {
                ...markerOptions(plan),
                updateBatchSize,
              });

              const expected = expectedMarkerState(plan, owners, pets, joins);
              chai.expect(await fetchRows(knex, t)).to.eql(expected);
              chai.expect(await knex(t.tag).orderBy('id').pluck('id')).to.eql(TAG_IDS);
            },
          ),
          { numRuns: RUNS, seed: SEED },
        ));
    }

    it('upsertGraph() writes nothing for a row marked #delete that another owner keeps', () =>
      fc.assert(
        fc.asyncProperty(
          ownersArbitrary().chain((owners) =>
            fc.tuple(fc.constant(owners), markerEditsArbitrary(owners)),
          ),
          async ([owners, plan]) => {
            await reset(knex, t);
            await Owner.query(knex).insertGraph(toGraph(owners), {
              allowRefs: true,
              relate: ['tags'],
            });

            const pets = await knex(t.pet).select('id', 'name', 'ownerTenant', 'ownerId');
            const joins = await knex(t.ownerTag).select('ownerTenant', 'ownerId', 'tagId', 'note');
            const moved = petPlans(plan, owners, pets).find(
              (it) => it.fate === 'move' && plan.edited.includes(it.owner),
            );
            fc.pre(moved !== undefined);

            // The old owner marks the moved pet `#delete`, the new owner keeps it.
            const graph = toMarkerUpsert(plan, owners, pets, joins);
            const source = graph[plan.edited.indexOf(moved.owner)];
            source.pets = [
              ...source.pets.filter((pet) => pet.id !== moved.pet.id),
              { id: moved.pet.id, '#delete': true },
            ];

            const before = await fetchRows(knex, t);
            const error = await Owner.query(knex)
              .upsertGraph(graph, markerOptions(plan))
              .then(
                () => null,
                (err) => err,
              );

            chai.expect(error).to.be.instanceOf(ValidationError);
            chai.expect(error.type).to.equal('InvalidGraph');
            chai.expect(await fetchRows(knex, t)).to.eql(before);
          },
        ),
        { numRuns: RUNS, seed: SEED },
      ));
  });

  describe('random graphs with hooks that set columns', function () {
    this.timeout(Math.max(60000, RUNS * 500));
    const t = tableNames('gh');
    const clock = { now: null };
    const calls = hookCalls();
    const { HookOwner, HookPet } = hookModels(calls, clock);
    let Owner;

    before(async () => {
      await dropTables(knex, t);
      await createTables(knex, t, HOOK_COLUMNS);
      ({ Owner } = defineModels(t, { OwnerBase: HookOwner, PetBase: HookPet }));
    });

    after(() => dropTables(knex, t));

    async function resetAll() {
      await reset(knex, t);
      clearCalls();
    }

    function clearCalls() {
      for (const list of Object.values(calls)) {
        list.length = 0;
      }
    }

    async function insertGraph(owners, extras) {
      clock.now = INSERT_STAMP;
      await Owner.query(knex).insertGraph(toHookGraph(owners, extras), {
        allowRefs: true,
        relate: ['tags'],
      });
    }

    it('insertGraph() writes the columns that the hooks set and keeps the given ones', () =>
      fc.assert(
        fc.asyncProperty(hookOwnersArbitrary(), async ([owners, extras]) => {
          await resetAll();
          await insertGraph(owners, extras);

          chai
            .expect(await fetchState(knex, Owner, HOOK_STATE))
            .to.eql(expectedHookState(owners, extras));

          // Each insert hook ran once for each model, and no update hook ran.
          chai.expect(sorted(calls.ownerInserts)).to.eql(sorted(owners.map(ownerKey)));
          chai.expect(sorted(calls.petInserts)).to.eql(sorted(owners.flatMap((it) => it.pets)));
          chai.expect(calls.ownerUpdates).to.eql([]);
          chai.expect(calls.petUpdates).to.eql([]);
          await checkIntegrity(knex, t);
        }),
        { numRuns: RUNS, seed: SEED },
      ));

    it('upsertGraph() patches through the hooks exactly the nodes that change', () =>
      fc.assert(
        fc.asyncProperty(
          hookOwnersArbitrary().chain(([owners, extras]) =>
            fc.tuple(
              fc.constant(owners),
              fc.constant(extras),
              hookEditsArbitrary(owners),
              fc.option(newOwnerArbitrary(owners), { nil: null }),
            ),
          ),
          async ([owners, extras, edits, newOwner]) => {
            await resetAll();
            await insertGraph(owners, extras);
            const before = await fetchState(knex, Owner, HOOK_STATE);

            const pets = await knex(t.pet).select('id', 'name', 'ownerTenant', 'ownerId');
            const graph = edits.map((edit) => toHookUpsert(edit, owners, pets));
            if (newOwner) {
              graph.push(toNewOwner(newOwner));
            }

            clearCalls();
            clock.now = UPSERT_STAMP;
            await Owner.query(knex).upsertGraph(graph, {
              relate: ['tags', 'mentor'],
              // The current mentor is unrelated, not deleted.
              unrelate: ['tags', 'mentor'],
              insertMissing: true,
            });

            const expected = before.map((owner) => {
              const edit = edits.find((it) => it.index === indexOf(owners, owner));
              return edit ? applyHookEdit(owner, edit) : owner;
            });
            if (newOwner) {
              expected.push(expectedNewOwner(newOwner));
              expected.sort(byKey);
            }

            chai.expect(await fetchState(knex, Owner, HOOK_STATE)).to.eql(expected);

            checkHookCalls(calls, { owners, before, edits, newOwner, patch: true });

            await checkIntegrity(knex, t);
            await checkPetsKept(knex, t, owners, edits, pets, graph);
          },
        ),
        { numRuns: RUNS, seed: SEED },
      ));
  });

  describe('random graphs with hooks that set columns, upserted with update: true', function () {
    this.timeout(Math.max(60000, RUNS * 500));
    const t = tableNames('gu');
    const clock = { now: null };
    const calls = hookCalls();
    const { HookOwner, HookPet } = hookModels(calls, clock);
    let Owner;

    // With `update: true`, the changed nodes are validated as updates, not as
    // patches: the schema's required properties must be given, and its
    // defaults fill in the properties that the graph leaves out.
    class UpdateOwner extends HookOwner {
      static jsonSchema = {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string' },
          status: { type: 'string', default: 'new' },
        },
      };
    }

    class UpdatePet extends HookPet {
      static jsonSchema = {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string' },
          kind: { type: 'string', default: 'dog' },
        },
      };
    }

    const upsertOptions = {
      relate: ['tags', 'mentor'],
      unrelate: ['tags', 'mentor'],
      insertMissing: true,
      update: true,
    };

    before(async () => {
      await dropTables(knex, t);
      await createTables(knex, t, HOOK_COLUMNS);
      ({ Owner } = defineModels(t, { OwnerBase: UpdateOwner, PetBase: UpdatePet }));
    });

    after(() => dropTables(knex, t));

    function clearCalls() {
      for (const list of Object.values(calls)) {
        list.length = 0;
      }
    }

    async function insertGraph(owners, extras) {
      await reset(knex, t);
      clock.now = INSERT_STAMP;
      await Owner.query(knex).insertGraph(toHookGraph(owners, extras), {
        allowRefs: true,
        relate: ['tags'],
      });
      clearCalls();
      clock.now = UPSERT_STAMP;
    }

    it('upsertGraph() updates through the hooks exactly the nodes that change', () =>
      fc.assert(
        fc.asyncProperty(
          hookOwnersArbitrary().chain(([owners, extras]) =>
            fc.tuple(
              fc.constant(owners),
              fc.constant(extras),
              // The owners give their required name, the current one or another.
              hookEditsArbitrary(owners).map((edits) =>
                edits.map((edit) => ({ ...edit, name: edit.name ?? owners[edit.index].name })),
              ),
              fc.option(newOwnerArbitrary(owners), { nil: null }),
            ),
          ),
          async ([owners, extras, edits, newOwner]) => {
            await insertGraph(owners, extras);
            const before = await fetchState(knex, Owner, HOOK_STATE);

            const pets = await knex(t.pet).select('id', 'name', 'ownerTenant', 'ownerId');
            const graph = edits.map((edit) => toHookUpsert(edit, owners, pets));
            if (newOwner) {
              graph.push(toNewOwner(newOwner));
            }

            await Owner.query(knex).upsertGraph(graph, upsertOptions);

            const expected = before.map((owner) => {
              const edit = edits.find((it) => it.index === indexOf(owners, owner));
              return edit ? applyHookEdit(owner, edit, { update: true }) : owner;
            });
            if (newOwner) {
              expected.push(expectedNewOwner(newOwner));
              expected.sort(byKey);
            }

            chai.expect(await fetchState(knex, Owner, HOOK_STATE)).to.eql(expected);
            checkHookCalls(calls, { owners, before, edits, newOwner, patch: false });

            await checkIntegrity(knex, t);
            await checkPetsKept(knex, t, owners, edits, pets, graph);
          },
        ),
        { numRuns: RUNS, seed: SEED },
      ));

    it('upsertGraph() rejects a changed node without its required properties', async () => {
      await insertGraph(
        [{ tenant: 1, id: 1, name: 'ann', pets: ['rex'], tags: [], mentor: null }],
        [{ rawName: 'ann', status: 'active', petKinds: ['cat'] }],
      );
      const before = await fetchState(knex, Owner, HOOK_STATE);
      const [rex] = await knex(t.pet).select('id');

      const error = await Owner.query(knex)
        .upsertGraph({ tenant: 1, id: 1, status: 'gone' }, upsertOptions)
        .catch((err) => err);
      chai.expect(error).to.be.instanceOf(ValidationError);
      chai.expect(error.data).to.have.property('name');

      const petError = await Owner.query(knex)
        .upsertGraph(
          { tenant: 1, id: 1, name: 'ann', pets: [{ id: rex.id, kind: 'dog' }] },
          upsertOptions,
        )
        .catch((err) => err);
      chai.expect(petError).to.be.instanceOf(ValidationError);
      chai.expect(Object.keys(petError.data)).to.eql(['pets[0].name']);

      // Nothing was written, and no update hook ran.
      chai.expect(await fetchState(knex, Owner, HOOK_STATE)).to.eql(before);
      chai.expect(calls.ownerUpdates).to.eql([]);
      chai.expect(calls.petUpdates).to.eql([]);
    });

    it('upsertGraph() leaves an unchanged node alone, even without its required properties', async () => {
      await insertGraph(
        [{ tenant: 1, id: 1, name: 'ann', pets: ['rex', 'tom'], tags: [], mentor: null }],
        [{ rawName: 'ann', status: 'active', petKinds: ['cat', 'cat'] }],
      );
      const before = await fetchState(knex, Owner, HOOK_STATE);
      const [rex, tom] = await knex(t.pet).orderBy('name').select('id');

      // The owner gives no name and the pets no kind, and only the pet `tom`
      // changes.
      await Owner.query(knex).upsertGraph(
        {
          tenant: 1,
          id: 1,
          pets: [
            { id: rex.id, name: 'rex' },
            { id: tom.id, name: 'tom+' },
          ],
        },
        upsertOptions,
      );

      chai.expect(await fetchState(knex, Owner, HOOK_STATE)).to.eql([
        {
          ...before[0],
          pets: [
            before[0].pets[0],
            // The update sets the default kind that the schema gives.
            { name: 'tom+', kind: 'dog', updatedAt: UPSERT_STAMP },
          ],
        },
      ]);
      chai.expect(calls.ownerUpdates).to.eql([]);
      chai.expect(calls.petUpdates).to.eql(['tom+']);
      chai.expect(calls.petUpdatePatches).to.eql([false]);
    });
  });

  describe('random graphs through a custom query builder', function () {
    this.timeout(Math.max(60000, RUNS * 500));
    const t = tableNames('gq');
    const HIDDEN_TAG_ID = 6;
    // The ids that `findById()` was called with, by model.
    const findByIdCalls = [];
    let Owner;
    // Models without the custom builder, which see every row, for the checks.
    let Plain;

    class FuzzQueryBuilder extends Model.QueryBuilder {
      constructor(...args) {
        super(...args);
        this.includeHidden = false;
      }

      withHidden() {
        this.includeHidden = true;
        return this;
      }

      visible() {
        return this.whereNull(`${this.tableRefFor(this.modelClass())}.hiddenAt`);
      }

      // Also takes the key of an owner as a `tenant-id` string.
      findById(id) {
        const key = typeof id === 'string' ? id.split('-').map(Number) : id;
        findByIdCalls.push({ model: this.modelClass().name, id: key });
        return super.findById(key);
      }
    }

    class FuzzModel extends Model {
      static QueryBuilder = FuzzQueryBuilder;

      // Every find query of these models leaves out the hidden rows.
      static query(...args) {
        return super.query(...args).onBuild((builder) => {
          if (builder.isFind() && !builder.includeHidden) {
            builder.visible();
          }
        });
      }
    }

    const tagIds = [...TAG_IDS, HIDDEN_TAG_ID];
    const visibleOnly = { visibleOnly: true };

    before(async () => {
      await dropTables(knex, t);
      const hiddenAt = (table) => table.string('hiddenAt').nullable();
      await createTables(knex, t, { owner: hiddenAt, pet: hiddenAt, tag: hiddenAt });
      ({ Owner } = defineModels(t, {
        OwnerBase: FuzzModel,
        PetBase: FuzzModel,
        TagBase: FuzzModel,
      }));
      Plain = defineModels(t);
    });

    after(() => dropTables(knex, t));

    // A hidden tag and a hidden owner, which the graphs don't refer to.
    async function resetAll() {
      await reset(knex, t);
      await knex(t.tag).insert({ id: HIDDEN_TAG_ID, name: 'hidden tag', hiddenAt: 'hidden' });
      await knex(t.owner).insert({ tenant: 1, id: 99, name: 'hidden owner', hiddenAt: 'hidden' });
      findByIdCalls.length = 0;
    }

    // The hidden rows and the join rows of the hidden tag.
    async function hiddenRows() {
      return {
        owners: await knex(t.owner).whereNotNull('hiddenAt').orderBy(['tenant', 'id']),
        pets: await knex(t.pet).whereNotNull('hiddenAt').orderBy('id'),
        tags: await knex(t.tag).whereNotNull('hiddenAt').orderBy('id'),
        joins: await knex(t.ownerTag)
          .where('tagId', HIDDEN_TAG_ID)
          .orderBy(['ownerTenant', 'ownerId']),
      };
    }

    function checkFindByIdCalls() {
      for (const { model, id } of findByIdCalls) {
        const valid =
          model === 'Owner'
            ? Array.isArray(id) && id.length === 2 && id.every(Number.isInteger)
            : Number.isInteger(id);
        chai.expect(valid, `findById() of ${model} with ${JSON.stringify(id)}`).to.equal(true);
      }
    }

    it('insertGraph() writes the graph through the custom builder', () =>
      fc.assert(
        fc.asyncProperty(ownersArbitrary(), async (owners) => {
          await resetAll();
          const hidden = await hiddenRows();

          await Owner.query(knex).insertGraph(toGraph(owners), {
            allowRefs: true,
            relate: ['tags'],
          });

          chai
            .expect(await fetchState(knex, Plain.Owner, visibleOnly))
            .to.eql(expectedState(owners));
          chai.expect(await hiddenRows()).to.eql(hidden);
          checkFindByIdCalls();
          await checkIntegrity(knex, t, tagIds);
        }),
        { numRuns: RUNS, seed: SEED },
      ));

    it('upsertGraph() through the custom builder leaves the hidden rows alone', () =>
      fc.assert(
        fc.asyncProperty(
          ownersArbitrary().chain((owners) =>
            fc.tuple(
              fc.constant(owners),
              editsArbitrary(owners),
              // Which owners get a hidden pet, and a join row to the hidden tag.
              fc.array(fc.tuple(fc.boolean(), fc.boolean()), {
                minLength: owners.length,
                maxLength: owners.length,
              }),
            ),
          ),
          async ([owners, edits, decoys]) => {
            await resetAll();
            await Owner.query(knex).insertGraph(toGraph(owners), {
              allowRefs: true,
              relate: ['tags'],
            });
            const before = await fetchState(knex, Plain.Owner, visibleOnly);
            const pets = await knex(t.pet)
              .whereNull('hiddenAt')
              .select('id', 'name', 'ownerTenant', 'ownerId');

            for (const [index, [hiddenPet, hiddenTag]] of decoys.entries()) {
              const { tenant, id } = owners[index];
              if (hiddenPet) {
                await knex(t.pet).insert({
                  name: `hidden-${index}`,
                  ownerTenant: tenant,
                  ownerId: id,
                  hiddenAt: 'hidden',
                });
              }
              if (hiddenTag) {
                await knex(t.ownerTag).insert({
                  ownerTenant: tenant,
                  ownerId: id,
                  tagId: HIDDEN_TAG_ID,
                  note: index,
                });
              }
            }
            const hidden = await hiddenRows();

            const graph = edits.map((edit) => toUpsert(edit, owners, pets));
            await Owner.query(knex).upsertGraph(graph, {
              relate: ['tags'],
              unrelate: ['tags'],
            });

            const expected = before.map((owner) => {
              const edit = edits.find((it) => it.index === indexOf(owners, owner));
              return edit ? applyEdit(owner, edit) : owner;
            });

            chai.expect(await fetchState(knex, Plain.Owner, visibleOnly)).to.eql(expected);
            chai.expect(await hiddenRows()).to.eql(hidden);
            // The flag of `withHidden()` is kept when the query runs as a clone.
            chai
              .expect(await Owner.query(knex).withHidden().resultSize())
              .to.equal(owners.length + 1);
            checkFindByIdCalls();
            const [first] = expected;
            const found = await Owner.query(knex).findById(`${first.tenant}-${first.id}`);
            chai.expect(found.name).to.equal(first.name);
            await checkIntegrity(knex, t, tagIds);
            await checkPetsKept(knex, t, owners, edits, pets, graph);
          },
        ),
        { numRuns: RUNS, seed: SEED },
      ));
  });
};

function tableNames(prefix) {
  return {
    owner: `${prefix}Owner`,
    tag: `${prefix}Tag`,
    pet: `${prefix}Pet`,
    ownerTag: `${prefix}OwnerTag`,
  };
}

// `columns` adds the columns of a variant to the owners, pets and tags.
function createTables(knex, t, columns = {}) {
  const add = (name, table) => columns[name] && columns[name](table);

  return knex.schema
    .createTable(t.owner, (table) => {
      table.integer('tenant');
      table.integer('id');
      table.string('name');
      table.integer('mentorTenant').nullable();
      table.integer('mentorId').nullable();
      table.primary(['tenant', 'id']);
      add('owner', table);
    })
    .createTable(t.tag, (table) => {
      table.integer('id').primary();
      table.string('name');
      add('tag', table);
    })
    .createTable(t.pet, (table) => {
      table.increments('id').primary();
      table.string('name');
      table.integer('ownerTenant').nullable();
      table.integer('ownerId').nullable();
      table.foreign(['ownerTenant', 'ownerId']).references(['tenant', 'id']).inTable(t.owner);
      add('pet', table);
    })
    .createTable(t.ownerTag, (table) => {
      table.integer('ownerTenant');
      table.integer('ownerId');
      table.integer('tagId').references(`${t.tag}.id`);
      table.integer('note').nullable();
      table.primary(['ownerTenant', 'ownerId', 'tagId']);
      table.foreign(['ownerTenant', 'ownerId']).references(['tenant', 'id']).inTable(t.owner);
    });
}

function dropTables(knex, t) {
  return knex.schema
    .dropTableIfExists(t.ownerTag)
    .dropTableIfExists(t.pet)
    .dropTableIfExists(t.tag)
    .dropTableIfExists(t.owner);
}

// The models of the tables `t`, extending the classes of a variant.
function defineModels(t, { OwnerBase = Model, PetBase = Model, TagBase = Model } = {}) {
  class Tag extends TagBase {
    static tableName = t.tag;
  }

  class Pet extends PetBase {
    static tableName = t.pet;
  }

  class Owner extends OwnerBase {
    static tableName = t.owner;
    static idColumn = ['tenant', 'id'];

    static get relationMappings() {
      return {
        mentor: {
          relation: Model.BelongsToOneRelation,
          modelClass: Owner,
          join: {
            from: [`${t.owner}.mentorTenant`, `${t.owner}.mentorId`],
            to: [`${t.owner}.tenant`, `${t.owner}.id`],
          },
        },
        pets: {
          relation: Model.HasManyRelation,
          modelClass: Pet,
          join: {
            from: [`${t.owner}.tenant`, `${t.owner}.id`],
            to: [`${t.pet}.ownerTenant`, `${t.pet}.ownerId`],
          },
        },
        tags: {
          relation: Model.ManyToManyRelation,
          modelClass: Tag,
          join: {
            from: [`${t.owner}.tenant`, `${t.owner}.id`],
            through: {
              from: [`${t.ownerTag}.ownerTenant`, `${t.ownerTag}.ownerId`],
              to: `${t.ownerTag}.tagId`,
              extra: ['note'],
            },
            to: `${t.tag}.id`,
          },
        },
      };
    }
  }

  return { Owner, Pet, Tag };
}

async function reset(knex, t) {
  await knex(t.ownerTag).delete();
  await knex(t.pet).delete();
  await knex(t.owner).update({ mentorTenant: null, mentorId: null });
  await knex(t.owner).delete();
  await knex(t.tag).delete();
  await knex(t.tag).insert(TAG_IDS.map((id) => ({ id, name: `tag ${id}` })));
}

// Every owner in the database, with its relations, in a form that compares
// with the expected one. `ownerFields` and `petFields` add the columns of a
// variant, and `visibleOnly` leaves out the rows that a variant hides.
async function fetchState(
  knex,
  Owner,
  { ownerFields = [], petFields = [], visibleOnly = false } = {},
) {
  const query = Owner.query(knex).orderBy(['tenant', 'id']);

  if (visibleOnly) {
    query
      .whereNull('hiddenAt')
      .withGraphFetched('[pets(visible), tags(visible)]')
      .modifiers({
        visible: (qb) => qb.whereNull(`${qb.tableRefFor(qb.modelClass())}.hiddenAt`),
      });
  } else {
    query.withGraphFetched('[pets, tags]');
  }

  const owners = await query;
  const pick = (model, fields) => Object.fromEntries(fields.map((it) => [it, model[it]]));

  return owners.map((owner) => ({
    tenant: owner.tenant,
    id: owner.id,
    name: owner.name,
    ...pick(owner, ownerFields),
    mentor: owner.mentorId === null ? null : [owner.mentorTenant, owner.mentorId],
    pets:
      petFields.length === 0
        ? owner.pets.map((pet) => pet.name).sort()
        : owner.pets.map((pet) => ({ name: pet.name, ...pick(pet, petFields) })).sort(byName),
    tags: owner.tags.map((tag) => ({ id: tag.id, note: tag.note })).sort((a, b) => a.id - b.id),
  }));
}

async function checkIntegrity(knex, t, tagIds = TAG_IDS) {
  chai.expect(await knex(t.tag).orderBy('id').pluck('id')).to.eql(tagIds);
  // Every join row and pet belongs to an owner.
  const orphanJoins = await knex(t.ownerTag)
    .leftJoin(t.owner, function () {
      this.on(`${t.owner}.tenant`, `${t.ownerTag}.ownerTenant`).andOn(
        `${t.owner}.id`,
        `${t.ownerTag}.ownerId`,
      );
    })
    .whereNull(`${t.owner}.id`);
  chai.expect(orphanJoins).to.eql([]);
  chai.expect(await knex(t.pet).whereNull('ownerId')).to.eql([]);
}

// The pets that the upsert dropped are deleted, the others are kept.
async function checkPetsKept(knex, t, owners, edits, pets, graph) {
  const keptPetIds = new Set(graph.flatMap((it) => it.pets.map((pet) => pet.id)));
  const editedOwners = new Set(edits.map((edit) => edit.index));

  for (const pet of pets) {
    const ownerIndex = owners.findIndex(
      (it) => it.tenant === pet.ownerTenant && it.id === pet.ownerId,
    );
    const exists = (await knex(t.pet).where('id', pet.id)).length === 1;
    const shouldExist = !editedOwners.has(ownerIndex) || keptPetIds.has(pet.id);
    chai.expect(exists, `pet ${pet.id} (${pet.name})`).to.equal(shouldExist);
  }
}

// 1 to 4 owners. Owner `i` has the id `i + 1`, so the composite keys are
// unique whatever the tenants are, and may have an earlier owner as mentor.
function ownersArbitrary() {
  return fc
    .array(
      fc.record({
        tenant: fc.constantFrom(1, 2),
        name: fc.stringMatching(/^[a-z]{1,6}$/),
        pets: fc.array(fc.stringMatching(/^[a-z]{1,6}$/), { maxLength: 3 }),
        tags: fc.uniqueArray(
          fc.record({
            id: fc.constantFrom(...TAG_IDS),
            note: fc.option(fc.integer({ min: 0, max: 99 }), { nil: null }),
          }),
          { selector: (tag) => tag.id, maxLength: 3 },
        ),
        mentor: fc.option(fc.nat(), { nil: null }),
      }),
      { minLength: 1, maxLength: 4 },
    )
    .map((owners) =>
      owners.map((owner, index) => ({
        ...owner,
        id: index + 1,
        // Pet names are unique, so that the pets can be told apart.
        pets: owner.pets.map((name, i) => `${name}-${index}-${i}`),
        mentor: owner.mentor === null || index === 0 ? null : owner.mentor % index,
      })),
    );
}

// Edits of some of the owners: a new name, pets kept (some renamed), dropped
// and added, and a new set of tags with notes.
function editsArbitrary(owners) {
  return fc
    .uniqueArray(fc.nat({ max: owners.length - 1 }), { minLength: 1, maxLength: owners.length })
    .chain((indexes) =>
      fc.tuple(
        ...indexes.map((index) =>
          fc.record({
            index: fc.constant(index),
            name: fc.stringMatching(/^[a-z]{1,6}$/),
            keepPets: fc.subarray(owners[index].pets),
            renamePets: fc.boolean(),
            newPets: fc.array(fc.stringMatching(/^[a-z]{1,6}$/), { maxLength: 2 }),
            tags: tagsArbitrary(),
          }),
        ),
      ),
    );
}

function tagsArbitrary() {
  return fc.uniqueArray(
    fc.record({
      id: fc.constantFrom(...TAG_IDS),
      note: fc.option(fc.integer({ min: 0, max: 99 }), { nil: null }),
    }),
    { selector: (tag) => tag.id, maxLength: 3 },
  );
}

function toGraph(owners) {
  return owners.map((owner, index) => ({
    '#id': `owner${index}`,
    tenant: owner.tenant,
    id: owner.id,
    name: owner.name,
    pets: owner.pets.map((name) => ({ name })),
    tags: owner.tags.map((tag) => ({ id: tag.id, note: tag.note })),
    ...(owner.mentor === null ? {} : { mentor: { '#ref': `owner${owner.mentor}` } }),
  }));
}

function expectedState(owners) {
  return owners
    .map((owner) => ({
      tenant: owner.tenant,
      id: owner.id,
      name: owner.name,
      mentor: owner.mentor === null ? null : [owners[owner.mentor].tenant, owners[owner.mentor].id],
      pets: [...owner.pets].sort(),
      tags: [...owner.tags].sort((a, b) => a.id - b.id),
    }))
    .sort(byKey);
}

function indexOf(owners, owner) {
  return owners.findIndex((it) => it.tenant === owner.tenant && it.id === owner.id);
}

function petName(edit, name) {
  return edit.renamePets ? `${name}+` : name;
}

function newPetNames(edit) {
  return edit.newPets.map((name, i) => `${name}-new-${edit.index}-${i}`);
}

function toUpsert(edit, owners, pets) {
  return {
    tenant: owners[edit.index].tenant,
    id: owners[edit.index].id,
    name: edit.name,
    pets: [...keptPets(edit, owners, pets), ...newPetNames(edit).map((name) => ({ name }))],
    tags: edit.tags.map((tag) => ({ id: tag.id, note: tag.note })),
  };
}

// The pets of the edited owner that the edit keeps, by id.
function keptPets(edit, owners, pets) {
  const owner = owners[edit.index];
  const ownerPets = pets.filter(
    (pet) => pet.ownerTenant === owner.tenant && pet.ownerId === owner.id,
  );

  return edit.keepPets.map((name) => ({
    id: ownerPets.find((pet) => pet.name === name).id,
    name: petName(edit, name),
  }));
}

// With `noUpdate`, the rows that the owner already has keep their values.
function applyEdit(owner, edit, { noUpdate = false } = {}) {
  const keptPetNames = edit.keepPets.map((name) => (noUpdate ? name : petName(edit, name)));
  const tags = edit.tags.map(
    (tag) => (noUpdate && owner.tags.find((it) => it.id === tag.id)) || tag,
  );

  return {
    ...owner,
    name: noUpdate ? owner.name : edit.name,
    pets: [...keptPetNames, ...newPetNames(edit)].sort(),
    tags: tags.sort((a, b) => a.id - b.id),
  };
}

// What the upsert does to the mentor of each owner, if it edits the owner:
// `undefined` leaves the mentor out of the graph, `null` unrelates it, and the
// index of another owner relates that one.
function mentorEditsArbitrary(owners) {
  const indexes = [...owners.keys()];

  return fc.tuple(
    ...indexes.map((index) =>
      fc.constantFrom(undefined, null, ...indexes.filter((it) => it !== index)),
    ),
  );
}

function toMentorUpsert(mentor, owners) {
  if (mentor === undefined) return {};
  if (mentor === null) return { mentor: null };
  return { mentor: { tenant: owners[mentor].tenant, id: owners[mentor].id } };
}

function editedMentor(owner, mentor, owners) {
  if (mentor === undefined) return owner.mentor;
  return mentor === null ? null : [owners[mentor].tenant, owners[mentor].id];
}

// The markers variant.

// What an upsert does to each pet and tag of the edited owners, and the
// options that say what happens to the rows the graph leaves out:
//
// - a pet of an edited owner is kept, renamed, left out, marked `#delete` or
//   `#unrelate`, or moved to another edited owner, which relates it by id. A
//   moved pet is left out at its old owner, or listed there with `#unrelate`.
// - a pet of an owner that isn't edited stays, moves to an edited owner, or is
//   marked `#delete` or `#unrelate` by an edited owner that doesn't hold it,
//   which does nothing.
// - a tag of an edited owner is kept with a new note, left out or marked
//   `#unrelate`, and an edited owner relates some of the tags it doesn't have.
// - the pets left out are deleted (the default), kept (`noDelete`) or
//   unrelated (`unrelate`), and the tags left out are unrelated (`unrelate`)
//   or kept (`noDelete`).
// - a moved pet can get a new name too. With `noUpdate` for the pets, no pet
//   gets a new name, but the moved ones still move.
function markerEditsArbitrary(owners) {
  const petCount = owners.reduce((count, owner) => count + owner.pets.length, 0);

  return fc
    .uniqueArray(fc.nat({ max: owners.length - 1 }), { minLength: 1, maxLength: owners.length })
    .chain((edited) =>
      fc.record({
        edited: fc.constant(edited),
        names: fc.array(fc.stringMatching(/^[a-z]{1,6}$/), {
          minLength: edited.length,
          maxLength: edited.length,
        }),
        petFates: fc.array(
          fc.record({
            fate: fc.constantFrom('keep', 'rename', 'omit', 'delete', 'unrelate', 'move'),
            target: fc.nat(),
            markAtSource: fc.boolean(),
            isRenamed: fc.boolean(),
          }),
          { minLength: petCount, maxLength: petCount },
        ),
        newPets: fc.array(fc.array(fc.stringMatching(/^[a-z]{1,6}$/), { maxLength: 2 }), {
          minLength: edited.length,
          maxLength: edited.length,
        }),
        tagFates: fc.array(
          fc.array(
            fc.record({
              fate: fc.constantFrom('keep', 'omit', 'unrelate', 'add'),
              note: fc.option(fc.integer({ min: 0, max: 99 }), { nil: null }),
            }),
            { minLength: TAG_IDS.length, maxLength: TAG_IDS.length },
          ),
          { minLength: edited.length, maxLength: edited.length },
        ),
        petsLeftOut: fc.constantFrom('delete', 'noDelete', 'unrelate'),
        updatesPets: fc.boolean(),
        tagsLeftOut: fc.constantFrom('unrelate', 'noDelete'),
      }),
    );
}

function markerOptions(plan) {
  const options = { relate: ['pets', 'tags'] };
  const unrelate = [];
  const noDelete = [];

  (plan.petsLeftOut === 'unrelate'
    ? unrelate
    : plan.petsLeftOut === 'noDelete'
      ? noDelete
      : []
  ).push('pets');
  (plan.tagsLeftOut === 'unrelate' ? unrelate : noDelete).push('tags');

  if (unrelate.length > 0) options.unrelate = unrelate;
  if (noDelete.length > 0) options.noDelete = noDelete;
  if (!plan.updatesPets) options.noUpdate = ['pets'];
  return options;
}

// The fate of each pet, by id. A move to an owner that isn't edited, or to the
// pet's own owner, becomes `keep` (or `stay` for an owner that isn't edited).
function petPlans(plan, owners, pets) {
  const byName = new Map(pets.map((pet) => [pet.name, pet]));
  const plans = [];
  let i = 0;

  owners.forEach((owner, index) => {
    const edited = plan.edited.includes(index);

    for (const name of owner.pets) {
      const { fate, target, markAtSource, isRenamed } = plan.petFates[i++];
      const pet = byName.get(name);
      const targets = plan.edited.filter((it) => it !== index);
      let planned = edited ? fate : fate === 'move' ? 'move' : 'stay';
      let marker = null;

      // An edited owner marks a pet of another owner: the marker does nothing.
      if (!edited && (fate === 'delete' || fate === 'unrelate') && plan.edited.length > 0) {
        planned = 'foreign';
        marker = `#${fate}`;
      }

      if (planned === 'move' && targets.length === 0) {
        planned = edited ? 'keep' : 'stay';
      }

      plans.push({
        pet,
        owner: index,
        fate: planned,
        target:
          planned === 'move'
            ? targets[target % targets.length]
            : planned === 'foreign'
              ? plan.edited[target % plan.edited.length]
              : null,
        marker,
        markAtSource: planned === 'move' && edited && markAtSource,
        isRenamed: planned === 'rename' || (planned === 'move' && isRenamed),
      });
    }
  });

  return plans;
}

// The tags of an edited owner, by tag id: `keep`, `omit` and `unrelate` for
// the tags it has, `add` or nothing for the others.
function tagPlans(plan, slot, owner, joins) {
  const has = new Set(
    joins
      .filter((join) => join.ownerTenant === owner.tenant && join.ownerId === owner.id)
      .map((join) => join.tagId),
  );

  return TAG_IDS.map((id, i) => {
    const { fate, note } = plan.tagFates[slot][i];

    if (has.has(id)) {
      return { id, fate: fate === 'add' ? 'keep' : fate, note };
    }

    return { id, fate: fate === 'add' ? 'add' : 'none', note };
  });
}

function toMarkerUpsert(plan, owners, pets, joins) {
  const plans = petPlans(plan, owners, pets);

  return plan.edited.map((index, slot) => {
    const owner = owners[index];
    const ownPets = [];

    for (const it of plans) {
      if (it.owner === index) {
        if (it.fate === 'keep') ownPets.push({ id: it.pet.id, name: it.pet.name });
        if (it.fate === 'rename') ownPets.push({ id: it.pet.id, name: `${it.pet.name}+` });
        if (it.fate === 'delete') ownPets.push({ id: it.pet.id, '#delete': true });
        if (it.fate === 'unrelate') ownPets.push({ id: it.pet.id, '#unrelate': true });
        if (it.fate === 'move' && it.markAtSource)
          ownPets.push({ id: it.pet.id, '#unrelate': true });
      }

      if (it.fate === 'move' && it.target === index) {
        ownPets.push({ id: it.pet.id, ...(it.isRenamed ? { name: `${it.pet.name}+` } : {}) });
      }

      if (it.fate === 'foreign' && it.target === index) {
        ownPets.push({ id: it.pet.id, [it.marker]: true });
      }
    }

    for (const name of markerNewPets(plan, slot)) {
      ownPets.push({ name });
    }

    const tags = [];

    for (const tag of tagPlans(plan, slot, owner, joins)) {
      if (tag.fate === 'keep' || tag.fate === 'add') tags.push({ id: tag.id, note: tag.note });
      if (tag.fate === 'unrelate') tags.push({ id: tag.id, '#unrelate': true });
    }

    return {
      tenant: owner.tenant,
      id: owner.id,
      name: plan.names[slot],
      pets: ownPets,
      tags,
    };
  });
}

function markerNewPets(plan, slot) {
  return plan.newPets[slot].map((name, i) => `${name}-new-${plan.edited[slot]}-${i}`);
}

function expectedMarkerState(plan, owners, pets, joins) {
  const key = (owner) => [owner.tenant, owner.id];
  const expectedPets = [];

  for (const it of petPlans(plan, owners, pets)) {
    const owner = key(owners[it.owner]);
    const name = it.isRenamed && plan.updatesPets ? `${it.pet.name}+` : it.pet.name;

    switch (it.fate) {
      case 'stay':
      case 'foreign':
      case 'keep':
        expectedPets.push({ name: it.pet.name, owner });
        break;
      case 'rename':
        expectedPets.push({ name, owner });
        break;
      case 'omit':
        if (plan.petsLeftOut === 'noDelete') expectedPets.push({ name: it.pet.name, owner });
        if (plan.petsLeftOut === 'unrelate') expectedPets.push({ name: it.pet.name, owner: null });
        break;
      case 'unrelate':
        expectedPets.push({ name: it.pet.name, owner: null });
        break;
      case 'move':
        expectedPets.push({ name, owner: key(owners[it.target]) });
        break;
    }
  }

  plan.edited.forEach((index, slot) => {
    for (const name of markerNewPets(plan, slot)) {
      expectedPets.push({ name, owner: key(owners[index]) });
    }
  });

  const expectedJoins = [];

  owners.forEach((owner, index) => {
    const slot = plan.edited.indexOf(index);
    const own = joins.filter(
      (join) => join.ownerTenant === owner.tenant && join.ownerId === owner.id,
    );

    if (slot === -1) {
      for (const join of own)
        expectedJoins.push({ owner: key(owner), tagId: join.tagId, note: join.note });
      return;
    }

    for (const tag of tagPlans(plan, slot, owner, joins)) {
      const old = own.find((join) => join.tagId === tag.id);

      if (tag.fate === 'keep' || tag.fate === 'add') {
        expectedJoins.push({ owner: key(owner), tagId: tag.id, note: tag.note });
      } else if (tag.fate === 'omit' && plan.tagsLeftOut === 'noDelete') {
        expectedJoins.push({ owner: key(owner), tagId: tag.id, note: old.note });
      }
    }
  });

  return {
    owners: owners
      .map((owner, index) => {
        const slot = plan.edited.indexOf(index);
        return {
          owner: key(owner),
          name: slot === -1 ? owner.name : plan.names[slot],
          mentor: owner.mentor === null ? null : key(owners[owner.mentor]),
        };
      })
      .sort(byOwner),
    pets: expectedPets.sort(byName),
    joins: expectedJoins.sort(byJoin),
  };
}

// Every row of the owners, pets and join rows, in the form of
// `expectedMarkerState()`.
async function fetchRows(knex, t) {
  const owners = await knex(t.owner).select('tenant', 'id', 'name', 'mentorTenant', 'mentorId');
  const pets = await knex(t.pet).select('name', 'ownerTenant', 'ownerId');
  const joins = await knex(t.ownerTag).select('ownerTenant', 'ownerId', 'tagId', 'note');

  return {
    owners: owners
      .map((owner) => ({
        owner: [owner.tenant, owner.id],
        name: owner.name,
        mentor: owner.mentorId === null ? null : [owner.mentorTenant, owner.mentorId],
      }))
      .sort(byOwner),
    pets: pets
      .map((pet) => ({
        name: pet.name,
        owner: pet.ownerId === null ? null : [pet.ownerTenant, pet.ownerId],
      }))
      .sort(byName),
    joins: joins
      .map((join) => ({
        owner: [join.ownerTenant, join.ownerId],
        tagId: join.tagId,
        note: join.note,
      }))
      .sort(byJoin),
  };
}

function byOwner(a, b) {
  return a.owner[0] - b.owner[0] || a.owner[1] - b.owner[1];
}

function byJoin(a, b) {
  return byOwner(a, b) || a.tagId - b.tagId;
}

// The hooks variant.

// The columns that the hooks of the hooks variant set, and the state that
// compares them.
const HOOK_COLUMNS = {
  owner: (table) => {
    table.string('status');
    table.integer('createdAt').nullable();
    table.integer('updatedAt').nullable();
  },
  pet: (table) => {
    table.string('kind');
    table.integer('updatedAt').nullable();
  },
};

const HOOK_STATE = {
  ownerFields: ['status', 'createdAt', 'updatedAt'],
  petFields: ['kind', 'updatedAt'],
};

// What each hook was called for: the owners' `tenant:id` keys and the pets'
// names, and whether each update hook ran for a patch.
function hookCalls() {
  return {
    ownerInserts: [],
    ownerUpdates: [],
    ownerUpdatePatches: [],
    petInserts: [],
    petUpdates: [],
    petUpdatePatches: [],
  };
}

// The update hooks ran once for each node that changes, and not for the
// others, with `patch` set for patches and not for updates, and the insert
// hooks once for each new model.
function checkHookCalls(calls, { owners, before, edits, newOwner, patch }) {
  const changedOwners = edits.filter((edit) =>
    ownerChanges(
      before.find((it) => indexOf(owners, it) === edit.index),
      edit,
    ),
  );
  chai
    .expect(sorted(calls.ownerUpdates))
    .to.eql(sorted(changedOwners.map((edit) => ownerKey(owners[edit.index]))));
  chai
    .expect(sorted(calls.petUpdates))
    .to.eql(
      sorted(
        edits.flatMap((edit) =>
          edit.renamePets ? edit.keepPets.map((name) => petName(edit, name)) : [],
        ),
      ),
    );
  chai.expect(calls.ownerUpdatePatches).to.eql(calls.ownerUpdates.map(() => patch));
  chai.expect(calls.petUpdatePatches).to.eql(calls.petUpdates.map(() => patch));
  chai.expect(calls.ownerInserts).to.eql(newOwner ? [ownerKey(newOwner)] : []);
  chai
    .expect(sorted(calls.petInserts))
    .to.eql(
      sorted([
        ...edits.flatMap((edit) => hookNewPets(edit).map((pet) => pet.name)),
        ...(newOwner ? newOwner.pets : []),
      ]),
    );
}

// The base classes of the hooks variant, which record their calls in `calls`
// and stamp the times of `clock`.
function hookModels(calls, clock) {
  class HookOwner extends Model {
    $beforeInsert(context) {
      super.$beforeInsert(context);
      calls.ownerInserts.push(ownerKey(this));
      this.name = normalizeName(this.name);
      if (this.status === undefined) {
        this.status = 'new';
      }
      this.createdAt = clock.now;
    }

    async $beforeUpdate(opt, context) {
      await super.$beforeUpdate(opt, context);
      calls.ownerUpdates.push(ownerKey(this));
      calls.ownerUpdatePatches.push(!!opt.patch);
      if (this.name !== undefined) {
        this.name = normalizeName(this.name);
      }
      if (this.updatedAt === undefined) {
        this.updatedAt = clock.now;
      }
    }
  }

  class HookPet extends Model {
    static beforeInsert({ inputItems }) {
      for (const pet of inputItems) {
        calls.petInserts.push(pet.name);
        if (pet.kind === undefined) {
          pet.kind = 'dog';
        }
      }
    }

    static beforeUpdate({ inputItems, modelOptions }) {
      for (const pet of inputItems) {
        calls.petUpdates.push(pet.name);
        calls.petUpdatePatches.push(!!modelOptions.patch);
        pet.updatedAt = clock.now;
      }
    }
  }

  return { HookOwner, HookPet };
}

function normalizeName(name) {
  return name.trim().toLowerCase();
}

function ownerKey(owner) {
  return `${owner.tenant}:${owner.id}`;
}

// A name that normalizes to `name`.
function messyNameArbitrary(name) {
  return fc.constantFrom(name, name.toUpperCase(), ` ${name} `);
}

function rawNameArbitrary() {
  return fc.stringMatching(/^ ?[a-zA-Z]{1,6} ?$/);
}

function statusArbitrary() {
  return fc.option(fc.constantFrom('new', 'active', 'gone'), { nil: undefined, freq: 2 });
}

function kindArbitrary() {
  return fc.option(fc.constantFrom('cat', 'dog'), { nil: undefined, freq: 2 });
}

// The owners of `ownersArbitrary()`, and for each of them the name that the
// graph gives, which the hook normalizes to the owner's name, the status, if
// the graph gives one, and the kinds of the pets, where the graph gives them.
function hookOwnersArbitrary() {
  return ownersArbitrary().chain((owners) =>
    fc.tuple(
      fc.constant(owners),
      fc.tuple(
        ...owners.map((owner) =>
          fc.record({
            rawName: messyNameArbitrary(owner.name),
            status: statusArbitrary(),
            petKinds: fc.tuple(...owner.pets.map(() => kindArbitrary())),
          }),
        ),
      ),
    ),
  );
}

function toHookGraph(owners, extras) {
  return toGraph(owners).map((node, index) => {
    const extra = extras[index];

    return {
      ...node,
      name: extra.rawName,
      ...given({ status: extra.status }),
      pets: node.pets.map((pet, i) => ({ ...pet, ...given({ kind: extra.petKinds[i] }) })),
    };
  });
}

function expectedHookState(owners, extras) {
  const state = expectedState(owners);

  return state.map((owner) => {
    const index = indexOf(owners, owner);
    const extra = extras[index];

    return {
      ...owner,
      status: extra.status ?? 'new',
      createdAt: INSERT_STAMP,
      updatedAt: null,
      pets: owners[index].pets
        .map((name, i) => ({ name, kind: extra.petKinds[i] ?? 'dog', updatedAt: null }))
        .sort(byName),
    };
  });
}

// Edits like `editsArbitrary()`, where the graph may leave out the name, or
// give the current one, in the same or another case, and may give a status,
// an `updatedAt`, the kinds of the new pets, and a mentor to relate, as the
// `[tenant, id]` key of an owner that isn't edited.
function hookEditsArbitrary(owners) {
  return fc
    .uniqueArray(fc.nat({ max: owners.length - 1 }), { minLength: 1, maxLength: owners.length })
    .chain((indexes) =>
      fc.tuple(
        ...indexes.map((index) => {
          const { name } = owners[index];
          const mentors = owners
            .filter((_, i) => !indexes.includes(i))
            .map((owner) => [owner.tenant, owner.id]);

          return fc.record({
            index: fc.constant(index),
            name: fc.oneof(
              fc.constant(undefined),
              fc.constant(name),
              fc.constant(name.toUpperCase()),
              rawNameArbitrary(),
            ),
            status: statusArbitrary(),
            updatedAt: fc.option(fc.integer({ min: 1, max: 9 }), { nil: undefined, freq: 2 }),
            keepPets: fc.subarray(owners[index].pets),
            renamePets: fc.boolean(),
            newPets: fc.array(
              fc.record({ name: fc.stringMatching(/^[a-z]{1,6}$/), kind: kindArbitrary() }),
              { maxLength: 2 },
            ),
            tags: tagsArbitrary(),
            mentor:
              mentors.length === 0
                ? fc.constant(undefined)
                : fc.option(fc.constantFrom(...mentors), { nil: undefined, freq: 2 }),
          });
        }),
      ),
    );
}

// A new owner for upsertGraph() to insert, after the existing ones.
function newOwnerArbitrary(owners) {
  return fc.record({
    tenant: fc.constantFrom(1, 2),
    id: fc.constant(owners.length + 1),
    rawName: rawNameArbitrary(),
    status: statusArbitrary(),
    pets: fc
      .array(fc.stringMatching(/^[a-z]{1,6}$/), { maxLength: 2 })
      .map((names) => names.map((name, i) => `${name}-added-${i}`)),
  });
}

function hookNewPets(edit) {
  return edit.newPets.map((pet, i) => ({
    name: `${pet.name}-new-${edit.index}-${i}`,
    ...given({ kind: pet.kind }),
  }));
}

// The owner's own values that the edit gives.
function givenOwnerValues(edit) {
  return given({ name: edit.name, status: edit.status, updatedAt: edit.updatedAt });
}

// Whether upsertGraph() patches the owner: some value that the graph gives
// differs from the database, as compared before the hooks run (#2605), or the
// owner relates another mentor.
function ownerChanges(owner, edit) {
  return (
    Object.entries(givenOwnerValues(edit)).some(([key, value]) => value != owner[key]) ||
    (edit.mentor !== undefined && !sameKey(owner.mentor, edit.mentor))
  );
}

function sameKey(a, b) {
  return a !== null && a[0] === b[0] && a[1] === b[1];
}

function toHookUpsert(edit, owners, pets) {
  return {
    tenant: owners[edit.index].tenant,
    id: owners[edit.index].id,
    ...givenOwnerValues(edit),
    ...(edit.mentor === undefined
      ? {}
      : { mentor: { tenant: edit.mentor[0], id: edit.mentor[1] } }),
    pets: [...keptPets(edit, owners, pets), ...hookNewPets(edit)],
    tags: edit.tags.map((tag) => ({ id: tag.id, note: tag.note })),
  };
}

// With `update`, the changed nodes are updated, and the defaults of the
// schema replace the status and the pets' kinds that the graph leaves out.
function applyHookEdit(owner, edit, { update = false } = {}) {
  // A patched owner gets the values of the graph, which the hook normalizes,
  // and the hook stamps `updatedAt` unless the graph gives it (#2233).
  const patched = ownerChanges(owner, edit)
    ? {
        name: normalizeName(edit.name ?? owner.name),
        status: edit.status ?? (update ? 'new' : owner.status),
        updatedAt: edit.updatedAt ?? UPSERT_STAMP,
      }
    : {};

  // A renamed pet is patched, and stamped by the static hook. The graph
  // gives the kept pets no kind.
  const kept = edit.keepPets.map((name) => {
    const pet = owner.pets.find((it) => it.name === name);
    return edit.renamePets
      ? {
          ...pet,
          name: petName(edit, name),
          ...(update ? { kind: 'dog' } : {}),
          updatedAt: UPSERT_STAMP,
        }
      : pet;
  });
  const added = hookNewPets(edit).map((pet) => ({
    name: pet.name,
    kind: pet.kind ?? 'dog',
    updatedAt: null,
  }));

  return {
    ...owner,
    ...patched,
    mentor: edit.mentor ?? owner.mentor,
    pets: [...kept, ...added].sort(byName),
    tags: [...edit.tags].sort((a, b) => a.id - b.id),
  };
}

function toNewOwner(newOwner) {
  return {
    tenant: newOwner.tenant,
    id: newOwner.id,
    name: newOwner.rawName,
    ...given({ status: newOwner.status }),
    pets: newOwner.pets.map((name) => ({ name })),
  };
}

function expectedNewOwner(newOwner) {
  return {
    tenant: newOwner.tenant,
    id: newOwner.id,
    name: normalizeName(newOwner.rawName),
    status: newOwner.status ?? 'new',
    createdAt: UPSERT_STAMP,
    updatedAt: null,
    mentor: null,
    pets: newOwner.pets.map((name) => ({ name, kind: 'dog', updatedAt: null })).sort(byName),
    tags: [],
  };
}

// The properties of `values` that aren't undefined: the graphs leave out the
// values that they don't give.
function given(values) {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
}

function sorted(values) {
  return [...values].sort();
}

function byKey(a, b) {
  return a.tenant - b.tenant || a.id - b.id;
}

function byName(a, b) {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}
