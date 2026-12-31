const expect = require('expect.js');
const { Model } = require('../../../');

// A text of 100 KB, which the JSON body of a request can have, must not keep the process
// busy: a regular expression that searches it from each of its characters takes seconds.
const LENGTH = 100000;
const MAX_MS = 2000;

module.exports = (session) => {
  const { knex } = session;

  class Page extends Model {
    static tableName = 'longTextPages';
  }

  class Day extends Model {
    static tableName = 'longTextDays';
    static idColumn = ['siteId', 'day'];
  }

  class Site extends Model {
    static tableName = 'longTextSites';
    static relationMappings = {
      pages: {
        relation: Model.HasManyRelation,
        modelClass: Page,
        join: { from: 'longTextSites.id', to: 'longTextPages.siteId' },
      },
      days: {
        relation: Model.HasManyRelation,
        modelClass: Day,
        join: { from: 'longTextSites.id', to: 'longTextDays.siteId' },
      },
    };
  }

  describe('long texts', () => {
    const tables = ['longTextDays', 'longTextPages', 'longTextSites'];

    async function dropTables() {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }
    }

    before(async () => {
      await dropTables();
      await knex.schema.createTable('longTextSites', (table) => {
        table.increments('id');
        table.text('name', 'mediumtext');
        table.integer('views').defaultTo(0);
      });
      await knex.schema.createTable('longTextPages', (table) => {
        table.string('id', 50).primary();
        table.integer('siteId');
        table.text('name', 'mediumtext');
      });
      await knex.schema.createTable('longTextDays', (table) => {
        table.integer('siteId');
        table.date('day');
        table.integer('views');
        table.primary(['siteId', 'day']);
      });
    });

    after(dropTables);

    beforeEach(async () => {
      for (const table of tables) {
        await knex(table).delete();
      }

      await knex('longTextSites').insert({ id: 1001, name: 'a' });
      await knex('longTextPages').insert({ id: 'a', siteId: 1001, name: 'a' });
      await knex('longTextDays').insert({ siteId: 1001, day: '2026-01-02', views: 1 });
    });

    // Whether the query succeeds or not depends on the database.
    async function expectFast(run) {
      const start = performance.now();
      await Promise.resolve()
        .then(run)
        .catch(() => {});
      expect(performance.now() - start).to.be.lessThan(MAX_MS);
    }

    const spaces = `${' '.repeat(LENGTH)}x`;
    const times = `2026-01-02 (${'00:00 '.repeat(LENGTH / 6)})`;

    it('an id with spaces in upsertGraph()', () =>
      expectFast(() => Site.query(knex).upsertGraph({ id: 1001, pages: [{ id: spaces }] })));

    it('an id with spaces in patchMany()', () =>
      expectFast(() =>
        Page.query(knex).patchMany([
          { id: spaces, name: 'b' },
          { id: 'A', name: 'c' },
        ]),
      ));

    it('a date with many times in upsertGraph()', () =>
      expectFast(() =>
        Site.query(knex).upsertGraph({ id: 1001, days: [{ siteId: 1001, day: times, views: 2 }] }),
      ));

    it('the start of many references in insertGraph()', async () => {
      const name = '#ref{'.repeat(LENGTH / 5);
      await expectFast(() => Site.query(knex).insertGraph({ name }));

      const [site] = await Site.query(knex).whereNot('id', 1001);
      expect(site.name).to.equal(name);
    });

    it('a number with many digits in increment()', async () => {
      await expectFast(() =>
        Site.query(knex)
          .increment('views', `${'1'.repeat(LENGTH)}x`)
          .where('id', 1001),
      );
      expect((await Site.query(knex).findById(1001)).views).to.equal(0);
    });

    it('a name with spaces in select() and from()', async function () {
      // knex's own search in the names of postgres is slow.
      if (session.isPostgres()) {
        this.skip();
      }

      await expectFast(() => Site.query(knex).select(`id${spaces}`));
      await expectFast(() => Site.query(knex).from(`longTextSites${spaces}`));
    });
  });
};
