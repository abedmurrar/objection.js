const expect = require('expect.js');
const Knex = require('knex');
const { Model, ref, val, ModifierNotFoundError } = require('../../../');
const { RelationExpression } = require('../../../lib/queryBuilder/RelationExpression');

// `castTo()` writes its type into the SQL, so it only takes type names. Names
// from a request, like a modifier or a relation, must not find the properties
// that every object has, like `constructor`.
describe('castTo() types and names on Object.prototype', () => {
  const clients = {
    pg: Knex({ client: 'pg' }),
    mysql: Knex({ client: 'mysql2' }),
    sqlite: Knex({ client: 'sqlite3', useNullAsDefault: true }),
  };

  class Pet extends Model {
    static get tableName() {
      return 'pet';
    }

    static get modifiers() {
      return { named: (query) => query.where('name', 'x') };
    }
  }

  class Person extends Model {
    static get tableName() {
      return 'person';
    }

    static get modifiers() {
      return { adult: (query) => query.where('age', '>=', 18) };
    }

    static get relationMappings() {
      return {
        pets: {
          relation: Model.HasManyRelation,
          modelClass: Pet,
          join: { from: 'person.id', to: 'pet.ownerId' },
        },
      };
    }
  }

  after(() => Promise.all(Object.values(clients).map((knex) => knex.destroy())));

  const PROTOTYPE_NAMES = ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf'];

  describe('castTo()', () => {
    const TYPES = {
      integer: 'integer',
      'double precision': 'double precision',
      'varchar(255)': 'varchar(255)',
      'decimal(10, 2)': 'decimal(10, 2)',
      'timestamp(3) with time zone': 'timestamp(3) with time zone',
      'integer[]': 'integer[]',
      'text[][]': 'text[][]',
      'public.mytype': 'public.mytype',
    };

    it('should take type names', () => {
      for (const [type, sql] of Object.entries(TYPES)) {
        const query = Person.query(clients.pg)
          .select(ref('a').castTo(type))
          .where('b', val(1).castTo(type));

        expect(query.toKnexQuery().toString()).to.equal(
          `select CAST("a" AS ${sql}) from "person" where "b" = CAST(1 AS ${sql})`,
        );
      }
    });

    it('should take the MySQL types', () => {
      for (const type of ['signed integer', 'char(10) character set utf8mb4', 'DATETIME(6)']) {
        expect(
          Person.query(clients.mysql).select(ref('a').castTo(type)).toKnexQuery().toString(),
        ).to.contain(`CAST(\`a\` AS ${type})`);
      }
    });

    const PAYLOADS = [
      'int) or 1=1 --',
      'int); drop table person; --',
      'int) or (1=1',
      'int /* x */',
      'int -- x',
      "char(1) '",
      'char(x)',
      'int\n) or 1=1',
      'int;',
      '',
      ' int',
      'int ',
    ];

    it('should throw for anything else, before the SQL is built', () => {
      for (const type of [...PAYLOADS, null, undefined, 1, {}]) {
        for (const builder of [() => ref('a'), () => val(1)]) {
          expect(() => builder().castTo(type)).to.throwException((err) => {
            expect(err.message).to.contain('is not an SQL type name');
          });
        }
      }
    });

    it('should not change the casts of the cast methods', () => {
      for (const [knex, quote] of [
        [clients.pg, '"'],
        [clients.sqlite, '`'],
      ]) {
        const sql = Person.query(knex)
          .select(
            ref('a').castText(),
            ref('a').castInt(),
            ref('a').castBigInt(),
            ref('a').castFloat(),
            ref('a').castDecimal(),
            ref('a').castReal(),
            ref('a').castBool(),
          )
          .toKnexQuery()
          .toString();

        for (const type of ['text', 'integer', 'bigint', 'float', 'decimal', 'real', 'boolean']) {
          expect(sql).to.contain(`CAST(${quote}a${quote} AS ${type})`);
        }
      }
    });
  });

  describe('modifiers', () => {
    it('modify() should throw for a name on Object.prototype', () => {
      for (const name of PROTOTYPE_NAMES) {
        expect(() => Person.query(clients.pg).modify(name)).to.throwException((err) => {
          expect(err).to.be.a(ModifierNotFoundError);
        });
      }
    });

    it('modify() should still find the modifiers of the model', () => {
      expect(Person.query(clients.pg).modify('adult').toKnexQuery().toString()).to.equal(
        'select "person".* from "person" where "age" >= 18',
      );
    });

    it('modifiers() of a query should not find a name on Object.prototype', () => {
      for (const name of PROTOTYPE_NAMES) {
        expect(() =>
          Person.query(clients.pg)
            .modifiers({ mine: (query) => query.where('a', 1) })
            .modify(name),
        ).to.throwException((err) => {
          expect(err).to.be.a(ModifierNotFoundError);
        });
      }
    });
  });

  describe('relations', () => {
    it('a relation expression should parse a name on Object.prototype', () => {
      for (const name of PROTOTYPE_NAMES) {
        expect(RelationExpression.create(name).node.$childNames).to.eql([name]);
        expect(RelationExpression.create(`[pets, ${name}]`).node.$childNames).to.eql([
          'pets',
          name,
        ]);
      }
    });

    it('should throw "unknown relation" for a name on Object.prototype', () => {
      for (const name of PROTOTYPE_NAMES) {
        expect(Person.getRelationUnsafe(name)).to.be(null);

        for (const query of [
          () => Person.query(clients.pg).withGraphJoined(name).toKnexQuery(),
          () => Person.query(clients.pg).joinRelated(name).toKnexQuery(),
          () => Person.relatedQuery(name),
        ]) {
          expect(query).to.throwException((err) => {
            expect(err.message).to.match(/unknown relation|doesn't have relation/);
          });
        }
      }
    });

    it('withGraphFetched() should throw "unknown relation" for a name on Object.prototype', async () => {
      for (const name of PROTOTYPE_NAMES) {
        const err = await Person.query(clients.sqlite)
          .withGraphFetched(name)
          .then(
            () => null,
            (err) => err,
          );

        expect(err.message).to.contain(`unknown relation "${name}"`);
      }
    });
  });
});
