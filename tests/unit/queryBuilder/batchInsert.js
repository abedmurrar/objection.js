/* global BigInt */
const Knex = require('knex');
const expect = require('expect.js');
const { Model } = require('../../../');
const mockKnexFactory = require('../../../testUtils/mockKnex');

const VARIABLES_SQL =
  "show variables where `Variable_name` in ('auto_increment_increment', 'wsrep_on', 'group_replication_group_name')";

// What the drivers return for `VARIABLES_SQL`. MySQL has no `wsrep_on`, and the
// name of a group only with the Group Replication plugin.
function variables(increment, wsrepOn, groupName) {
  const rows = [{ Variable_name: 'auto_increment_increment', Value: String(increment) }];

  if (wsrepOn !== undefined) {
    rows.push({ Variable_name: 'wsrep_on', Value: wsrepOn });
  }

  if (groupName !== undefined) {
    rows.push({ Variable_name: 'group_replication_group_name', Value: groupName });
  }

  return [rows, []];
}

const COLUMN_SQL = "show full columns from `persons` where `Field` = 'id'";

// What the drivers return for `COLUMN_SQL`.
const AUTO_INCREMENT_COLUMN = [
  [
    {
      Field: 'id',
      Type: 'int unsigned',
      Collation: null,
      Null: 'NO',
      Key: 'PRI',
      Default: null,
      Extra: 'auto_increment',
      Privileges: 'select,insert,update,references',
      Comment: '',
    },
  ],
  [],
];

describe('batch insert', () => {
  // Without the ones that read the id column, which don't need a result.
  let executedQueries = [];
  let columnQueries = [];
  let results = [];

  function createKnex(client, config = {}) {
    return mockKnexFactory(
      Knex({ client, useNullAsDefault: true, ...config }),
      function (mock, oldImpl, args) {
        const sql = this.toString();

        if (sql.startsWith('show full columns')) {
          columnQueries.push(sql);
          return Promise.resolve(AUTO_INCREMENT_COLUMN).then(...args);
        }

        executedQueries.push(sql);
        const result = results.shift();

        if (result instanceof Error) {
          return Promise.reject(result).then(...args);
        }

        const promise = Promise.resolve(result);
        return promise.then.apply(promise, args);
      },
    );
  }

  function createModel(knex) {
    return class Person extends Model {
      static get tableName() {
        return 'persons';
      }
    }.bindKnex(knex);
  }

  beforeEach(() => {
    executedQueries = [];
    columnQueries = [];
    results = [];
  });

  describe('mysql', () => {
    let Person;

    beforeEach(() => {
      Person = createModel(createKnex('mysql2'));
    });

    it('should compute the ids from the first id', async () => {
      results = [variables(1), [7]];
      const people = await Person.query().insert([{ name: 'a' }, { name: 'b' }, { name: 'c' }]);

      expect(executedQueries).to.eql([
        VARIABLES_SQL,
        "insert into `persons` (`name`) values ('a'), ('b'), ('c')",
      ]);
      expect(people.map((it) => it.id)).to.eql([7, 8, 9]);
    });

    it('should use auto_increment_increment and read it only once', async () => {
      Person = createModel(createKnex('mysql2'));
      results = [variables(5), [10], [20]];

      const first = await Person.query().insert([{ name: 'a' }, { name: 'b' }]);
      const second = await Person.query().insert([{ name: 'c' }, { name: 'd' }]);

      expect(executedQueries).to.have.length(3);
      expect(first.map((it) => it.id)).to.eql([10, 15]);
      expect(second.map((it) => it.id)).to.eql([20, 25]);
    });

    it('should read auto_increment_increment once from a MariaDB server without a cluster', async () => {
      results = [variables(1, 'OFF'), [10], [20]];

      await Person.query().insert([{ name: 'a' }, { name: 'b' }]);
      const second = await Person.query().insert([{ name: 'c' }, { name: 'd' }]);

      expect(executedQueries).to.have.length(3);
      expect(second.map((it) => it.id)).to.eql([20, 21]);
    });

    // A cluster sets it to the number of its nodes, whenever one joins or leaves.
    it('should read auto_increment_increment for every insert on a Galera cluster', async () => {
      results = [variables(1, 'ON'), [10], variables(3, 'ON'), [20]];

      const first = await Person.query().insert([{ name: 'a' }, { name: 'b' }]);
      const second = await Person.query().insert([{ name: 'c' }, { name: 'd' }]);

      expect(executedQueries.filter((sql) => sql === VARIABLES_SQL)).to.have.length(2);
      expect(first.map((it) => it.id)).to.eql([10, 11]);
      expect(second.map((it) => it.id)).to.eql([20, 23]);
    });

    it('should read auto_increment_increment once with an unused Group Replication plugin', async () => {
      results = [variables(1, undefined, ''), [10], [20]];

      await Person.query().insert([{ name: 'a' }, { name: 'b' }]);
      const second = await Person.query().insert([{ name: 'c' }, { name: 'd' }]);

      expect(executedQueries).to.have.length(3);
      expect(second.map((it) => it.id)).to.eql([20, 21]);
    });

    // Switching a running group to multi-primary mode changes it for new
    // connections only.
    describe('on a member of a MySQL group', () => {
      const GROUP = '5d0c1e4c-0d3f-4a57-9a55-6f1f0c8f6a11';
      const OLD = { name: 'old connection' };
      const NEW = { name: 'new connection' };
      const people = [{ name: 'a' }, { name: 'b' }];
      let acquired;
      let released;

      // The pool lends these connections, in this order.
      function lend(...connections) {
        const knex = createKnex('mysql2');
        acquired = [];
        released = [];
        Object.assign(knex.client, {
          acquireConnection: async () => {
            acquired.push(connections[acquired.length]);
            return acquired.at(-1);
          },
          releaseConnection: async (connection) => {
            released.push(connection);
          },
        });
        Person = createModel(knex);
      }

      const questions = () => executedQueries.filter((sql) => sql === VARIABLES_SQL);

      it('should read auto_increment_increment once per connection', async () => {
        const [old, added] = [{ ...OLD }, { ...NEW }];
        lend(old, added, old, added);
        results = [
          // Which server it is, on any connection.
          variables(1, undefined, GROUP),
          ...[variables(1, undefined, GROUP), [10]],
          ...[variables(7, undefined, GROUP), [21]],
          ...[[30], [42]],
        ];

        const ids = [];

        for (let i = 0; i < 4; ++i) {
          ids.push((await Person.query().insert(people)).map((it) => it.id));
        }

        expect(ids).to.eql([
          [10, 11],
          [21, 28],
          [30, 31],
          [42, 49],
        ]);
        expect(questions()).to.have.length(3);
        expect(acquired).to.eql([old, added, old, added]);
        expect(released).to.eql(acquired);
      });

      it('should read it with a signal, on one connection', async () => {
        const connection = { ...NEW };
        lend(connection);
        results = [variables(7, undefined, GROUP), variables(7, undefined, GROUP), [3]];

        const inserted = await Person.query().insert(people).signal(new AbortController().signal);

        expect(inserted.map((it) => it.id)).to.eql([3, 10]);
        expect(released).to.eql([connection]);
      });

      it('should give the connection back when the question fails, and insert nothing', async () => {
        lend({ ...NEW });
        results = [variables(7, undefined, GROUP), new Error('server has gone away')];

        let error;
        await Person.query()
          .insert(people)
          .catch((err) => {
            error = err;
          });

        expect(error.message).to.equal('server has gone away');
        expect(executedQueries).to.eql([VARIABLES_SQL, VARIABLES_SQL]);
        expect(released).to.have.length(1);
      });
    });

    it('should read the variables with a postProcessResponse that changes the names', async () => {
      const rename = ({ Variable_name: variableName, Value: value }) => ({ variableName, value });
      const [rows, fields] = variables(3, 'ON');
      results = [[rows.map(rename), fields], [10]];

      const people = await Person.query().insert([{ name: 'a' }, { name: 'b' }]);
      expect(people.map((it) => it.id)).to.eql([10, 13]);
    });

    it('should handle string and BigInt ids', async () => {
      results = [variables(1), ['9007199254740993'], [BigInt(5)]];

      const strings = await Person.query().insert([{ name: 'a' }, { name: 'b' }]);
      const bigInts = await Person.query().insert([{ name: 'c' }, { name: 'd' }]);

      expect(strings.map((it) => it.id)).to.eql(['9007199254740993', '9007199254740994']);
      expect(bigInts.map((it) => it.id)).to.eql([BigInt(5), BigInt(6)]);
    });

    it('should keep the ids that were given without reading auto_increment_increment', async () => {
      results = [[0]];
      const people = await Person.query().insert([
        { id: 3, name: 'a' },
        { id: 1, name: 'b' },
      ]);

      expect(executedQueries).to.eql([
        "insert into `persons` (`id`, `name`) values (3, 'a'), (1, 'b')",
      ]);
      expect(columnQueries).to.eql([]);
      expect(people.map((it) => it.id)).to.eql([3, 1]);
    });

    it('should fail before inserting when only some rows have an id', async () => {
      const err = await Person.query()
        .insert([{ id: 3, name: 'a' }, { name: 'b' }])
        .catch((err) => err);

      expect(err.message).to.equal(
        `batch insert on MySQL can't return ids when only some rows have an id. Set the id on all rows or none.`,
      );
      expect(executedQueries).to.eql([]);
    });

    it('should see ids set in $beforeInsert', async () => {
      class Uuid extends Person {
        $beforeInsert() {
          this.id = `id-${this.name}`;
        }
      }

      results = [[0]];
      const people = await Uuid.query().insert([{ name: 'a' }, { name: 'b' }]);

      expect(people.map((it) => it.id)).to.eql(['id-a', 'id-b']);
    });

    it('should not set ids with onConflict()', async () => {
      results = [variables(1), [7]];
      const people = await Person.query()
        .insert([{ name: 'a' }, { name: 'b' }])
        .onConflict('name')
        .merge();

      expect(people.map((it) => it.id)).to.eql([undefined, undefined]);
    });

    it('should only read the id column for single inserts, once and without an id', async () => {
      results = [[0], [7], [8]];
      await Person.query().insert({ id: 3, name: 'a' });
      expect(columnQueries).to.eql([]);

      const person = await Person.query().insert({ name: 'b' });
      await Person.query().insert({ name: 'c' });

      expect(columnQueries).to.eql([COLUMN_SQL]);
      expect(executedQueries.slice(1)).to.eql([
        "insert into `persons` (`name`) values ('b')",
        "insert into `persons` (`name`) values ('c')",
      ]);
      expect(person.id).to.equal(7);
    });
  });

  describe('mariadb', () => {
    it('should read the ids with returning on a Galera cluster', async () => {
      const Person = createModel(createKnex('mariadb', { version: '10.6.0-MariaDB' }));
      results = [variables(3, 'ON'), [10], [{ id: 20 }, { id: 22 }]];

      const first = await Person.query().insert([{ name: 'a' }, { name: 'b' }]);
      const second = await Person.query().insert([{ name: 'c' }, { name: 'd' }]);

      expect(executedQueries).to.eql([
        VARIABLES_SQL,
        "insert into `persons` (`name`) values ('a'), ('b')",
        "insert into `persons` (`name`) values ('c'), ('d') returning `id`",
      ]);
      expect(first.map((it) => it.id)).to.eql([10, 13]);
      expect(second.map((it) => it.id)).to.eql([20, 22]);
    });

    it('should not use returning without a cluster', async () => {
      const Person = createModel(createKnex('mariadb', { version: '10.6.0-MariaDB' }));
      results = [variables(1, 'OFF'), [10], [20]];

      await Person.query().insert([{ name: 'a' }, { name: 'b' }]);
      const second = await Person.query().insert([{ name: 'c' }, { name: 'd' }]);

      expect(executedQueries).to.have.length(3);
      expect(executedQueries[2]).to.equal("insert into `persons` (`name`) values ('c'), ('d')");
      expect(second.map((it) => it.id)).to.eql([20, 21]);
    });
  });

  describe('sqlite', () => {
    let Person;

    beforeEach(() => {
      Person = createModel(createKnex('sqlite3'));
    });

    it('should use returning for batch inserts', async () => {
      results = [[{ id: 1 }, { id: 2 }]];
      const people = await Person.query().insert([{ name: 'a' }, { name: 'b' }]);

      expect(executedQueries).to.eql([
        "insert into `persons` (`name`) select 'a' as `name` union all select 'b' as `name` returning `id`",
      ]);
      expect(people.map((it) => it.id)).to.eql([1, 2]);
    });

    // Without `returning`, SQLite gives the rowid, which isn't the id of a
    // table whose key isn't `integer primary key`.
    it('should use returning for a single insert without an id', async () => {
      results = [[{ id: 7 }]];
      const person = await Person.query().insert({ name: 'a' });

      expect(executedQueries).to.eql([
        "insert into `persons` (`name`) values ('a') returning `id`",
      ]);
      expect(person.id).to.equal(7);
    });

    it('should not use returning for a single insert with an id', async () => {
      results = [[7]];
      const person = await Person.query().insert({ id: 7, name: 'a' });

      expect(executedQueries).to.eql(["insert into `persons` (`id`, `name`) values (7, 'a')"]);
      expect(person.id).to.equal(7);
    });
  });
});
