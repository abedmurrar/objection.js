const Knex = require('knex');
const expect = require('expect.js');
const { Model, val } = require('../../');
const { isMariaDb } = require('../../lib/utils/knexUtils');

// A mysql2 client without a `version` in its config learns from the server
// whether it's MariaDB, before its first query. Each test connects a new knex
// with the mysql2 driver to the server of the session, so its first query is
// the first query of that knex. On the MariaDB sessions, the queries failed
// with MySQL's `CAST(? AS JSON)`.
module.exports = (session) => {
  describe('mysql2 client without a version in the config', () => {
    class Doc extends Model {
      static get tableName() {
        return 'MysqlServerDetection';
      }
    }

    let serverIsMariaDb;
    let knexes = [];

    before(async () => {
      const { version } = await session.knex
        .select(session.knex.raw('version() as version'))
        .first();
      serverIsMariaDb = /mariadb/i.test(version);

      await session.knex.schema.dropTableIfExists('MysqlServerDetection');
      await session.knex.schema.createTable('MysqlServerDetection', (table) => {
        table.integer('id').primary();
        table.json('data');
      });
    });

    beforeEach(async () => {
      await session.knex('MysqlServerDetection').delete();
      await session.knex('MysqlServerDetection').insert([
        { id: 1, data: JSON.stringify({ a: { b: 1 }, tags: ['x'] }) },
        { id: 2, data: JSON.stringify({ a: { b: 2 }, tags: ['y'] }) },
      ]);
    });

    afterEach(async () => {
      await Promise.all(knexes.map((knex) => knex.destroy()));
      knexes = [];
    });

    after(() => session.knex.schema.dropTableIfExists('MysqlServerDetection'));

    // A new mysql2 knex for the server of the session, and the SQL it runs.
    function connect(config = {}, connection = {}) {
      const { host, port, user, password, database } = session.knex.client.config.connection;
      const knex = Knex({
        ...config,
        client: 'mysql2',
        connection: { host, port, user, password, database, ...connection },
        pool: { min: 0, max: 3 },
      });
      const queries = [];
      knex.on('query', (query) => queries.push(query.sql));
      knexes.push(knex);
      return { knex, queries };
    }

    function expectJsonSql(sql) {
      if (serverIsMariaDb) {
        expect(sql).to.contain('JSON_COMPACT(?)');
        expect(sql).not.to.contain('AS JSON');
      } else {
        expect(sql).to.contain('CAST(? AS JSON)');
      }
    }

    function versionQueries(queries) {
      return queries.filter((sql) => /version\(\)/i.test(sql));
    }

    // The query that asks, on MariaDB, how mysql2 returns JSON columns.
    function jsonQueries(queries) {
      return queries.filter((sql) => sql.includes(`json_extract('["x"]'`));
    }

    // The queries of the test, without the questions to the server.
    function own(queries) {
      return queries.filter(
        (sql) => versionQueries([sql]).length === 0 && jsonQueries([sql]).length === 0,
      );
    }

    async function data(id) {
      const row = await session.knex('MysqlServerDetection').where('id', id).first();
      return typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
    }

    it('should patch a field of a json column in the first query', async () => {
      const { knex, queries } = connect();
      expect(isMariaDb(knex)).to.equal(false);

      const numUpdated = await Doc.query(knex)
        .findById(1)
        .patch({ 'data:a': { b: 3 } });

      expect(numUpdated).to.equal(1);
      expectJsonSql(own(queries)[0]);
      expect(await data(1)).to.eql({ a: { b: 3 }, tags: ['x'] });
      expect(isMariaDb(knex)).to.equal(serverIsMariaDb);
      // knex asked for the version itself when it connected.
      expect(versionQueries(queries)).to.eql([]);
      // On MariaDB, objection asked once how mysql2 returns JSON columns.
      expect(jsonQueries(queries)).to.have.length(serverIsMariaDb ? 1 : 0);
    });

    it('should run a whereJson method in the first query', async () => {
      const { knex, queries } = connect();

      const rows = await Doc.query(knex).whereJsonSupersetOf('data:a', { b: 2 }).select('id');

      expect(rows.map((it) => it.id)).to.eql([2]);
      expectJsonSql(own(queries)[0]);
    });

    it('should cast a value with castJson() in the first query', async () => {
      const { knex, queries } = connect();

      const rows = await Doc.query(knex)
        .where('data', '!=', val({ z: 1 }).castJson())
        .select('id')
        .orderBy('id');

      expect(rows.map((it) => it.id)).to.eql([1, 2]);
      expectJsonSql(own(queries)[0]);
    });

    it('should learn the server in a transaction that is the first query', async () => {
      const { knex, queries } = connect();

      const numUpdated = await knex.transaction((trx) =>
        Doc.query(trx)
          .findById(2)
          .patch({ 'data:a': { b: 4 } }),
      );

      expect(numUpdated).to.equal(1);
      expect(await data(2)).to.eql({ a: { b: 4 }, tags: ['y'] });
      // The transaction's knex client doesn't have what knex learned, so it
      // asks the server once.
      expect(versionQueries(queries)).to.have.length(1);
      expect(isMariaDb(knex)).to.equal(serverIsMariaDb);

      // The other queries and transactions of the knex know it now.
      await knex.transaction((trx) =>
        Doc.query(trx)
          .findById(1)
          .patch({ 'data:tags': ['z'] }),
      );
      await Doc.query(knex)
        .findById(1)
        .patch({ 'data:a': { b: 5 } });

      expect(versionQueries(queries)).to.have.length(1);
      expect(jsonQueries(queries)).to.have.length(serverIsMariaDb ? 1 : 0);
      expect(await data(1)).to.eql({ a: { b: 5 }, tags: ['z'] });
    });

    it('should learn the server when the query that asks first fails', async () => {
      const { knex, queries } = connect();
      const ended = await knex.transaction();
      await ended.rollback();
      const trx = await knex.transaction();

      try {
        const [error, numUpdated] = await Promise.all([
          Doc.query(ended)
            .findById(1)
            .then(
              () => null,
              (err) => err,
            ),
          Doc.query(trx)
            .findById(1)
            .patch({ 'data:a': { b: 6 } }),
        ]);

        expect(error.message).to.match(/Transaction query already complete/);
        expect(numUpdated).to.equal(1);
        expectJsonSql(own(queries).find((sql) => /^update/i.test(sql)));
      } finally {
        await trx.rollback();
      }
    });

    it('should wait for the server in queries that start at the same time', async () => {
      const { knex, queries } = connect();

      const results = await Promise.all([
        Doc.query(knex)
          .findById(1)
          .patch({ 'data:a': { b: 6 } }),
        Doc.query(knex)
          .findById(2)
          .patch({ 'data:a': { b: 7 } }),
        Doc.query(knex).whereJsonSupersetOf('data:a', { b: 1 }).select('id'),
        Doc.query(knex)
          .where('data', '!=', val([1]).castJson())
          .select('id'),
      ]);

      expect(results[0]).to.equal(1);
      expect(results[1]).to.equal(1);
      expect(own(queries)).to.have.length(4);
      own(queries).forEach(expectJsonSql);
      expect(versionQueries(queries)).to.eql([]);
      expect(jsonQueries(queries)).to.have.length(serverIsMariaDb ? 1 : 0);
    });

    it("should ask the server with mysql2's own connection pool", async () => {
      const { host, port, user, password, database } = session.knex.client.config.connection;
      const pool = require('mysql2').createPool({
        host,
        port,
        user,
        password,
        database,
        connectionLimit: 2,
      });

      // knex.destroy() doesn't end this pool.
      const knex = Knex({ client: 'mysql2', connectionPool: pool });
      const queries = [];
      knex.on('query', (query) => queries.push(query.sql));

      try {
        await Doc.query(knex)
          .findById(1)
          .patch({ 'data:a': { b: 9 } });

        // knex doesn't ask the server for its version with this pool.
        expect(versionQueries(queries)).to.have.length(1);
        expectJsonSql(own(queries)[0]);
        expect(await data(1)).to.eql({ a: { b: 9 }, tags: ['x'] });

        await Doc.query(knex).whereJsonSupersetOf('data:a', { b: 9 }).select('id');
        expect(versionQueries(queries)).to.have.length(1);
      } finally {
        await knex.destroy();
        await pool.promise().end();
      }
    });

    it('should use the version of the knex config as it is', async () => {
      const { knex, queries } = connect({ version: serverIsMariaDb ? '10.6.0-MariaDB' : '8.0.0' });
      expect(isMariaDb(knex)).to.equal(serverIsMariaDb);

      await Doc.query(knex)
        .findById(1)
        .patch({ 'data:a': { b: 8 } });

      expectJsonSql(own(queries)[0]);
      expect(versionQueries(queries)).to.eql([]);
      expect(jsonQueries(queries)).to.have.length(serverIsMariaDb ? 1 : 0);
    });

    describe('a json column that holds a string', () => {
      // A JSON attribute whose schema allows strings keeps a JSON string as it
      // is. mysql2 3.23 and newer returns MariaDB's JSON columns parsed, unless
      // `jsonStrings` is set, so objection must know which it got: parsing the
      // string again turned `'123'` into `123`.
      class StringDoc extends Model {
        static get tableName() {
          return 'MysqlServerDetection';
        }

        static get jsonAttributes() {
          return ['data'];
        }

        static get jsonSchema() {
          return {
            type: 'object',
            properties: { id: { type: 'integer' }, data: { type: ['string', 'object', 'array'] } },
          };
        }
      }

      const values = ['123', 'true', '{"a":1}', '"quoted"', 'plain'];

      beforeEach(async () => {
        await session.knex('MysqlServerDetection').delete();
        await session
          .knex('MysqlServerDetection')
          .insert(values.map((value, i) => ({ id: i + 1, data: JSON.stringify(value) })));
      });

      async function read(knex) {
        const docs = await StringDoc.query(knex).orderBy('id');
        return docs.map((it) => it.data);
      }

      it('should read it as it was written, without a version in the config', async () => {
        expect(await read(connect().knex)).to.eql(values);
      });

      it('should read it as it was written, with the version in the config', async () => {
        const { knex } = connect({ version: serverIsMariaDb ? '10.6.0-MariaDB' : '8.0.0' });
        expect(await read(knex)).to.eql(values);
      });

      it('should read it as it was written with the jsonStrings option of mysql2', async () => {
        expect(await read(connect({}, { jsonStrings: true }).knex)).to.eql(values);
      });

      it('should read it as it was written after a first query that got no connection', async () => {
        const { knex } = connect({ acquireConnectionTimeout: 300, log: { warn() {} } });
        // All connections of the pool, so the question about JSON columns fails.
        const transactions = await Promise.all([1, 2, 3].map(() => knex.transaction()));
        let error;

        try {
          await read(knex);
        } catch (err) {
          error = err;
        } finally {
          await Promise.all(transactions.map((trx) => trx.rollback()));
        }

        expect(error.message).to.match(/Timeout acquiring a connection/);
        expect(await read(knex)).to.eql(values);
      });

      it('should read it as it was written in a transaction that is the first query', async () => {
        const { knex } = connect();
        expect(await knex.transaction((trx) => read(trx))).to.eql(values);
      });
    });
  });
};
