const Knex = require('knex');
const expect = require('expect.js');
const { Model, QueryBuilder } = require('../../../');
const knexMocker = require('../../../testUtils/mockKnex');

// The fields of a query builder are in `builder.$$fields`, an object of one class for every
// builder class. As fields of the builder itself, a query took three times as long in an app
// with 60 builder classes: `bench/scenarios/mock.js` counts that.
describe('the fields of a query builder', () => {
  const knex = Knex({ client: 'mysql2' });

  class FlagQueryBuilder extends QueryBuilder {
    flags = [];
    calls = 0;

    flag(name) {
      this.flags = [...this.flags, name];
      this.calls++;
      return this;
    }
  }

  class Movie extends Model {
    static tableName = 'movies';
    static QueryBuilder = FlagQueryBuilder;
  }

  before(() => Movie.knex(knex));
  after(() => knex.destroy());

  it('should be in one object of the same class for every builder class', () => {
    class Review extends Model {
      static tableName = 'reviews';
    }

    const movies = Movie.query(knex).where('id', 1);
    const reviews = Review.query(knex);

    expect(Object.keys(reviews)).to.eql(['$$fields']);
    expect(Object.keys(movies)).to.eql(['$$fields', 'flags', 'calls']);
    expect(movies.$$fields.constructor).to.be(reviews.$$fields.constructor);
    expect(Object.keys(movies.$$fields)).to.eql(Object.keys(reviews.$$fields));
  });

  it('should not get new ones when a query is built', () => {
    const query = Movie.query().where('id', 1).orderBy('id').limit(1);
    const names = Object.keys(query.$$fields);

    query.toKnexQuery().toSQL();

    expect(Object.keys(query.$$fields)).to.eql(names);
    expect(Object.keys(query.clone().$$fields)).to.eql(names);
  });

  it('should be separate in a clone, which gets those of the subclass', () => {
    const query = Movie.query().flag('a');
    const clone = query.clone().where('id', 1).flag('b');

    expect(clone.$$fields).not.to.be(query.$$fields);
    expect(query.flags).to.eql(['a']);
    expect(clone.flags).to.eql(['a', 'b']);
    expect(clone.calls).to.be(2);
    expect(query.toKnexQuery().toString()).to.be('select `movies`.* from `movies`');
    expect(clone.toKnexQuery().toString()).to.be('select `movies`.* from `movies` where `id` = 1');
  });

  it('should be readable and writable by their old names, which plugins use', () => {
    const query = Movie.query().modifiers({ good: (query) => query.where('good', true) });

    expect(query._modelClass).to.be(Movie);
    expect(query._context).to.be(query.internalContext());
    expect(query._modifiers).to.eql(query.modifiers());
    expect(query._operations).to.be(query.$$fields.operations);

    query._modifiers = {};
    expect(query.modifiers()).to.eql({});
  });

  it('should not be the `this` of an operation factory, which is the query', () => {
    const calls = {
      find: (query) => query.toKnexQuery(),
      insert: (query) => query.insert({ title: 'a' }),
      update: (query) => query.update({ title: 'a' }),
      patch: (query) => query.patch({ title: 'a' }),
      delete: (query) => query.delete(),
      relate: (query) => query.relate(1),
      unrelate: (query) => query.unrelate(),
    };

    for (const [name, call] of Object.entries(calls)) {
      const method = `${name}OperationFactory`;
      const original = Movie.query().$$fields[method];
      const seen = [];

      const query = Movie.query()[method](function (builder) {
        seen.push(this === builder && this instanceof FlagQueryBuilder);
        return original.call(this, builder);
      });

      call(query);
      expect([name, seen]).to.eql([name, [true]]);
    }
  });

  it('should not be changed by a field of a subclass with a similar name', () => {
    class OwnModifiersQueryBuilder extends QueryBuilder {
      _modifiers = 'mine';
      _fields = ['id'];
    }

    class Review extends Model {
      static tableName = 'reviews';
      static QueryBuilder = OwnModifiersQueryBuilder;
    }

    const query = Review.query(knex).clone();

    expect(query._modifiers).to.be('mine');
    expect(query._fields).to.eql(['id']);
    expect(query.modifiers()).to.eql({});
  });

  describe('a class with its own version of a public method', () => {
    let executed;
    let mockKnex;

    beforeEach(() => {
      executed = [];
      mockKnex = knexMocker(knex, function (_mock, _original, args) {
        executed.push(this.toString());
        const promise = Promise.resolve([{ id: 1, title: 'a' }]);
        return promise.then.apply(promise, args);
      });
    });

    function modelOf(BuilderClass) {
      return class Film extends Model {
        static tableName = 'movies';
        static QueryBuilder = BuilderClass;
      };
    }

    it('should get that one called', async () => {
      const calls = new Set();
      class CountedQueryBuilder extends QueryBuilder {}

      const names = [
        'context',
        'hasSelects',
        'hasWithGraph',
        'isFind',
        'isInsert',
        'knex',
        'resultModelClass',
        'tableName',
        'tableRef',
      ];

      for (const name of names) {
        CountedQueryBuilder.prototype[name] = function (...args) {
          calls.add(name);
          return QueryBuilder.prototype[name].apply(this, args);
        };
      }

      const Film = modelOf(CountedQueryBuilder);
      await Film.query(mockKnex).findById(1);
      await Film.query(mockKnex).insert({ title: 'a' });
      await Film.query(mockKnex).joinRaw('join x').patch({ title: 'b' });

      expect([...calls].sort()).to.eql(names);
      // Without the query that reads the id column on MySQL.
      expect(executed.filter((sql) => !sql.startsWith('show'))).to.eql([
        'select `movies`.* from `movies` where `movies`.`id` = 1',
        "insert into `movies` (`title`) values ('a')",
        "update `movies` join x set `movies`.`title` = 'b'",
      ]);
    });

    it('should decide what the query does', async () => {
      class ArchiveQueryBuilder extends QueryBuilder {
        tableNameFor(...args) {
          return `${super.tableNameFor(...args)}_archive`;
        }

        context(...args) {
          const context = super.context(...args);
          return args.length === 0 ? Object.assign(context, { archived: true }) : context;
        }

        isUpdate() {
          return super.isUpdate() || this.isArchiving === true;
        }
      }

      const contexts = [];
      const Film = class extends modelOf(ArchiveQueryBuilder) {
        $afterFind(context) {
          contexts.push(context.archived);
        }
      };

      await Film.query(mockKnex);
      expect(executed).to.eql(['select `movies_archive`.* from `movies_archive`']);
      expect(contexts).to.eql([true]);

      const query = Film.query(mockKnex);
      expect(query.isFind()).to.be(true);
      query.isArchiving = true;
      expect(query.isFind()).to.be(false);
    });

    it('should be noticed when a plugin put it in the prototype of `QueryBuilder`', () => {
      const { tableRef } = QueryBuilder.prototype;
      class PlainQueryBuilder extends QueryBuilder {}
      class PatchedQueryBuilder extends QueryBuilder {}

      const plain = modelOf(PlainQueryBuilder).query(knex);

      try {
        QueryBuilder.prototype.tableRef = function (...args) {
          return tableRef.apply(this, args);
        };

        const patched = modelOf(PatchedQueryBuilder).query(knex);
        expect(plain.$$fields.hasOwnMethods).to.be(false);
        expect(patched.$$fields.hasOwnMethods).to.be(true);
      } finally {
        QueryBuilder.prototype.tableRef = tableRef;
      }
    });
  });
});
