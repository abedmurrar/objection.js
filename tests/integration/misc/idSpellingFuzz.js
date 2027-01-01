const fc = require('fast-check');
const expect = require('expect.js');
const { Model } = require('../../../');

// `upsertGraph()` with ids that the database takes as equal to the stored ones
// although they are written in another way, like the UUIDs in upper case that iOS
// apps send. Each random graph is written twice, with its ids as they are stored
// and in a random mix of upper and lower case, or of numbers and strings,
// like `'1'` and `'01'`, for number ids. Both must do the same.
//
// ID_SPELLING_FUZZ_RUNS sets the number of runs (60 by default), and
// ID_SPELLING_FUZZ_SEED the seed.
const RUNS = Number(process.env.ID_SPELLING_FUZZ_RUNS || 60);
const SEED = Number(process.env.ID_SPELLING_FUZZ_SEED || 7373);

const uuid = (n) => `0000000${n}-abcd-4abc-8abc-abcdefabcdef`;
const UUID = /^0000000\d-/;
const plain = (id) => id.replaceAll('-', '');
// Everything in lower case, the numbers as strings, `01` as `1`, and the UUIDs without
// dashes.
const normalized = (value) =>
  JSON.parse(JSON.stringify(value).toLowerCase(), (_, item) => {
    if (typeof item === 'number' || /^\d+$/.test(item)) {
      return String(Number(item));
    }

    return UUID.test(item) ? plain(item) : item;
  });

const idArb = fc.integer({ min: 1, max: 3 }).map(uuid);
// The row 4 doesn't exist.
const NEW_ID = uuid(4);
const NEW_NUMBER_ID = 4;
const graphIdArb = fc.integer({ min: 1, max: 4 }).map(uuid);
const foreignKeyArb = fc.option(idArb, { nil: null });
const nameArb = fc.constantFrom('new', 'newer');

const rowsArb = (props) =>
  fc
    .array(fc.record(props), { minLength: 3, maxLength: 3 })
    .map((rows) => rows.map((row, i) => ({ id: uuid(i + 1), name: 'old', note: 'kept', ...row })));

const stateArb = fc.record({
  owners: rowsArb({ mentorId: foreignKeyArb }),
  pets: rowsArb({ ownerId: foreignKeyArb }),
  toys: rowsArb({ petId: foreignKeyArb }),
  tags: rowsArb({}),
  joins: fc.uniqueArray(fc.record({ ownerId: idArb, tagId: idArb }), {
    maxLength: 4,
    selector: (row) => `${row.ownerId} ${row.tagId}`,
  }),
});

const markerArb = fc.option(fc.constantFrom('#delete', '#unrelate'), { nil: null, freq: 5 });
const childArb = (props) =>
  fc
    .record(
      { id: graphIdArb, name: nameArb, marker: markerArb, ...props },
      { requiredKeys: ['id', 'marker'] },
    )
    .map(({ marker, id, ...rest }) => (marker === null ? { id, ...rest } : { id, [marker]: true }));
const childrenArb = (props) =>
  fc.uniqueArray(childArb(props), { maxLength: 3, selector: (child) => child.id });

const petsArb = childrenArb({ toys: childrenArb({}) });
const mentorArb = fc.option(
  fc.record({ id: graphIdArb, name: nameArb, pets: childrenArb({}) }, { requiredKeys: ['id'] }),
  { nil: null },
);
const graphArb = fc.uniqueArray(
  fc.record(
    { id: graphIdArb, name: nameArb, pets: petsArb, mentor: mentorArb, tags: childrenArb({}) },
    { requiredKeys: ['id'] },
  ),
  { minLength: 1, maxLength: 2, selector: (owner) => owner.id },
);

const optionsArb = fc.record(
  {
    relate: fc.boolean(),
    unrelate: fc.boolean(),
    insertMissing: fc.boolean(),
    noDelete: fc.boolean(),
  },
  { requiredKeys: [] },
);

// The spellings that the ids of a graph get, one after another.
const spellingsArb = fc.array(fc.constantFrom('lower', 'upper', 'mixed', 'plain'), {
  minLength: 1,
  maxLength: 12,
});

function respell(value, nextSpelling) {
  if (Array.isArray(value)) {
    return value.map((item) => respell(item, nextSpelling));
  }

  if (value === null || typeof value !== 'object') {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      key === 'id' ? spell(item, nextSpelling(item)) : respell(item, nextSpelling),
    ]),
  );
}

function spell(id, spelling) {
  if (typeof id === 'number') {
    if (spelling === 'lower') {
      return id;
    }

    return spelling === 'upper' ? String(id) : `0${id}`;
  }

  if (spelling === 'upper') {
    return id.toUpperCase();
  }

  if (spelling === 'plain') {
    return plain(id);
  }

  return spelling === 'mixed' ? id.replace('abcd', 'aBCd') : id;
}

// The number id of each UUID in `value`.
function withNumberIds(value) {
  return JSON.parse(JSON.stringify(value), (_, item) =>
    typeof item === 'string' && UUID.test(item) ? Number(item[7]) : item,
  );
}

module.exports = (session) => {
  const { knex } = session;
  // Whether the id columns have the type `uuid`, which takes a UUID without its dashes.
  let hasUuidType = false;

  class Toy extends Model {
    static tableName = 'idSpellingToys';
  }

  class Tag extends Model {
    static tableName = 'idSpellingTags';
  }

  class Pet extends Model {
    static tableName = 'idSpellingPets';

    static relationMappings = () => ({
      toys: {
        relation: Model.HasManyRelation,
        modelClass: Toy,
        join: { from: 'idSpellingPets.id', to: 'idSpellingToys.petId' },
      },
    });
  }

  class Owner extends Model {
    static tableName = 'idSpellingOwners';

    static relationMappings = () => ({
      mentor: {
        relation: Model.BelongsToOneRelation,
        modelClass: Owner,
        join: { from: 'idSpellingOwners.mentorId', to: 'idSpellingOwners.id' },
      },
      pets: {
        relation: Model.HasManyRelation,
        modelClass: Pet,
        join: { from: 'idSpellingOwners.id', to: 'idSpellingPets.ownerId' },
      },
      tags: {
        relation: Model.ManyToManyRelation,
        modelClass: Tag,
        join: {
          from: 'idSpellingOwners.id',
          through: { from: 'idSpellingJoins.ownerId', to: 'idSpellingJoins.tagId' },
          to: 'idSpellingTags.id',
        },
      },
    });
  }

  const tables = {
    joins: 'idSpellingJoins',
    tags: 'idSpellingTags',
    toys: 'idSpellingToys',
    pets: 'idSpellingPets',
    owners: 'idSpellingOwners',
  };

  async function dropTables() {
    for (const table of Object.values(tables)) {
      await knex.schema.dropTableIfExists(table);
    }
  }

  async function createTables({ numberIds = false } = {}) {
    await dropTables();

    if (session.isMySql()) {
      const { version } = await knex.first(knex.raw('version() as version'));
      const [major, minor] = version.split('.').map(Number);
      // MariaDB has it since 10.7.
      hasUuidType = /mariadb/i.test(version) && (major > 10 || (major === 10 && minor >= 7));
    } else {
      hasUuidType = session.isPostgres();
    }

    const idColumn = (table, name) => {
      if (numberIds) {
        return table.integer(name);
      }

      if (hasUuidType) {
        return table.specificType(name, 'uuid');
      }

      // SQLite compares text as it is unless it is told not to.
      return session.isSqlite()
        ? table.specificType(name, 'char(36) collate nocase')
        : table.string(name, 36);
    };
    const columns = {
      owners: ['mentorId'],
      pets: ['ownerId'],
      toys: ['petId'],
      tags: [],
    };

    for (const [name, foreignKeys] of Object.entries(columns)) {
      await knex.schema.createTable(tables[name], (table) => {
        idColumn(table, 'id').primary();
        table.string('name');
        table.string('note');
        foreignKeys.forEach((column) => idColumn(table, column));
      });
    }

    await knex.schema.createTable(tables.joins, (table) => {
      idColumn(table, 'ownerId');
      idColumn(table, 'tagId');
    });
  }

  async function writeState(state) {
    for (const [name, table] of Object.entries(tables)) {
      await knex(table).delete();

      if (state[name].length !== 0) {
        await knex(table).insert(state[name]);
      }
    }
  }

  // What the graph did, with all texts in lower case.
  async function upsert(state, graph, options) {
    await writeState(state);

    const outcome = {};

    try {
      outcome.result = await Owner.transaction(knex, (trx) =>
        Owner.query(trx).upsertGraph(structuredClone(graph), options),
      );
    } catch (err) {
      outcome.error = err.constructor.name;
    }

    for (const [name, table] of Object.entries(tables)) {
      const rows = normalized(await knex(table));
      outcome[name] = rows.map((row) => JSON.stringify(row)).sort();
    }

    return normalized(outcome);
  }

  describe('ids written in another way', () => {
    before(() => createTables());
    after(dropTables);

    const state = {
      owners: [
        { id: uuid(1), name: 'old', note: 'kept', mentorId: uuid(2) },
        { id: uuid(2), name: 'old', note: 'kept', mentorId: null },
      ],
      pets: [{ id: uuid(1), name: 'old', note: 'kept', ownerId: uuid(1) }],
      toys: [],
      tags: [{ id: uuid(1), name: 'old', note: 'kept' }],
      joins: [{ ownerId: uuid(1), tagId: uuid(1) }],
    };
    const upper = (n) => uuid(n).toUpperCase();
    const withoutDashes = (n) => plain(uuid(n));

    beforeEach(() => writeState(state));

    const cases = [
      {},
      { relate: true },
      { insertMissing: true },
      { relate: true, unrelate: true, insertMissing: true },
    ].flatMap((options) => [
      [options, 'in upper case', upper],
      [options, 'without dashes', withoutDashes],
    ]);

    for (const [options, name, spelled] of cases) {
      it(`upsertGraph() should update the rows with ids ${name} and ${JSON.stringify(options)}`, async function () {
        if (spelled === withoutDashes && !hasUuidType) {
          this.skip();
        }

        const owner = await Owner.query(knex).upsertGraph(
          {
            id: spelled(1),
            name: 'new',
            pets: [{ id: spelled(1), name: 'new' }],
            mentor: { id: spelled(2), name: 'new' },
            tags: [{ id: spelled(1), name: 'new' }],
          },
          options,
        );

        // The models have the ids as they are stored.
        expect(owner.id).to.equal(uuid(1));
        expect(owner.pets[0].id).to.equal(uuid(1));
        expect(owner.mentor.id).to.equal(uuid(2));

        expect(await knex(tables.owners).orderBy('id')).to.eql([
          { id: uuid(1), name: 'new', note: 'kept', mentorId: uuid(2) },
          { id: uuid(2), name: 'new', note: 'kept', mentorId: null },
        ]);
        expect(await knex(tables.pets)).to.eql([
          { id: uuid(1), name: 'new', note: 'kept', ownerId: uuid(1) },
        ]);
        expect(await knex(tables.tags)).to.eql([{ id: uuid(1), name: 'new', note: 'kept' }]);
        expect(await knex(tables.joins)).to.eql([{ ownerId: uuid(1), tagId: uuid(1) }]);
      });
    }

    it('a nested graph should keep a row that another place relates', async () => {
      await knex(tables.pets).update({ ownerId: null });

      // The mentor is the owner itself, whose pets leave out the pet that the owner gets.
      await Owner.query(knex).upsertGraph(
        { id: uuid(1), pets: [{ id: upper(1) }], mentor: { id: upper(1), pets: [] } },
        { relate: true },
      );

      expect(await knex(tables.pets)).to.eql([
        { id: uuid(1), name: 'old', note: 'kept', ownerId: uuid(1) },
      ]);
    });

    it('#unrelate should unrelate the row and not delete it', async () => {
      await Owner.query(knex).upsertGraph({
        id: uuid(1),
        pets: [{ id: upper(1), '#unrelate': true }],
      });

      expect(await knex(tables.pets)).to.eql([
        { id: uuid(1), name: 'old', note: 'kept', ownerId: null },
      ]);
    });

    it('should not ask the database about ids that are written as they are stored', async () => {
      const queries = [];
      const onQuery = (query) => queries.push(query.sql);
      knex.on('query', onQuery);

      try {
        await Owner.query(knex).upsertGraph(
          { id: uuid(1), pets: [{ id: uuid(1), name: 'new' }, { id: uuid(3) }] },
          { insertMissing: true },
        );
        expect(queries.filter((sql) => sql.includes('exists'))).to.eql([]);
      } finally {
        knex.removeListener('query', onQuery);
      }
    });
  });

  describe('random ids written in another way', function () {
    this.timeout(120000);

    before(() => createTables());
    after(dropTables);

    // One spelling per id, or one per place. A new id has one spelling: the
    // database rejects a graph that inserts it in two, with a unique violation.
    for (const perPlace of [false, true]) {
      it(`upsertGraph() does what it does with the stored ids, ${
        perPlace ? 'a spelling per place' : 'a spelling per id'
      }`, async () => {
        await fc.assert(
          fc.asyncProperty(
            stateArb,
            graphArb,
            optionsArb,
            spellingsArb,
            async (state, graph, options, spellings) => {
              let place = 0;
              const respelled = respell(graph, (id) => {
                const index = perPlace && id !== NEW_ID ? place++ : Number(id[7]);
                const spelling = spellings[index % spellings.length];
                return spelling === 'plain' && !hasUuidType ? 'upper' : spelling;
              });

              expect(await upsert(state, respelled, options)).to.eql(
                await upsert(state, graph, options),
              );
            },
          ),
          { numRuns: RUNS, seed: SEED },
        );
      });
    }
  });

  describe('random number ids given as numbers and strings', function () {
    this.timeout(120000);

    before(() => createTables({ numberIds: true }));
    after(dropTables);

    it('upsertGraph() does what it does with numbers', async () => {
      await fc.assert(
        fc.asyncProperty(
          stateArb.map(withNumberIds),
          graphArb.map(withNumberIds),
          optionsArb,
          spellingsArb,
          async (state, graph, options, spellings) => {
            let place = 0;
            const respelled = respell(graph, (id) =>
              id === NEW_NUMBER_ID ? 'upper' : spellings[place++ % spellings.length],
            );

            expect(await upsert(state, respelled, options)).to.eql(
              await upsert(state, graph, options),
            );
          },
        ),
        { numRuns: RUNS, seed: SEED },
      );
    });
  });
};
