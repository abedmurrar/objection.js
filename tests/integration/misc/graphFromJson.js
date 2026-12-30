const expect = require('expect.js');
const { Model } = require('../../../');

// A graph that went to a client as JSON and came back has its dates as the JSON of
// a `Date`. `upsertGraph()` took each of them for a new value, and updated every
// row. MySQL and MariaDB reject such a text.
module.exports = (session) => {
  const { knex } = session;

  // SQLite has no dates, and returns what was written.
  if (session.isSqlite()) {
    return;
  }

  class Pet extends Model {
    static tableName = 'fromJsonPets';
  }

  class Owner extends Model {
    static tableName = 'fromJsonOwners';

    static relationMappings = () => ({
      pets: {
        relation: Model.HasManyRelation,
        modelClass: Pet,
        join: { from: 'fromJsonOwners.id', to: 'fromJsonPets.ownerId' },
      },
    });
  }

  const tables = [Pet.tableName, Owner.tableName];

  async function dropTables() {
    for (const table of tables) {
      await knex.schema.dropTableIfExists(table);
    }
  }

  describe('upsertGraph() with a graph from JSON', () => {
    before(async () => {
      await dropTables();

      for (const name of tables) {
        await knex.schema.createTable(name, (table) => {
          table.integer('id').primary();
          table.integer('ownerId');
          table.string('name');
          table.date('born');
          table.datetime('seenAt', { precision: 6 });
        });
      }
    });

    after(dropTables);

    const row = { name: 'old', born: '2026-01-02', seenAt: '2026-01-02 03:04:05.123456' };
    const seenAtText = knex.raw(
      session.isPostgres() ? '??::text as ??' : 'cast(?? as char) as ??',
      ['seenAt', 'seenAt'],
    );

    beforeEach(async () => {
      for (const table of tables) {
        await knex(table).delete();
      }

      await knex(Owner.tableName).insert({ id: 1, ...row });
      await knex(Pet.tableName).insert([1, 2, 3].map((id) => ({ id, ownerId: 1, ...row })));
    });

    async function graphFromJson() {
      const owner = await Owner.query(knex)
        .findById(1)
        .withGraphFetched('pets(byId)')
        .modifiers({
          byId: (query) => query.orderBy('id'),
        });

      return JSON.parse(JSON.stringify(owner));
    }

    async function updatesOf(graph) {
      const updates = [];
      const onQuery = ({ sql }) => sql.startsWith('update') && updates.push(sql);
      knex.on('query', onQuery);

      try {
        await Owner.query(knex).upsertGraph(graph);
      } finally {
        knex.removeListener('query', onQuery);
      }

      return updates;
    }

    it('should not update rows whose values are the same', async () => {
      expect(await updatesOf(await graphFromJson())).to.eql([]);
    });

    it('should update only the values that changed', async () => {
      const graph = await graphFromJson();
      graph.pets[1].name = 'new';

      const updates = await updatesOf(graph);
      expect(updates).to.have.length(1);
      expect(updates[0]).to.contain('name');
      expect(updates[0]).not.to.contain('born');
      expect(updates[0]).not.to.contain('seenAt');

      const rows = await knex(Pet.tableName).select('name', seenAtText).orderBy('id');
      expect(rows.map(({ name }) => name)).to.eql(['old', 'new', 'old']);

      // A `Date` has no microseconds, so writing it again would drop them.
      for (const { seenAt } of rows) {
        expect(seenAt).to.contain('05.123456');
      }
    });

    it('should update a date that changed', async () => {
      const graph = await graphFromJson();
      graph.pets[0].born = '2026-01-03';
      graph.pets[1].seenAt = '2026-01-02 03:04:06';

      expect(await updatesOf(graph)).to.have.length(2);
      expect((await knex(Pet.tableName).select(seenAtText).where('id', 2))[0].seenAt).to.contain(
        '03:04:06',
      );
    });
  });
};
