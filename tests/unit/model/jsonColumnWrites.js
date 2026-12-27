const Knex = require('knex');
const expect = require('expect.js');
const { Model, raw, snakeCaseMappers } = require('../../../');
const knexMocker = require('../../../testUtils/mockKnex');

// `$toDatabaseJson()` turns the JSON attributes into strings. It doesn't copy a
// plain value first, and an update converts its model only once.
describe('writing JSON columns', () => {
  let mockKnex;
  let executed;

  before(() => {
    mockKnex = knexMocker(Knex({ client: 'pg' }), function (mock, oldImpl, args) {
      executed.push(this.toString());
      const promise = Promise.resolve(1);
      return promise.then.apply(promise, args);
    });
  });

  beforeEach(() => {
    executed = [];
  });

  class Person extends Model {
    static tableName = 'person';
    static jsonAttributes = ['meta'];
  }

  // Its values are copied, as they were for every class: a
  // `$formatDatabaseJson()` can change what it's given.
  class CopyingPerson extends Person {
    $formatDatabaseJson(json) {
      return super.$formatDatabaseJson(json);
    }
  }

  function columnOf(modelClass, meta) {
    const model = new modelClass();
    model.meta = meta;
    return model.$toDatabaseJson().meta;
  }

  class Point {
    constructor() {
      this.x = 1;
    }
  }

  class Celsius {
    constructor() {
      this.degrees = 20;
    }

    toJSON() {
      return `${this.degrees} C`;
    }
  }

  const failure = () => Object.assign(new Error('failed'), { code: 'E1' });
  const VALUES = {
    'an object': () => ({ a: 1, b: { c: [1, 'two', null, { d: true }] } }),
    'an array': () => [1, [2, { a: 3 }], { b: 4 }],
    'an array with holes': () => Object.assign(new Array(3), { 0: 1, 2: 3 }),
    'undefined and functions': () => ({ a: undefined, b: () => 1, c: [undefined, () => 1] }),
    'a date': () => new Date(0),
    'dates inside': () => ({ a: new Date(0), b: [new Date(0)] }),
    'an error': failure,
    'an error in an array': () => [failure()],
    'an error in an object': () => ({ error: failure() }),
    'a class instance': () => new Point(),
    'class instances inside': () => ({ a: new Point(), b: [new Point()] }),
    'a class instance with toJSON()': () => new Celsius(),
    'class instances with toJSON() inside': () => ({ a: new Celsius(), b: [new Celsius()] }),
    'an own toJSON()': () => ({ a: 1, toJSON: () => ({ b: 2 }) }),
    'a Map and a Set': () => ({ a: new Map([['b', 1]]), c: new Set([1]) }),
    'a buffer inside': () => ({ a: Buffer.from('b') }),
    'an object without a prototype': () => Object.assign(Object.create(null), { a: 1 }),
    'an object with a tag': () => ({ a: 1, [Symbol.toStringTag]: 'Tagged' }),
    'a __proto__ key': () => JSON.parse('{"a":1,"__proto__":{"b":2}}'),
    'a constructor key': () => ({ constructor: 'a', b: 1 }),
    'a model': () => Person.fromJson({ id: 1, meta: { a: 1 } }),
    'models in an array': () => [Person.fromJson({ id: 1, meta: { a: 1 } })],
    'a model in an object': () => ({ person: Person.fromJson({ id: 1, meta: { a: 1 } }) }),
    'a string': () => 'text',
    'a number': () => 7,
    null: () => null,
  };

  for (const [name, create] of Object.entries(VALUES)) {
    it(`should write the same string without the copy: ${name}`, () => {
      expect(columnOf(Person, create())).to.equal(columnOf(CopyingPerson, create()));
    });
  }

  it("should call the toJSON() of the value itself, which can read what a copy doesn't have", () => {
    class Money {
      #amount = 5;

      toJSON() {
        return this.#amount;
      }
    }

    const child = Person.fromJson({ id: 1, secret: 'a' });
    child.$omitFromJson(['secret']);

    expect(columnOf(Person, { price: new Money() })).to.equal('{"price":5}');
    expect(columnOf(Person, { child })).to.equal('{"child":{"id":1}}');
  });

  it('should still give $formatDatabaseJson() a copy', () => {
    class Masked extends Person {
      $formatDatabaseJson(json) {
        json.meta.secret = '***';
        return super.$formatDatabaseJson(json);
      }
    }

    const model = Masked.fromJson({ meta: { secret: 'a' } });

    expect(model.$toDatabaseJson().meta).to.equal('{"secret":"***"}');
    expect(model.meta.secret).to.equal('a');
  });

  it('should still copy the values of other columns', () => {
    const tags = ['a'];
    const json = Person.fromJson({ tags }).$toDatabaseJson();

    expect(json.tags).to.eql(tags);
    expect(json.tags).not.to.equal(tags);
  });

  it('should convert the value of an update once', async () => {
    let conversions = 0;
    const meta = {
      toJSON() {
        ++conversions;
        return { a: 1 };
      },
    };

    await Person.query(mockKnex).findById(1).patch({ meta });

    expect(executed).to.eql(['update "person" set "meta" = \'{"a":1}\' where "person"."id" = 1']);
    expect(conversions).to.equal(1);
  });

  describe('an update', () => {
    async function expectNoQuery(query) {
      expect(await query).to.equal(0);
      expect(executed).to.eql([]);
    }

    it('should run for a value, a raw() value and a mapped column', async () => {
      class SnakeCased extends Person {
        static columnNameMappers = snakeCaseMappers();
      }

      expect(await Person.query(mockKnex).findById(1).patch({ age: 1 })).to.equal(1);
      await Person.query(mockKnex)
        .findById(1)
        .patch({ age: raw('age + 1') });
      await SnakeCased.query(mockKnex).findById(1).patch({ firstName: 'a' });

      expect(executed).to.eql([
        'update "person" set "age" = 1 where "person"."id" = 1',
        'update "person" set "age" = age + 1 where "person"."id" = 1',
        'update "person" set "first_name" = \'a\' where "person"."id" = 1',
      ]);
    });

    it('should not run without a value', async () => {
      await expectNoQuery(Person.query(mockKnex).findById(1).patch({}));
      await expectNoQuery(Person.query(mockKnex).findById(1).patch({ age: undefined }));
    });

    it('should not run when only a relation is given', async () => {
      class Parent extends Person {
        static relationMappings = {
          children: {
            relation: Model.HasManyRelation,
            modelClass: Person,
            join: { from: 'person.id', to: 'person.parentId' },
          },
        };
      }

      await expectNoQuery(
        Parent.query(mockKnex)
          .findById(1)
          .patch({ children: [{ age: 1 }] }),
      );
    });

    it('should not run when every value is omitted', async () => {
      const person = Person.fromJson({ age: 1, size: raw('1') }, { patch: true });
      person.$omitFromDatabaseJson(['age', 'size']);

      await expectNoQuery(Person.query(mockKnex).findById(1).patch(person));
    });

    it('should not run when the class drops every column', async () => {
      class Formatted extends Person {
        $formatDatabaseJson() {
          return {};
        }
      }

      class Mapped extends Person {
        static columnNameMappers = { parse: (json) => json, format: () => ({}) };
      }

      class Generated extends Person {
        static generatedColumns = ['age'];
      }

      class Picked extends Person {
        static pickJsonSchemaProperties = true;
        static jsonSchema = { type: 'object', properties: { name: { type: 'string' } } };
      }

      for (const modelClass of [Formatted, Mapped, Generated, Picked]) {
        await expectNoQuery(modelClass.query(mockKnex).findById(1).patch({ age: 1 }));
      }
    });
  });
});
