const expect = require('expect.js');
const { Model } = require('../../../');

const OWNERS = 'fw_owners';
const ITEMS = 'fw_items';
const SLOTS = 'fw_slots';
const TAGS = 'fw_tags';
const OWNER_TAGS = 'fw_owner_tags';
const LOG = 'fw_log';
// Ids that the inserts without one don't reach.
const IDS = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => 1000 + i);
const OWNER_ID = IDS[0];
const TABLES = [OWNERS, ITEMS, SLOTS, TAGS, OWNER_TAGS, LOG];

// When a part of a query fails, like the hook of one model, the others may still run.
// They have to finish before the query rejects: the caller may go on with its
// transaction, or run it again, and nothing of the failed query may run next to that.
module.exports = (session) => {
  const { knex } = session;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  describe('what still runs when a query fails', () => {
    // The hooks and queries that run now, and how many started.
    let running;
    let started;
    // The hook that the case uses.
    let hookOf;

    // Fails for the rows named `fails`, a little after the others started. The others
    // take longer, and then run a query.
    const hook = async (name, model, context) => {
      if (name !== hookOf) {
        return;
      }

      running += 1;
      started += 1;

      try {
        if (model.name === 'fails') {
          await sleep(5);
          throw new Error('the hook failed');
        }

        await sleep(30);
        await Log.query(context.transaction).insert({ name });
      } finally {
        running -= 1;
      }
    };

    class Log extends Model {
      static tableName = LOG;
    }

    class Base extends Model {
      $beforeInsert(context) {
        return hook('$beforeInsert', this, context);
      }

      $afterInsert(context) {
        return hook('$afterInsert', this, context);
      }

      $beforeUpdate(opt, context) {
        return hook('$beforeUpdate', this, context);
      }

      $afterUpdate(opt, context) {
        return hook('$afterUpdate', this, context);
      }

      $afterFind(context) {
        return hook('$afterFind', this, context);
      }
    }

    class Item extends Base {
      static tableName = ITEMS;
    }

    class Slot extends Base {
      static tableName = SLOTS;
    }

    class Tag extends Base {
      static tableName = TAGS;
    }

    class Owner extends Base {
      static tableName = OWNERS;
      static relationMappings = {
        items: {
          relation: Model.HasManyRelation,
          modelClass: Item,
          beforeInsert: (model, context) => hook('relation', model, context),
          join: { from: `${OWNERS}.id`, to: `${ITEMS}.ownerId` },
        },
        slot: {
          relation: Model.HasOneRelation,
          modelClass: Slot,
          join: { from: `${OWNERS}.id`, to: `${SLOTS}.ownerId` },
        },
        tags: {
          relation: Model.ManyToManyRelation,
          modelClass: Tag,
          join: {
            from: `${OWNERS}.id`,
            through: {
              from: `${OWNER_TAGS}.ownerId`,
              to: `${OWNER_TAGS}.tagId`,
              extra: { note: `${OWNER_TAGS}.name` },
              beforeInsert: (model, context) => hook('through', model, context),
            },
            to: `${TAGS}.id`,
          },
        },
      };
    }

    const drop = async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    const onQuery = () => {
      running += 1;
      started += 1;
    };
    const onEnd = () => {
      running -= 1;
    };

    before(async () => {
      await drop();

      for (const name of [OWNERS, ITEMS, SLOTS, TAGS, LOG]) {
        await knex.schema.createTable(name, (table) => {
          table.increments('id');
          table.string('name');
          table.integer('ownerId');
        });
      }

      await knex.schema.createTable(OWNER_TAGS, (table) => {
        table.integer('ownerId');
        table.integer('tagId');
        table.string('name');
      });
    });

    after(drop);

    beforeEach(async () => {
      for (const table of TABLES) {
        await knex(table).delete();
      }

      const rows = IDS.map((id) => ({ id, name: `row ${id}`, ownerId: OWNER_ID }));

      await knex(OWNERS).insert(rows);
      await knex(ITEMS).insert(rows);
      await knex(TAGS).insert(rows);
      await knex(SLOTS).insert([{ id: OWNER_ID, name: 'slot', ownerId: OWNER_ID }]);
    });

    const names = ['fails', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const rows = names.map((name, i) => ({ id: IDS[i], name }));
    const newRows = names.slice(0, 3).map((name) => ({ name }));

    const CASES = {
      'insert(), $beforeInsert()': ['$beforeInsert', (db) => Tag.query(db).insert(newRows)],
      'insert(), $afterInsert()': ['$afterInsert', (db) => Tag.query(db).insert(newRows)],
      'patchMany(), $beforeUpdate()': ['$beforeUpdate', (db) => Item.query(db).patchMany(rows)],
      'patchMany(), $afterUpdate()': ['$afterUpdate', (db) => Item.query(db).patchMany(rows)],
      'a find, $afterFind()': [
        '$afterFind',
        async (db) => {
          await db(ITEMS).where('id', OWNER_ID).update({ name: 'fails' });
          await Item.query(db);
        },
      ],
      'a find with a graph, $afterFind()': [
        '$afterFind',
        async (db) => {
          await db(ITEMS).where('id', OWNER_ID).update({ name: 'fails' });
          await Owner.query(db).findById(OWNER_ID).withGraphFetched('[items, slot]');
        },
      ],
      'a joined graph, $afterFind()': [
        '$afterFind',
        async (db) => {
          await db(ITEMS).where('id', OWNER_ID).update({ name: 'fails' });
          await Owner.query(db).findById(OWNER_ID).withGraphJoined('[items, slot]');
        },
      ],
      'insertGraph(), $beforeInsert()': [
        '$beforeInsert',
        (db) => Owner.query(db).insertGraph({ name: 'x', items: newRows, slot: { name: 's' } }),
      ],
      'insertGraph(), $afterInsert()': [
        '$afterInsert',
        (db) => Owner.query(db).insertGraph({ name: 'x', items: newRows, slot: { name: 's' } }),
      ],
      'insertGraph(), beforeInsert() of a relation': [
        'relation',
        (db) => Owner.query(db).insertGraph({ name: 'x', items: newRows }),
      ],
      'insertGraph(), beforeInsert() of a join table': [
        'through',
        (db) =>
          Owner.query(db).insertGraph({
            name: 'x',
            tags: newRows.map(({ name }) => ({ name: 'tag', note: name })),
          }),
      ],
      'upsertGraph(), $beforeUpdate() of a has-many row': [
        '$beforeUpdate',
        (db) =>
          Owner.query(db).upsertGraph({
            id: OWNER_ID,
            name: 'x',
            items: rows,
            slot: { id: OWNER_ID, name: 's' },
          }),
      ],
      'upsertGraph(), $beforeUpdate() of a has-one row': [
        '$beforeUpdate',
        (db) =>
          Owner.query(db).upsertGraph({
            id: OWNER_ID,
            name: 'x',
            items: rows.map((row) => ({ ...row, name: `new ${row.id}` })),
            slot: { id: OWNER_ID, name: 'fails' },
          }),
      ],
      'traverseAsync()': [
        'traverse',
        (db) =>
          Model.traverseAsync(
            rows.map((row) => Item.fromJson(row)),
            (model) => hook('traverse', model, { transaction: db }),
          ),
      ],
    };

    const shouldBeOver = async (write) => {
      running = 0;
      started = 0;

      knex.on('query', onQuery);
      knex.on('query-response', onEnd);
      knex.on('query-error', onEnd);

      try {
        const error = await write().then(
          () => null,
          (err) => err,
        );
        const state = { running, started };

        await sleep(100);

        expect(error?.message).to.equal('the hook failed');
        expect({ running: state.running, startedLater: started - state.started }).to.eql({
          running: 0,
          startedLater: 0,
        });
      } finally {
        knex.removeListener('query', onQuery);
        knex.removeListener('query-response', onEnd);
        knex.removeListener('query-error', onEnd);
      }
    };

    for (const [name, [usedHook, write]] of Object.entries(CASES)) {
      it(`nothing, after ${name}`, async () => {
        hookOf = usedHook;
        await shouldBeOver(() => write(knex));
      });

      it(`nothing, after ${name} in a transaction that goes on`, async () => {
        hookOf = usedHook;

        await knex.transaction(async (trx) => {
          await shouldBeOver(() => write(trx));
        });
      });
    }
  });
};
