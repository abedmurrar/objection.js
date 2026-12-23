const expect = require('expect.js');
const { KnexTimeoutError } = require('knex');

// `timeout()` and `options()` reach every query that a query starts.
module.exports = (session) => {
  const { Model1, Model2 } = session.models;

  // Options that the drivers ignore.
  const OPTIONS = { objectionTest: 1 };

  // The timeout and the options of each query that `run()` sends.
  async function settingsOf(run) {
    const queries = [];
    const onQuery = (query) => {
      queries.push({
        sql: query.sql.slice(0, 40),
        timeout: query.timeout,
        cancel: !!query.cancelOnTimeout,
        options: query.options,
      });
    };

    session.knex.on('query', onQuery);

    try {
      await run();
    } finally {
      session.knex.off('query', onQuery);
    }

    return queries;
  }

  async function expectSettingsOnEveryQuery(minQueries, run) {
    const queries = await settingsOf(() => run((query) => query.timeout(5000).options(OPTIONS)));

    expect(queries.length).to.be.greaterThan(minQueries - 1);

    for (const query of queries) {
      expect(query).to.eql({ sql: query.sql, timeout: 5000, cancel: false, options: OPTIONS });
    }
  }

  describe('timeout() and options() reach the queries a query starts', () => {
    beforeEach(() => {
      return session.populate([
        {
          id: 1,
          model1Prop1: 'hello 1',
          model1Relation2: [
            {
              idCol: 1,
              model2Prop1: 'hejsan 1',
              model2Relation1: [{ id: 3, model1Prop1: 'hello 3' }],
            },
          ],
        },
        { id: 2, model1Prop1: 'hello 2' },
      ]);
    });

    it('insertGraph()', () => {
      return expectSettingsOnEveryQuery(2, (settings) =>
        settings(Model1.query()).insertGraph({
          model1Prop1: 'new',
          model1Relation2: [{ model2Prop1: 'new child' }],
        }),
      );
    });

    it('upsertGraph()', () => {
      return expectSettingsOnEveryQuery(3, (settings) =>
        settings(Model1.query()).upsertGraph({
          id: 1,
          model1Prop1: 'changed',
          model1Relation2: [{ model2Prop1: 'new child' }],
        }),
      );
    });

    it('withGraphFetched(), to the relations of the relations', () => {
      return expectSettingsOnEveryQuery(3, (settings) =>
        settings(Model1.query()).withGraphFetched('model1Relation2.model2Relation1'),
      );
    });

    it('the fetch of insertAndFetch()', () => {
      return expectSettingsOnEveryQuery(2, (settings) =>
        settings(Model1.query()).insertAndFetch({ model1Prop1: 'new' }),
      );
    });

    it('the fetch of patchAndFetchById()', () => {
      return expectSettingsOnEveryQuery(2, (settings) =>
        settings(Model1.query()).patchAndFetchById(1, { model1Prop1: 'changed' }),
      );
    });

    it('the count of page()', () => {
      return expectSettingsOnEveryQuery(2, (settings) => settings(Model1.query()).page(0, 1));
    });

    it('relate() of the static relatedQuery()', () => {
      return expectSettingsOnEveryQuery(1, (settings) =>
        settings(Model1.relatedQuery('model1Relation2').for(2)).relate(1),
      );
    });

    it('a query with its own timeout() and options() keeps them', async () => {
      // SQLite can't cancel a query.
      const cancel = !session.isSqlite();
      const queries = await settingsOf(() =>
        Model1.query()
          .timeout(5000, { cancel })
          .options(OPTIONS)
          .withGraphFetched('model1Relation2')
          .modifyGraph('model1Relation2', (query) =>
            query.timeout(6000).options({ objectionOther: 2 }),
          ),
      );

      expect(queries.map(({ timeout, cancel, options }) => ({ timeout, cancel, options }))).to.eql([
        { timeout: 5000, cancel, options: OPTIONS },
        { timeout: 6000, cancel: false, options: { objectionOther: 2 } },
      ]);
    });

    it('a query without them leaves the queries it starts without them', async () => {
      const queries = await settingsOf(() =>
        Model1.query().withGraphFetched('model1Relation2').page(0, 1),
      );

      expect(queries).to.have.length(3);

      for (const query of queries) {
        expect(query.timeout).to.equal(false);
        expect(query.options).to.eql({});
      }
    });

    // With `useSqlCache`, the SQL of a shape is cached with what knex's `toSQL()`
    // returns, which has the timeout and the options.
    it('the queries of one shape get the settings of their own query only', async () => {
      const run = (query) => query.withGraphFetched('model1Relation2').findById(1);
      const relationQuery = (queries) => queries.find((it) => /model2/.test(it.sql));

      const withSettings = await settingsOf(() => run(Model1.query().timeout(5000)));
      const without = await settingsOf(() => run(Model1.query()));
      const withSettingsAgain = await settingsOf(() => run(Model1.query().timeout(5000)));

      expect(relationQuery(withSettings).timeout).to.equal(5000);
      expect(relationQuery(without).timeout).to.equal(false);
      expect(relationQuery(withSettingsAgain).timeout).to.equal(5000);
    });

    if (session.isMySql() || session.isPostgres()) {
      it('timeout() should end a slow query of a relation', async () => {
        const sleep = session.isPostgres() ? '(select pg_sleep(1)) is not null' : 'sleep(1) = 0';
        const started = Date.now();
        let error = null;

        try {
          await Model1.query()
            .timeout(200, { cancel: true })
            .withGraphFetched('model1Relation2')
            .modifyGraph('model1Relation2', (query) => query.whereRaw(sleep));
        } catch (err) {
          error = err;
        }

        expect(error).to.be.a(KnexTimeoutError);
        expect(Date.now() - started).to.be.lessThan(900);
      });
    }
  });
};
