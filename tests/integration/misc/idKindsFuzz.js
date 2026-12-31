const fc = require('fast-check');
const expect = require('expect.js');
const { Model, fn, raw } = require('../../../');

// Random graphs and batches of new rows with every kind of id that an app can give: none,
// null, 0, a number, a text, and SQL. The rows of a graph must be related to the right
// ones, and the models must have the ids of their rows. A plain insert on MySQL doesn't
// return the ids of every batch: its models must have no id then, and not a wrong one.
//
// QUERY_FUZZ_RUNS sets the number of runs (40 by default), and QUERY_FUZZ_SEED the seed. A
// failure prints the seed and the smallest case.
const SEED = Number(process.env.QUERY_FUZZ_SEED || 4040);
const RUNS = Number(process.env.QUERY_FUZZ_RUNS || 40);

const ITEMS = 'idk_items';
const NOTES = 'idk_notes';
const FRIENDS = 'idk_friends';

module.exports = (session) => {
  // The connections of the test sessions have NO_AUTO_VALUE_ON_ZERO in the sql_mode, and
  // most servers don't.
  const knex = session.isMySql()
    ? require('knex')({ ...session.opt.knexConfig, pool: { min: 0, max: 2 } })
    : session.knex;
  const UUID = session.isPostgres()
    ? 'gen_random_uuid()::text'
    : session.isMySql()
      ? 'uuid()'
      : 'lower(hex(randomblob(16)))';

  class Item extends Model {
    static tableName = ITEMS;
    static relationMappings = () => ({
      children: {
        relation: Model.HasManyRelation,
        modelClass: Item,
        join: { from: `${ITEMS}.id`, to: `${ITEMS}.parentId` },
      },
      boss: {
        relation: Model.BelongsToOneRelation,
        modelClass: Item,
        join: { from: `${ITEMS}.bossId`, to: `${ITEMS}.id` },
      },
      friends: {
        relation: Model.ManyToManyRelation,
        modelClass: Item,
        join: {
          from: `${ITEMS}.id`,
          through: { from: `${FRIENDS}.a`, to: `${FRIENDS}.b` },
          to: `${ITEMS}.id`,
        },
      },
      notes: {
        relation: Model.HasManyRelation,
        modelClass: Note,
        join: { from: `${ITEMS}.id`, to: `${NOTES}.itemId` },
      },
    });
  }

  class Note extends Model {
    static tableName = NOTES;
    static relationMappings = () => ({
      replies: {
        relation: Model.HasManyRelation,
        modelClass: Note,
        join: { from: `${NOTES}.id`, to: `${NOTES}.noteId` },
      },
    });
  }

  // The ids of the rows of a table by their kind, from a number that no other row has. The
  // database counts on from the largest id, so there is room for its ids after each.
  const ITEM_IDS = {
    none: () => ({}),
    number: (n) => ({ id: n * 1000 }),
    text: (n) => ({ id: String(n * 1000) }),
    sql: (n) => ({ id: raw(`${n * 1000} + 1`) }),
    // PostgreSQL rejects null for an id.
    ...(!session.isPostgres() && { null: () => ({ id: null }) }),
    ...(session.isMySql() && { zero: () => ({ id: 0 }), 'zero text': () => ({ id: '0' }) }),
  };
  const NOTE_IDS = {
    none: () => ({}),
    text: (n) => ({ id: `note ${n}` }),
    sql: () => ({ id: raw(UUID) }),
    ...(session.isMySql() && { fn: () => ({ id: fn.uuid() }) }),
  };

  const itemId = fc.constantFrom(...Object.keys(ITEM_IDS));
  const noteId = fc.constantFrom(...Object.keys(NOTE_IDS));
  const notes = fc.array(
    fc.record({ id: noteId, replies: fc.array(fc.record({ id: noteId }), { maxLength: 2 }) }),
    { maxLength: 2 },
  );
  const itemOf = (depth) =>
    depth === 0
      ? fc.record({ id: itemId })
      : fc.record({
          id: itemId,
          children: fc.array(itemOf(depth - 1), { maxLength: 3 }),
          friends: fc.array(itemOf(depth - 1), { maxLength: 2 }),
          boss: fc.option(itemOf(depth - 1)),
          notes,
        });

  let count = 1000;

  // The graph to insert for a random one, and the relations that its rows must have. Each
  // row has a name of its own.
  function toGraph(nodes, ids = ITEM_IDS, related = [], owner = null, relation = null) {
    return nodes.map(({ id, ...relations }) => {
      const n = ++count;
      const name = `${ids === ITEM_IDS ? 'item' : 'note'} ${n}`;
      const row = { ...ids[id](n), name };

      if (owner !== null) {
        related.push(`${owner} ${relation} ${name}`);
      }

      for (const [key, value] of Object.entries(relations)) {
        const list = value === null ? [] : [value].flat();
        const relatedIds = key === 'notes' || key === 'replies' ? NOTE_IDS : ITEM_IDS;
        const rows = toGraph(list, relatedIds, related, name, key);

        if (rows.length !== 0) {
          row[key] = key === 'boss' ? rows[0] : rows;
        }
      }

      return row;
    });
  }

  // The relations of the rows in the tables, as `toGraph()` writes them, and the ids of the
  // rows by their names.
  async function readTables() {
    const items = await knex(ITEMS);
    const notes = await knex(NOTES);
    const friends = await knex(FRIENDS);
    const itemNames = new Map(items.map((it) => [it.id, it.name]));
    const noteNames = new Map(notes.map((it) => [it.id, it.name]));
    const related = [];

    const relate = (owner, relation, name) => related.push(`${owner} ${relation} ${name}`);

    for (const { name, parentId, bossId } of items) {
      parentId !== null && relate(itemNames.get(parentId), 'children', name);
      bossId !== null && relate(name, 'boss', itemNames.get(bossId));
    }

    for (const { name, itemId, noteId } of notes) {
      itemId !== null && relate(itemNames.get(itemId), 'notes', name);
      noteId !== null && relate(noteNames.get(noteId), 'replies', name);
    }

    for (const { a, b } of friends) {
      relate(itemNames.get(a), 'friends', itemNames.get(b));
    }

    const ids = new Map([...items, ...notes].map((it) => [it.name, String(it.id)]));
    return { related: related.sort(), ids };
  }

  function modelsOf(graph) {
    const models = [];
    Model.traverse(graph, (model) => {
      models.push(model);
    });
    return models;
  }

  async function reset() {
    for (const table of [FRIENDS, NOTES, ITEMS]) {
      await knex(table).delete();
    }
  }

  describe('random kinds of ids', function () {
    this.timeout(300000);
    // MariaDB returns the rows of an insert, which knex asks for with the `mariadb` driver only.
    let returnsIds = false;

    before(async () => {
      if (session.isMySql()) {
        const [[{ version }]] = await knex.raw('select version() as version');
        returnsIds = knex.client.driverName === 'mariadb' && /mariadb/i.test(version);
      }

      for (const table of [FRIENDS, NOTES, ITEMS]) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable(ITEMS, (table) => {
        table.increments('id');
        table.string('name');
        table.integer('parentId');
        table.integer('bossId');
      });
      await knex.schema.createTable(NOTES, (table) => {
        table
          .string('id', 36)
          .primary()
          .defaultTo(knex.raw(`(${UUID})`));
        table.string('name');
        table.integer('itemId');
        table.string('noteId', 36);
      });
      await knex.schema.createTable(FRIENDS, (table) => {
        table.integer('a');
        table.integer('b');
      });
    });

    after(async () => {
      for (const table of [FRIENDS, NOTES, ITEMS]) {
        await knex.schema.dropTableIfExists(table);
      }

      if (knex !== session.knex) {
        await knex.destroy();
      }
    });

    const check = (arbitrary, property) =>
      fc.assert(fc.asyncProperty(arbitrary, property), { numRuns: RUNS, seed: SEED });

    const graphs = fc.array(itemOf(2), { minLength: 1, maxLength: 3 });

    async function expectGraph(models, related) {
      const tables = await readTables();
      expect(tables.related).to.eql([...related].sort());

      for (const model of modelsOf(models)) {
        expect(`${model.name}: ${model.id}`).to.equal(
          `${model.name}: ${tables.ids.get(model.name)}`,
        );
      }
    }

    it('insertGraph() should relate the rows and set their ids', () =>
      check(graphs, async (nodes) => {
        await reset();
        const related = [];
        const graph = toGraph(nodes, ITEM_IDS, related);

        await expectGraph(await Item.query(knex).insertGraph(graph), related);
      }));

    it('upsertGraph() with insertMissing should relate the new rows and set their ids', () =>
      check(graphs, async (nodes) => {
        await reset();
        const root = await Item.query(knex).insert({ name: 'root' });
        const related = [];
        const children = toGraph(nodes, ITEM_IDS, related, 'root', 'children');
        const { children: models } = await Item.query(knex).upsertGraph(
          { id: root.id, children },
          { insertMissing: true },
        );

        await expectGraph(models, related);
      }));

    it('insert() should set the ids that the database tells, and no others', () =>
      check(fc.array(itemId, { minLength: 1, maxLength: 5 }), async (kinds) => {
        await reset();
        const rows = toGraph(kinds.map((id) => ({ id })));
        const has = (...names) => kinds.some((kind) => names.includes(kind));
        // MySQL returns the first id that it gave to a row.
        const tellsZero =
          !has('sql') && kinds.filter((kind) => kind.startsWith('zero')).length === 1;
        const tellsAll =
          !session.isMySql() || returnsIds || rows.length === 1 || !has('number', 'text', 'sql');

        const models = await Item.query(knex)
          .insert(rows)
          .catch((err) => err);
        const { ids } = await readTables();

        if (models instanceof Error) {
          expect(models.message).to.contain('only some rows have an id');
          expect([tellsAll, has('none', 'null'), ids.size]).to.eql([false, true, 0]);
          return;
        }

        expect(ids.size).to.equal(rows.length);

        for (const [i, { id, name }] of models.entries()) {
          const isTold =
            tellsAll ||
            kinds[i] === 'number' ||
            kinds[i] === 'text' ||
            (kinds[i].startsWith('zero') && tellsZero);

          if (isTold) {
            expect(`${name}: ${id}`).to.equal(`${name}: ${ids.get(name)}`);
          } else {
            expect([undefined, null]).to.contain(id);
          }
        }
      }));

    it('insert() should set the ids that are UUIDs', () =>
      check(fc.array(noteId, { minLength: 1, maxLength: 5 }), async (kinds) => {
        await reset();
        const rows = toGraph(
          kinds.map((id) => ({ id })),
          NOTE_IDS,
        );
        const models = await Note.query(knex).insert(rows);
        const { ids } = await readTables();

        for (const { id, name } of models) {
          expect(`${name}: ${id}`).to.equal(`${name}: ${ids.get(name)}`);
        }
      }));
  });
};
