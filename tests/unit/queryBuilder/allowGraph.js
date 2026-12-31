const Knex = require('knex');
const expect = require('expect.js');
const { Model, RelationExpression, ValidationError } = require('../../../');
const knexMocker = require('../../../testUtils/mockKnex');

// `allowGraph()` is what keeps the relations that a request asks for to the
// ones it may load. `*`, and a recursive node at the root, have no children,
// so they were taken for an empty expression and weren't checked.
describe('allowGraph() with expressions that have no children', () => {
  let queries;
  let Movie;

  beforeEach(() => {
    queries = [];

    const mockKnex = knexMocker(Knex({ client: 'mysql2' }), function (mock, oldImpl, args) {
      queries.push(this.toString());
      const promise = Promise.resolve([]);
      return promise.then.apply(promise, args);
    });

    Movie = class Movie extends Model {
      static tableName = 'movies';

      static get relationMappings() {
        const relation = {
          relation: Model.BelongsToOneRelation,
          modelClass: Movie,
          join: { from: 'movies.otherId', to: 'movies.id' },
        };

        return { sequel: relation, secret: relation };
      }
    };

    Movie.knex(mockKnex);
  });

  const nodes = (childNames) => ({
    $name: null,
    $relation: null,
    $modify: [],
    $recursive: false,
    $allRecursive: false,
    $childNames: childNames,
  });

  const RENAMED = { sequel: { $relation: 'secret' } };
  // Its models would be in `secret`.
  const NAMED = { sequel: { $name: 'secret' } };

  const NOT_ALLOWED = [
    '*',
    ' * ',
    { $allRecursive: true },
    { $allRecursive: true, $childNames: [] },
    { $relation: 'secret', $recursive: 2 },
    { $relation: 'secret', $recursive: true },
    { $relation: 'sequel', $recursive: true, $childNames: [] },
    'secret',
    'sequel.*',
    'sequel.^',
    'sequel.secret',
    { sequel: { $allRecursive: true } },
    RENAMED,
    NAMED,
    { sequel: { $recursive: 2 } },
  ];

  // The JSON of a request with the marker of a parsed expression.
  const MARKED = [
    { isObjectionRelationExpression: true, node: { ...nodes([]), $allRecursive: true } },
    { isObjectionRelationExpression: true, numChildren: 0, node: nodes(['secret']) },
    {
      isObjectionRelationExpression: true,
      node: {
        ...nodes(['sequel']),
        // An empty string has no children for the check, and `secret` after it.
        sequel: {
          ...nodes(''),
          $name: 'sequel',
          $relation: 'sequel',
          secret: { ...nodes([]), $name: 'secret', $relation: 'secret' },
        },
      },
    },
  ];

  async function expectRejected(query) {
    let error;

    try {
      await query();
    } catch (err) {
      error = err;
    }

    expect(error).to.be.a(ValidationError);
    expect(queries).to.eql([]);
    return error;
  }

  for (const method of ['withGraphFetched', 'withGraphJoined']) {
    describe(method, () => {
      for (const expr of NOT_ALLOWED) {
        it(`should reject ${JSON.stringify(expr)}`, async () => {
          for (const query of [
            () => Movie.query().allowGraph('sequel')[method](expr),
            () => Movie.query()[method](expr).allowGraph('sequel'),
            () => Movie.query().allowGraph('')[method](expr),
          ]) {
            expect((await expectRejected(query)).type).to.equal('UnallowedRelation');
          }
        });
      }

      for (const expr of NOT_ALLOWED.filter((it) => it !== RENAMED && it !== NAMED)) {
        it(`should reject ${JSON.stringify(expr)} merged with an allowed one`, async () => {
          const query = () => Movie.query().allowGraph('sequel')[method]('sequel')[method](expr);
          expect((await expectRejected(query)).type).to.equal('UnallowedRelation');
        });
      }

      it('should keep the relation of a name when it merges another one into it', () => {
        const query = Movie.query().allowGraph('sequel')[method]('sequel')[method](RENAMED);
        expect(query.graphExpressionObject().sequel.$relation).to.equal('sequel');
      });

      it('should keep the name of a relation when it merges it with another name', () => {
        const query = Movie.query().allowGraph('sequel')[method]('sequel')[method](NAMED);
        expect(query.graphExpressionObject().sequel.$name).to.equal('sequel');
      });

      // `JSON.stringify()` calls `toJSON()`, and `$formatJson()` can hide columns.
      for (const name of ['toJSON', '$formatJson', '$$omitFromJson', 'constructor', '__proto__']) {
        it(`should reject a relation in the place of ${name}`, async () => {
          const alias = { $relation: 'sequel' };

          for (const expr of [
            { sequel: { $name: name } },
            ...(name[0] === '$' ? [] : [JSON.parse(`{ "${name}": ${JSON.stringify(alias)} }`)]),
            `sequel as ${name}`,
            `sequel.sequel as ${name}`,
          ]) {
            for (const query of [
              () => Movie.query()[method](expr),
              () => Movie.query().allowGraph('*')[method](expr),
              () => Movie.query().allowGraph('sequel.*')[method](expr),
            ]) {
              expect((await expectRejected(query)).type).to.equal('RelationExpression');
            }
          }
        });
      }

      for (const expr of MARKED) {
        it(`should reject ${JSON.stringify(expr)}`, async () => {
          await expectRejected(() => Movie.query().allowGraph('sequel')[method](expr));
          await expectRejected(() =>
            Movie.query().allowGraph('sequel')[method]('sequel')[method](expr),
          );
        });
      }
    });
  }

  it('should reject another relation with the name of an allowed one', async () => {
    for (const allowed of ['sequel', 'sequel.*', 'sequel.^', 'sequel.sequel']) {
      for (const expr of [
        'secret as sequel',
        'secret as sequel.*',
        'secret as sequel.^',
        { sequel: { $relation: 'secret' } },
        { sequel: { $relation: 'secret', $allRecursive: true } },
      ]) {
        for (const method of ['withGraphFetched', 'withGraphJoined']) {
          const query = () => Movie.query().allowGraph(allowed)[method](expr);
          expect((await expectRejected(query)).type).to.equal('UnallowedRelation');
        }
      }
    }
  });

  it('should not allow the relations below another relation with the same name', async () => {
    for (const [first, second, expr] of [
      ['sequel as next', 'secret as next.secret', 'sequel as next.secret'],
      ['sequel as next', 'secret as next.*', 'sequel as next.secret'],
      ['sequel as next', 'secret as next.^', 'sequel as next.^2'],
      ['sequel as next.sequel', 'secret as next.^3.secret', 'sequel as next.secret'],
      ['sequel.sequel as next', 'sequel.secret as next.secret', 'sequel.sequel as next.secret'],
    ]) {
      for (const method of ['withGraphFetched', 'withGraphJoined']) {
        const query = () => Movie.query().allowGraph(first).allowGraph(second)[method](expr);
        expect((await expectRejected(query)).type).to.equal('UnallowedRelation');
      }

      // The first one is still allowed.
      await Movie.query().allowGraph(first).allowGraph(second).withGraphFetched(first);
      expect(queries.splice(0)).to.have.length(1);
    }
  });

  it('should reject the count of a query that joins them', async () => {
    for (const expr of NOT_ALLOWED) {
      const query = () => Movie.query().allowGraph('sequel').withGraphJoined(expr);

      expect((await expectRejected(() => query().resultSize())).type).to.equal('UnallowedRelation');
      expect((await expectRejected(() => query().page(0, 10))).type).to.equal('UnallowedRelation');
    }
  });

  for (const [allowed, expr] of [
    ['*', '*'],
    ['*', 'secret.sequel'],
    ['*', { $relation: 'secret', $recursive: 2 }],
    ['sequel.*', 'sequel.*'],
    ['sequel.^', 'sequel.^3'],
    ['sequel', 'sequel'],
    ['sequel', RelationExpression.create('sequel')],
    ['sequel', ''],
    ['sequel', {}],
    ['', ''],
  ]) {
    it(`allowGraph(${JSON.stringify(allowed)}) should allow ${JSON.stringify(expr)}`, async () => {
      await Movie.query().allowGraph(allowed).withGraphFetched(expr);
      expect(queries).to.have.length(1);
    });
  }

  it('hasWithGraph() and graphExpressionObject() should see them', () => {
    for (const expr of ['*', { $relation: 'secret', $recursive: 2 }, 'secret']) {
      const query = Movie.query().withGraphFetched(expr);

      expect(query.hasWithGraph()).to.equal(true);
      expect(query.graphExpressionObject()).to.be.an('object');
    }

    for (const expr of ['', {}, { $relation: 'secret', $recursive: 1 }]) {
      const query = Movie.query().withGraphFetched(expr);

      expect(query.hasWithGraph()).to.equal(false);
      expect(query.graphExpressionObject()).to.equal(null);
    }
  });
});
