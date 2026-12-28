const Knex = require('knex');
const expect = require('expect.js');
const { Model, ref, val, fn } = require('../../../');
const {
  isMariaDb,
  getMariaDbVersion,
  mariaDbReturnsInsertedRows,
  isMySqlServerUnknown,
  learnMySqlServer,
  driverParsesJson,
} = require('../../../lib/utils/knexUtils');

describe('MariaDB', () => {
  const mysql = Knex({ client: 'mysql2' });
  const mariadb = Knex({ client: 'mariadb' });
  const mariadb106 = Knex({ client: 'mariadb', version: '10.6.18-MariaDB' });
  const mysql2OnMariaDb = Knex({ client: 'mysql2', version: '11.4.2-MariaDB' });

  class Person extends Model {
    static get tableName() {
      return 'persons';
    }
  }

  function sql(builder) {
    return builder.toKnexQuery().toString();
  }

  describe('detection', () => {
    it("should recognize knex's mariadb client", () => {
      expect(isMariaDb(mariadb)).to.equal(true);
      expect(getMariaDbVersion(mariadb)).to.equal(null);
    });

    it('should recognize MariaDB from the version of the knex config', () => {
      expect(isMariaDb(mysql2OnMariaDb)).to.equal(true);
      expect(getMariaDbVersion(mysql2OnMariaDb)).to.eql([11, 4]);
      expect(getMariaDbVersion(mariadb106)).to.eql([10, 6]);
    });

    it('should treat mysql2 without a version as MySQL', () => {
      expect(isMariaDb(mysql)).to.equal(false);
      expect(isMariaDb(Knex({ client: 'mysql2', version: '8.4.0' }))).to.equal(false);
      expect(isMariaDb(Knex({ client: 'pg' }))).to.equal(false);
    });

    it('should recognize transactions', () => {
      // knex's transaction clients inherit from the client.
      const trx = { client: Object.create(mariadb.client) };
      expect(isMariaDb(trx)).to.equal(true);
    });
  });

  describe('inserts that return their rows', () => {
    const returns = (config) => mariaDbReturnsInsertedRows(Knex(config));

    it('should need the mariadb client and MariaDB 10.5 or newer', () => {
      expect(mariaDbReturnsInsertedRows(mariadb106)).to.equal(true);
      expect(returns({ client: 'mariadb', version: '10.5.0-MariaDB' })).to.equal(true);
      expect(returns({ client: 'mariadb', version: '11.4.2-MariaDB' })).to.equal(true);
      expect(returns({ client: 'mariadb', version: '10.4.34-MariaDB' })).to.equal(false);
      expect(returns({ client: 'mariadb', version: '8.4.0' })).to.equal(false);
    });

    it("should not be used with knex's mysql2 client, which builds no returning clause", () => {
      expect(mariaDbReturnsInsertedRows(mysql2OnMariaDb)).to.equal(false);
      expect(mariaDbReturnsInsertedRows(mysql)).to.equal(false);
      expect(returns({ client: 'pg' })).to.equal(false);
      expect(returns({ client: 'sqlite3', useNullAsDefault: true })).to.equal(false);
    });

    it('should wait for the version of the server without one in the knex config', () => {
      const config = { client: 'mariadb' };
      const client = { dialect: 'mysql', driverName: 'mariadb', config };
      const knex = { client };

      expect(mariaDbReturnsInsertedRows(mariadb)).to.equal(false);
      expect(mariaDbReturnsInsertedRows(knex)).to.equal(false);

      // knex sets these when it connects for the first time.
      client.isMariaDB = true;
      client.version = '10.6.28';
      expect(mariaDbReturnsInsertedRows(knex)).to.equal(true);

      // The clients of its transactions share the config only.
      const trx = {
        client: { dialect: 'mysql', driverName: 'mariadb', config, transacting: true },
      };
      expect(mariaDbReturnsInsertedRows(trx)).to.equal(true);
    });

    it('should not be used when the mariadb client is connected to MySQL', () => {
      const client = {
        dialect: 'mysql',
        driverName: 'mariadb',
        config: { client: 'mariadb' },
        isMariaDB: false,
        version: '8.4.0',
      };

      expect(mariaDbReturnsInsertedRows({ client })).to.equal(false);
    });
  });

  describe('detection from the server', () => {
    // The parts of knex's mysql2 clients that are read. knex sets `isMariaDB`
    // and `version` when it connects for the first time.
    function mysql2Client(props = {}) {
      return {
        dialect: 'mysql',
        driverName: 'mysql2',
        config: { client: 'mysql2' },
        pool: {},
        checkVersion() {},
        ...props,
      };
    }

    // A knex transaction: a new client with the config of the knex, but not
    // what knex learned from the server.
    function transaction(client, raw) {
      return {
        client: { ...mysql2Client(), config: client.config, transacting: true, pool: undefined },
        raw,
      };
    }

    it('should recognize MariaDB once knex has connected', () => {
      const knex = { client: mysql2Client() };
      expect(isMySqlServerUnknown(knex)).to.equal(true);
      expect(isMariaDb(knex)).to.equal(false);

      Object.assign(knex.client, { isMariaDB: true, version: '10.6.28' });

      expect(isMariaDb(knex)).to.equal(true);
      expect(getMariaDbVersion(knex)).to.eql([10, 6]);
      // How mysql2 returns MariaDB's JSON columns is still to be asked.
      expect(isMySqlServerUnknown(knex)).to.equal(true);
      // The transactions of the knex know it too.
      expect(isMariaDb(transaction(knex.client))).to.equal(true);
      expect(getMariaDbVersion(transaction(knex.client))).to.eql([10, 6]);
    });

    it('should recognize MySQL once knex has connected', () => {
      const knex = { client: mysql2Client({ isMariaDB: false, version: '8.4.0' }) };
      expect(isMySqlServerUnknown(knex)).to.equal(false);
      expect(isMariaDb(knex)).to.equal(false);
      expect(getMariaDbVersion(knex)).to.equal(null);
      expect(isMariaDb(transaction(knex.client))).to.equal(false);
    });

    it('should use the version of the knex config instead of the server', () => {
      const mysqlConfig = {
        client: mysql2Client({ config: { version: '8.0.0' }, isMariaDB: true }),
      };
      expect(isMariaDb(mysqlConfig)).to.equal(false);
      expect(isMySqlServerUnknown(mysqlConfig)).to.equal(false);

      const mariaDbConfig = {
        client: mysql2Client({ config: { version: '11.4.2-MariaDB' }, isMariaDB: false }),
      };
      expect(isMariaDb(mariaDbConfig)).to.equal(true);
      expect(getMariaDbVersion(mariaDbConfig)).to.eql([11, 4]);
    });

    it("should not ask without a pool, or for knex's mariadb client", () => {
      expect(isMySqlServerUnknown(mysql)).to.equal(false);
      expect(isMySqlServerUnknown({ client: mysql2Client({ pool: undefined }) })).to.equal(false);
      expect(isMySqlServerUnknown(mariadb)).to.equal(false);
      expect(isMySqlServerUnknown(Knex({ client: 'pg' }))).to.equal(false);
    });

    it('should connect once, also for queries that start at the same time', async () => {
      let acquired = 0;
      const knex = {
        client: mysql2Client({
          async acquireConnection() {
            acquired++;
            // knex asks the server for its version when the pool connects.
            await new Promise((resolve) => setTimeout(resolve, 5));
            Object.assign(this, { isMariaDB: true, version: '10.11.8' });
            return {};
          },
          releaseConnection() {},
        }),
      };

      await Promise.all([learnMySqlServer(knex), learnMySqlServer(knex)]);

      expect(acquired).to.equal(1);
      expect(isMySqlServerUnknown(knex)).to.equal(false);
      expect(getMariaDbVersion(transaction(knex.client))).to.eql([10, 11]);
    });

    it('should reject when the pool does', async () => {
      const knex = {
        client: mysql2Client({
          acquireConnection: () => Promise.reject(new Error('connect ECONNREFUSED')),
          releaseConnection() {},
        }),
      };

      const err = await learnMySqlServer(knex).catch((err) => err);
      expect(err.message).to.equal('connect ECONNREFUSED');
      expect(isMySqlServerUnknown(knex)).to.equal(true);
    });

    it('should ask the server in a transaction', async () => {
      const root = mysql2Client();
      const sql = [];
      const trx = transaction(root, async (query) => {
        sql.push(query);
        return [[{ version: '10.6.28-MariaDB-ubu2004' }], []];
      });

      expect(isMySqlServerUnknown(trx)).to.equal(true);
      await learnMySqlServer(trx);

      // On MariaDB, it also asks how mysql2 returns JSON columns.
      expect(sql).to.eql([
        'select version() as version',
        `select json_extract('["x"]', '$[0]') as j`,
      ]);
      expect(isMariaDb(trx)).to.equal(true);
      expect(getMariaDbVersion(trx)).to.eql([10, 6]);
      expect(isMySqlServerUnknown(trx)).to.equal(false);
      // The knex of the transaction knows it too.
      expect(isMariaDb({ client: root })).to.equal(true);
    });

    describe('json columns of mysql2 on MariaDB', () => {
      // A transaction whose server is MariaDB, and whose driver returns `j` for
      // the JSON question.
      function mariaDbTransaction(j, root = mysql2Client()) {
        return transaction(root, async (query) =>
          /version/.test(query) ? [[{ version: '10.6.28-MariaDB' }], []] : [[{ j }], []],
        );
      }

      it('should take them as parsed when the driver parses the question', async () => {
        const trx = mariaDbTransaction('x');
        await learnMySqlServer(trx);
        expect(driverParsesJson(trx)).to.equal(true);
        expect(isMySqlServerUnknown(trx)).to.equal(false);
      });

      it('should take them as text when the driver returns the text', async () => {
        const trx = mariaDbTransaction('"x"');
        await learnMySqlServer(trx);
        expect(driverParsesJson(trx)).to.equal(false);
        expect(isMySqlServerUnknown(trx)).to.equal(false);
      });

      it('should take them as text when the server has no json_extract()', async () => {
        const trx = transaction(mysql2Client(), async (query) => {
          if (/version/.test(query)) {
            return [[{ version: '10.6.28-MariaDB' }], []];
          }
          throw Object.assign(new Error('FUNCTION json_extract does not exist'), { errno: 1305 });
        });
        await learnMySqlServer(trx);
        expect(isMariaDb(trx)).to.equal(true);
        expect(driverParsesJson(trx)).to.equal(false);
        expect(isMySqlServerUnknown(trx)).to.equal(false);
      });

      it('should ask again when the question gets no answer', async () => {
        const sql = [];
        const trx = transaction(mysql2Client(), async (query) => {
          sql.push(query);
          if (/version/.test(query)) {
            return [[{ version: '10.6.28-MariaDB' }], []];
          } else if (sql.length === 2) {
            throw new Error('Timeout acquiring a connection');
          }
          return [[{ j: 'x' }], []];
        });

        await learnMySqlServer(trx);
        // The version is known, and only the JSON question is asked again.
        expect(isMariaDb(trx)).to.equal(true);
        expect(isMySqlServerUnknown(trx)).to.equal(true);

        await learnMySqlServer(trx);
        expect(sql.map((query) => /json_extract/.test(query))).to.eql([false, true, true]);
        expect(driverParsesJson(trx)).to.equal(true);
        expect(isMySqlServerUnknown(trx)).to.equal(false);
      });

      it('should ask with a version in the knex config too', async () => {
        const sql = [];
        const knex = {
          client: mysql2Client({ config: { version: '10.6.0-MariaDB' } }),
          raw: async (query) => {
            sql.push(query);
            return [[{ j: 'x' }], []];
          },
        };
        expect(isMySqlServerUnknown(knex)).to.equal(true);
        await learnMySqlServer(knex);
        expect(sql).to.eql([`select json_extract('["x"]', '$[0]') as j`]);
        expect(driverParsesJson(knex)).to.equal(true);
        expect(isMySqlServerUnknown(knex)).to.equal(false);
      });

      it('should not ask on MySQL, and take its json columns as parsed', () => {
        const knex = { client: mysql2Client({ isMariaDB: false, version: '8.4.0' }) };
        expect(isMySqlServerUnknown(knex)).to.equal(false);
        expect(driverParsesJson(knex)).to.equal(true);
      });

      it("should take them as text with mysql2's jsonStrings option", () => {
        const knex = {
          client: mysql2Client({
            isMariaDB: false,
            version: '8.4.0',
            connectionSettings: { jsonStrings: true },
          }),
        };
        expect(driverParsesJson(knex)).to.equal(false);
      });
    });

    it('should ask itself when the question of the query it waits for fails', async () => {
      const root = mysql2Client();
      const ended = transaction(root, async () => {
        throw new Error('Transaction query already complete');
      });
      const trx = transaction(root, async (query) =>
        /version/.test(query) ? [[{ version: '10.6.28-MariaDB' }], []] : [[{ j: 'x' }], []],
      );

      await Promise.all([learnMySqlServer(ended), learnMySqlServer(trx)]);

      expect(isMySqlServerUnknown(trx)).to.equal(false);
      expect(isMariaDb(trx)).to.equal(true);
      expect(driverParsesJson(trx)).to.equal(true);
    });

    it('should ask again when the question fails', async () => {
      let asked = 0;
      const trx = transaction(mysql2Client(), async () => {
        if (++asked === 1) {
          throw new Error('Connection lost');
        }
        return [[{ version: '8.4.0' }], []];
      });

      await learnMySqlServer(trx);
      expect(isMySqlServerUnknown(trx)).to.equal(true);
      expect(isMariaDb(trx)).to.equal(false);

      await learnMySqlServer(trx);
      expect(asked).to.equal(2);
      expect(isMySqlServerUnknown(trx)).to.equal(false);
      expect(isMariaDb(trx)).to.equal(false);
    });

    it("should not ask with clients that aren't knex's mysql clients", async () => {
      const trx = transaction(mysql2Client(), () => {
        throw new Error('unexpected query');
      });
      // Like a client of a library that mocks knex.
      trx.client.checkVersion = undefined;

      await learnMySqlServer(trx);
      expect(isMySqlServerUnknown(trx)).to.equal(false);
      expect(isMariaDb(trx)).to.equal(false);
    });
  });

  describe('JSON values', () => {
    it('should use JSON_COMPACT() instead of CAST(... AS JSON)', () => {
      expect(sql(Person.query(mysql).where('data', val({ a: 1 })))).to.equal(
        'select `persons`.* from `persons` where `data` = CAST(\'{\\"a\\":1}\' AS JSON)',
      );
      expect(sql(Person.query(mariadb).where('data', val({ a: 1 })))).to.equal(
        'select `persons`.* from `persons` where `data` = JSON_COMPACT(\'{\\"a\\":1}\')',
      );
      expect(sql(Person.query(mysql2OnMariaDb).where('data', val([1]).castJson()))).to.equal(
        "select `persons`.* from `persons` where `data` = JSON_COMPACT('[1]')",
      );
    });

    it('should patch fields of JSON columns', () => {
      expect(sql(Person.query(mariadb).patch({ 'data:a': { b: 1 } }))).to.equal(
        "update `persons` set `data` = JSON_SET(COALESCE(`data`, JSON_OBJECT()), '$.a', JSON_COMPACT('{\\\"b\\\":1}'))",
      );
      expect(sql(Person.query(mysql).patch({ 'data:a': { b: 1 } }))).to.equal(
        "update `persons` set `data` = JSON_SET(COALESCE(`data`, JSON_OBJECT()), '$.a', CAST('{\\\"b\\\":1}' AS JSON))",
      );
    });

    it('should compare fields of JSON columns in their compact form', () => {
      // MariaDB's JSON_EXTRACT() returns the JSON with spaces.
      expect(sql(Person.query(mariadb).where(ref('data:a'), val({ b: 1 })))).to.equal(
        "select `persons`.* from `persons` where JSON_COMPACT(JSON_EXTRACT(`data`, '$.a')) = JSON_COMPACT('{\\\"b\\\":1}')",
      );
      expect(sql(Person.query(mysql).where(ref('data:a'), val({ b: 1 })))).to.equal(
        "select `persons`.* from `persons` where JSON_EXTRACT(`data`, '$.a') = CAST('{\\\"b\\\":1}' AS JSON)",
      );
      // Casts unquote the value, as on MySQL.
      expect(sql(Person.query(mariadb).where(ref('data:a').castText(), 'x'))).to.equal(
        "select `persons`.* from `persons` where JSON_UNQUOTE(JSON_EXTRACT(`data`, '$.a')) = 'x'",
      );
    });

    it('should use JSON_COMPACT() in the whereJson* methods and fn helpers', () => {
      expect(sql(Person.query(mariadb).whereJsonSupersetOf('data', { a: 1 }))).to.contain(
        'JSON_CONTAINS(`data`, JSON_COMPACT(\'{\\"a\\":1}\'))',
      );
      expect(
        sql(Person.query(mariadb).select(fn.jsonContains(ref('tags'), ['a']).as('v'))),
      ).to.equal('select JSON_CONTAINS(`tags`, JSON_COMPACT(\'[\\"a\\"]\')) as `v` from `persons`');
      expect(sql(Person.query(mysql).select(fn.jsonContains(ref('tags'), ['a']).as('v')))).to.equal(
        'select JSON_CONTAINS(`tags`, CAST(\'[\\"a\\"]\' AS JSON)) as `v` from `persons`',
      );
    });
  });

  describe('whereJsonHasAny and whereJsonOverlaps', () => {
    it('whereJsonHasAny should not need MEMBER OF()', () => {
      const mariaDbSql = sql(Person.query(mariadb).whereJsonHasAny('tags', ['a', 'b']));

      expect(mariaDbSql).to.contain(
        'ELSE COALESCE(JSON_CONTAINS(`tags`, \'\\"a\\"\') OR JSON_CONTAINS(`tags`, \'\\"b\\"\'), FALSE) END',
      );
      expect(mariaDbSql).not.to.contain('MEMBER OF');
      expect(sql(Person.query(mysql).whereJsonHasAny('tags', ['a', 'b']))).to.contain(
        'ELSE COALESCE(CAST(\'\\"a\\"\' AS JSON) MEMBER OF(`tags`) OR CAST(\'\\"b\\"\' AS JSON) MEMBER OF(`tags`), FALSE) END',
      );
    });

    it('whereJsonOverlaps should throw on MariaDB before 10.9', () => {
      expect(() =>
        Person.query(mariadb106).whereJsonOverlaps('tags', ['a']).toKnexQuery(),
      ).to.throwException(/whereJsonOverlaps needs MariaDB 10.9 or newer/);
      // Without a version the database decides.
      expect(sql(Person.query(mariadb).whereJsonOverlaps('tags', ['a']))).to.contain(
        'JSON_OVERLAPS',
      );
    });
  });

  describe('fn helpers', () => {
    it("should throw for the functions MariaDB doesn't have", () => {
      expect(() =>
        sql(Person.query(mariadb).select(fn.regexpLike(ref('a'), 'x'))),
      ).to.throwException(/fn.regexpLike\(\) doesn't exist on MariaDB/);
      expect(() =>
        sql(Person.query(mariadb).select(fn.memberOf('a', ref('tags')))),
      ).to.throwException(/fn.memberOf\(\) doesn't exist on MariaDB/);
      expect(() =>
        sql(Person.query(mariadb).select(fn.regexpInstr(ref('a'), 'x', 2))),
      ).to.throwException(/fn.regexpInstr\(\) takes at most 2 arguments on MariaDB/);
      expect(() =>
        sql(Person.query(mariadb).select(fn.jsonValue(ref('a'), '$.b', { returning: 'unsigned' }))),
      ).to.throwException(/fn.jsonValue\(\) can't use the returning option on MariaDB/);
    });

    it('should work as on MySQL otherwise', () => {
      expect(sql(Person.query(mariadb).select(fn.regexpInstr(ref('a'), 'x').as('v')))).to.equal(
        "select REGEXP_INSTR(`a`, 'x') as `v` from `persons`",
      );
      expect(sql(Person.query(mysql).select(fn.regexpLike(ref('a'), 'x').as('v')))).to.equal(
        "select REGEXP_LIKE(`a`, 'x') as `v` from `persons`",
      );
    });
  });
});
