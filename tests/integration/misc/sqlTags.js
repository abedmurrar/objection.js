const expect = require('expect.js');
const { Model, withSqlTags } = require('../../../');

// `sqlTags()` and `withSqlTags()` add key-value pairs to the SQL of queries, as
// a comment in the sqlcommenter format, for slow query logs and monitoring.
module.exports = (session) => {
  describe('sqlTags() and withSqlTags()', () => {
    const knex = session.knex;

    class Pet extends Model {
      static tableName = 'sqt_pet';
    }

    class Owner extends Model {
      static tableName = 'sqt_owner';

      static relationMappings = () => ({
        pets: {
          relation: Model.HasManyRelation,
          modelClass: Pet,
          join: { from: 'sqt_owner.id', to: 'sqt_pet.ownerId' },
        },
      });
    }

    // The SQL cache, and on MySQL and MariaDB the prepared statements that it
    // runs again: the comment is added after both.
    class CachedOwner extends Owner {
      static useSqlCache = true;
      static usePreparedStatements = true;
    }

    let queries = [];
    const onQuery = (query) => queries.push(query.sql);

    // The SQL that ran on the tables of these tests, without the queries of
    // transactions and the query that finds the JSON functions of MariaDB.
    const statements = () => queries.filter((sql) => sql.includes('sqt_'));

    before(async () => {
      Owner.knex(knex);
      Pet.knex(knex);

      await knex.schema.dropTableIfExists('sqt_pet');
      await knex.schema.dropTableIfExists('sqt_owner');
      await knex.schema.createTable('sqt_owner', (table) => {
        table.integer('id').primary();
        table.string('name');
      });
      await knex.schema.createTable('sqt_pet', (table) => {
        table.integer('id').primary();
        table.integer('ownerId');
        table.string('name');
      });

      knex.on('query', onQuery);
    });

    beforeEach(async () => {
      await knex('sqt_pet').delete();
      await knex('sqt_owner').delete();
      await knex('sqt_owner').insert([
        { id: 1, name: 'Mia' },
        { id: 2, name: 'Leo' },
      ]);
      await knex('sqt_pet').insert([{ id: 1, ownerId: 1, name: 'Rex' }]);
      queries = [];
    });

    after(async () => {
      knex.off('query', onQuery);
      await knex.schema.dropTableIfExists('sqt_pet');
      await knex.schema.dropTableIfExists('sqt_owner');
    });

    it('adds the tags to the end of the SQL, sorted and encoded', async () => {
      const owners = await Owner.query()
        .sqlTags({ route: '/owners/:id', action: 'list' })
        .where('name', 'Mia');

      expect(owners.map((owner) => owner.name)).to.eql(['Mia']);
      expect(statements()).to.have.length(1);
      expect(statements()[0]).to.match(/ \/\*action='list',route='%2Fowners%2F%3Aid'\*\/$/);
    });

    it('merges the tags of several calls, and leaves out null and undefined ones', async () => {
      await Owner.query()
        .sqlTags({ action: 'list', page: 2, admin: false, user: null })
        .sqlTags({ action: 'search', team: undefined });

      expect(statements()[0]).to.match(/ \/\*action='search',admin='false',page='2'\*\/$/);

      queries = [];
      await Owner.query().sqlTags({}).sqlTags({ user: null });
      expect(statements()[0]).not.to.contain('/*');
    });

    it('adds the tags to the queries that a query starts', async () => {
      const owners = await Owner.query()
        .withGraphFetched('pets')
        .orderBy('id')
        .sqlTags({ action: 'graph' });
      expect(owners[0].pets.map((pet) => pet.name)).to.eql(['Rex']);

      await Owner.query().sqlTags({ action: 'page' }).page(0, 1);
      await Owner.query()
        .sqlTags({ action: 'insert' })
        .insertGraph({
          id: 3,
          name: 'Ada',
          pets: [{ id: 2, name: 'Tom' }],
        });

      const all = statements();
      expect(all.length).to.be.greaterThan(5);

      for (const sql of all) {
        expect(sql).to.match(/ \/\*action='(graph|page|insert)'\*\/$/);
      }
    });

    it('tags a stream', async () => {
      const names = [];

      for await (const owner of Owner.query()
        .orderBy('id')
        .sqlTags({ action: 'export' })
        .stream()) {
        names.push(owner.name);
      }

      expect(names).to.eql(['Mia', 'Leo']);
      expect(statements()[0]).to.match(/ \/\*action='export'\*\/$/);
    });

    it('encodes the tags so that they can only be a comment', async () => {
      const owners = await Owner.query().where('name', 'Mia').sqlTags({
        // A comment that ends early, a comment that MySQL runs, an optimizer
        // hint, a placeholder, quotes and a new line.
        '!x': '*/ delete from sqt_owner; /*',
        'M!': '1',
        '+': 'NO_ICP(sqt_owner)',
        "it's": '? "quoted"\n',
      });

      expect(owners.map((owner) => owner.name)).to.eql(['Mia']);
      expect(statements()[0]).to.match(
        / \/\*%21x='%2A%2F%20delete%20from%20sqt_owner%3B%20%2F%2A',%2B='NO_ICP%28sqt_owner%29',M%21='1',it%27s='%3F%20%22quoted%22%0A'\*\/$/,
      );
      const { count } = await knex('sqt_owner').count('* as count').first();
      expect(Number(count)).to.equal(2);
    });

    it('throws for tags that are not an object of strings, numbers or booleans', () => {
      for (const tags of [null, 'route', ['a']]) {
        expect(() => Owner.query().sqlTags(tags)).to.throwError(/sqlTags\(\) expects an object/);
      }

      expect(() => Owner.query().sqlTags({ user: { id: 1 } })).to.throwError(
        /sqlTags\(\) expects a string, a number or a boolean for the tag user, got object/,
      );
      expect(() => withSqlTags('route', () => {})).to.throwError(/withSqlTags\(\) expects/);
      expect(() => withSqlTags({ route: '/' })).to.throwError(/withSqlTags\(\) expects a function/);
    });

    it('tags every query that withSqlTags() runs, also after awaits and timers', async () => {
      const result = await withSqlTags({ route: '/owners', framework: 'express' }, async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        await Owner.query().findById(1);

        // Nested tags stay with the outer ones, and sqlTags() wins.
        await withSqlTags({ route: '/inner' }, () =>
          Owner.query().sqlTags({ action: 'count' }).resultSize(),
        );

        await Owner.transaction(async (trx) => {
          await Owner.query(trx).patch({ name: 'Ann' }).where('id', 2);
        });

        return 'done';
      });

      expect(result).to.equal('done');

      // After withSqlTags(), queries have no tags.
      await Owner.query().findById(1);

      const [find, count, patch, after] = statements();
      expect(find).to.match(/ \/\*framework='express',route='%2Fowners'\*\/$/);
      expect(count).to.match(/ \/\*action='count',framework='express',route='%2Finner'\*\/$/);
      expect(patch).to.match(/^update .+ \/\*framework='express',route='%2Fowners'\*\/$/);
      expect(after).not.to.contain('/*');
    });

    it('runs a query that the function of withSqlTags() returns with the tags', async () => {
      const owners = withSqlTags({ job: 'report' }, () => Owner.query().orderBy('id'));
      expect(owners).to.be.a(Promise);
      expect((await owners).map((owner) => owner.name)).to.eql(['Mia', 'Leo']);

      expect(withSqlTags({ job: 'report' }, () => 42)).to.equal(42);
      expect(statements()[0]).to.match(/ \/\*job='report'\*\/$/);
    });

    it('keeps the tags of requests that run at the same time apart', async () => {
      const request = (route, delay) =>
        withSqlTags({ route }, async () => {
          await new Promise((resolve) => setTimeout(resolve, delay));
          await Owner.query().findById(1);
          await new Promise((resolve) => setTimeout(resolve, delay));
          await Owner.query().findById(2);
        });

      await Promise.all([request('a', 10), request('b', 1), request('c', 5)]);

      const routes = statements().map((sql) => sql.match(/route='(\w)'/)[1]);
      expect(routes.sort()).to.eql(['a', 'a', 'b', 'b', 'c', 'c']);
    });

    it('tags the queries that the SQL cache runs', async () => {
      CachedOwner.knex(knex);

      for (const action of ['first', 'second', 'third']) {
        const owner = await CachedOwner.query().findById(1).sqlTags({ action });
        expect(owner.name).to.equal('Mia');
      }

      expect(statements()).to.have.length(3);
      expect(statements()[2]).to.match(/ \/\*action='third'\*\/$/);
      expect(statements()[0].replace(/\/\*.*$/, '')).to.equal(
        statements()[2].replace(/\/\*.*$/, ''),
      );
    });
  });
};
