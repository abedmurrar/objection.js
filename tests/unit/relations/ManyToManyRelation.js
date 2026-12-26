const { sortBy } = require('../../../testUtils/testUtils');
const Knex = require('knex');
const expect = require('expect.js');
const objection = require('../../../');
const { isFunction } = require('../../../lib/utils/objectUtils');
const knexMocker = require('../../../testUtils/mockKnex');
const RelationOwner = require('../../../lib/relations/RelationOwner').RelationOwner;

const Model = objection.Model;
const QueryBuilder = objection.QueryBuilder;
const ManyToManyRelation = objection.ManyToManyRelation;

describe('ManyToManyRelation', () => {
  let mockKnexQueryResults = [];
  let executedQueries = [];
  let mockKnex = null;

  let OwnerModel = null;
  let RelatedModel = null;
  let JoinModel = null;

  let relation;
  let compositeKeyRelation;

  beforeEach(() => {
    const knex = Knex({ client: 'pg' });

    mockKnex = knexMocker(knex, function (mock, oldImpl, args) {
      executedQueries.push(this.toString());

      const result = mockKnexQueryResults.shift() || [];
      const promise = Promise.resolve(result);

      return promise.then.apply(promise, args);
    });
  });

  beforeEach(() => {
    mockKnexQueryResults = [];
    executedQueries = [];

    OwnerModel = class OwnerModel extends Model {
      static get tableName() {
        return 'OwnerModel';
      }
    };

    RelatedModel = class RelatedModel extends Model {
      static get tableName() {
        return 'RelatedModel';
      }

      static get modifiers() {
        return {
          modifier: (builder) => builder.where('filteredProperty', true),
        };
      }
    };

    JoinModel = class JoinModel extends Model {
      static get tableName() {
        return 'JoinModel';
      }
    };

    OwnerModel.knex(mockKnex);
    RelatedModel.knex(mockKnex);
    JoinModel.knex(mockKnex);
  });

  beforeEach(() => {
    relation = new ManyToManyRelation('nameOfOurRelation', OwnerModel);
    relation.setMapping({
      modelClass: RelatedModel,
      relation: ManyToManyRelation,
      join: {
        from: 'OwnerModel.oid',
        through: {
          from: 'JoinModel.ownerId',
          to: 'JoinModel.relatedId',
          extra: ['extra1', 'extra2'],
        },
        to: 'RelatedModel.rid',
      },
    });

    compositeKeyRelation = new ManyToManyRelation('nameOfOurRelation', OwnerModel);
    compositeKeyRelation.setMapping({
      modelClass: RelatedModel,
      relation: ManyToManyRelation,
      join: {
        from: ['OwnerModel.aid', 'OwnerModel.bid'],
        through: {
          from: ['JoinModel.ownerAId', 'JoinModel.ownerBId'],
          to: ['JoinModel.relatedCId', 'JoinModel.relatedDId'],
        },
        to: ['RelatedModel.cid', 'RelatedModel.did'],
      },
    });
  });

  it('should accept a join table in join.through object', () => {
    const relation = new ManyToManyRelation('testRelation', OwnerModel);

    relation.setMapping({
      relation: ManyToManyRelation,
      modelClass: RelatedModel,
      join: {
        from: 'OwnerModel.id',
        through: {
          from: 'JoinModel.ownerId',
          to: 'JoinModel.relatedId',
        },
        to: 'RelatedModel.ownerId',
      },
    });

    expect(relation.joinTable).to.equal('JoinModel');
    expect(relation.joinTableOwnerProp.cols).to.eql(['ownerId']);
    expect(relation.joinTableRelatedProp.cols).to.eql(['relatedId']);
  });

  it('should accept a join model in join.through object', () => {
    const relation = new ManyToManyRelation('testRelation', OwnerModel);

    relation.setMapping({
      relation: ManyToManyRelation,
      modelClass: RelatedModel,
      join: {
        from: 'OwnerModel.id',
        through: {
          modelClass: JoinModel,
          from: 'JoinModel.ownerId',
          to: 'JoinModel.relatedId',
        },
        to: 'RelatedModel.ownerId',
      },
    });

    expect(relation.joinTable).to.equal('JoinModel');
    expect(relation.joinTableOwnerProp.cols).to.eql(['ownerId']);
    expect(relation.joinTableRelatedProp.props).to.eql(['relatedId']);
    expect(isSubclassOf(relation.joinModelClass, JoinModel)).to.equal(true);
  });

  it('should accept an absolute file path to a join model in join.through object', () => {
    const relation = new ManyToManyRelation('testRelation', OwnerModel);

    relation.setMapping({
      relation: ManyToManyRelation,
      modelClass: RelatedModel,
      join: {
        from: 'OwnerModel.id',
        through: {
          modelClass: __dirname + '/files/JoinModel',
          from: 'JoinModel.ownerId',
          to: 'JoinModel.relatedId',
        },
        to: 'RelatedModel.ownerId',
      },
    });

    expect(relation.joinTable).to.equal('JoinModel');
    expect(relation.joinTableOwnerProp.cols).to.eql(['ownerId']);
    expect(relation.joinTableRelatedProp.cols).to.eql(['relatedId']);
    expect(isSubclassOf(relation.joinModelClass, require('./files/JoinModel'))).to.equal(true);
  });

  it('should accept a composite keys in join.through object (1)', () => {
    const relation = new ManyToManyRelation('testRelation', OwnerModel);

    relation.setMapping({
      relation: ManyToManyRelation,
      modelClass: RelatedModel,
      join: {
        from: ['OwnerModel.name', 'OwnerModel.dateOfBirth'],
        through: {
          from: ['JoinModel.ownerName', 'JoinModel.ownerDateOfBirth'],
          to: 'JoinModel.relatedId',
        },
        to: 'RelatedModel.ownerId',
      },
    });

    expect(relation.joinTable).to.equal('JoinModel');
    expect(relation.joinTableOwnerProp.cols).to.eql(['ownerName', 'ownerDateOfBirth']);
    expect(relation.joinTableRelatedProp.cols).to.eql(['relatedId']);
  });

  it('should accept a composite keys in join.through object (2)', () => {
    const relation = new ManyToManyRelation('testRelation', OwnerModel);

    relation.setMapping({
      relation: ManyToManyRelation,
      modelClass: RelatedModel,
      join: {
        from: ['OwnerModel.name', 'OwnerModel.dateOfBirth'],
        through: {
          from: ['JoinModel.ownerName', 'JoinModel.ownerDateOfBirth'],
          to: ['JoinModel.relatedA', 'JoinModel.relatedB'],
        },
        to: ['RelatedModel.A', 'RelatedModel.B'],
      },
    });

    expect(relation.joinTable).to.equal('JoinModel');
    expect(relation.joinTableOwnerProp.cols).to.eql(['ownerName', 'ownerDateOfBirth']);
    expect(relation.joinTableRelatedProp.cols).to.eql(['relatedA', 'relatedB']);
  });

  it('should accept an array in through.extra', () => {
    const relation = new ManyToManyRelation('testRelation', OwnerModel);

    relation.setMapping({
      relation: ManyToManyRelation,
      modelClass: RelatedModel,
      join: {
        from: 'OwnerModel.id',
        through: {
          from: 'JoinModel.ownerId',
          to: 'JoinModel.relatedId',
          extra: ['extra1', 'extra2'],
        },
        to: 'RelatedModel.ownerId',
      },
    });

    expect(relation.joinTableExtras[0].joinTableCol).to.equal('extra1');
    expect(relation.joinTableExtras[1].joinTableCol).to.equal('extra2');
  });

  it('should accept a string in through.extra', () => {
    const relation = new ManyToManyRelation('testRelation', OwnerModel);

    relation.setMapping({
      relation: ManyToManyRelation,
      modelClass: RelatedModel,
      join: {
        from: 'OwnerModel.id',
        through: {
          from: 'JoinModel.ownerId',
          to: 'JoinModel.relatedId',
          extra: 'extra1',
        },
        to: 'RelatedModel.ownerId',
      },
    });

    expect(relation.joinTableExtras[0].joinTableCol).to.equal('extra1');
  });

  it('should accept an object in through.extra', () => {
    const relation = new ManyToManyRelation('testRelation', OwnerModel);

    relation.setMapping({
      relation: ManyToManyRelation,
      modelClass: RelatedModel,
      join: {
        from: 'OwnerModel.id',
        through: {
          from: 'JoinModel.ownerId',
          to: 'JoinModel.relatedId',
          extra: {
            extra1: 'extraColumn',
          },
        },
        to: 'RelatedModel.ownerId',
      },
    });

    expect(relation.joinTableExtras[0].joinTableCol).to.equal('extraColumn');
    expect(relation.joinTableExtras[0].joinTableProp).to.equal('extraColumn');
    expect(relation.joinTableExtras[0].aliasCol).to.equal('extra1');
  });

  it('should fail if join.through.modelClass is not a subclass of Model', () => {
    const relation = new ManyToManyRelation('testRelation', OwnerModel);

    expect(() => {
      relation.setMapping({
        relation: ManyToManyRelation,
        modelClass: RelatedModel,
        join: {
          from: 'RelatedModel.ownerId',
          through: {
            modelClass: function () {},
            from: 'JoinModel.relatedId',
            to: 'JoinModel.ownerId',
          },
          to: 'OwnerModel.id',
        },
      });
    }).to.throwException((err) => {
      expect(err.message).to.equal(
        'OwnerModel.relationMappings.testRelation: join.through.modelClass: is not a subclass of Model or a file path to a module that exports one. You may be dealing with a require loop. See the documentation section about require loops.',
      );
    });
  });

  it('should fail if join.through.modelClass is an invalid path', () => {
    const relation = new ManyToManyRelation('testRelation', OwnerModel);

    expect(() => {
      relation.setMapping({
        relation: ManyToManyRelation,
        modelClass: RelatedModel,
        join: {
          from: 'RelatedModel.ownerId',
          through: {
            modelClass: '/not/a/path/to/a/model',
            from: 'JoinModel.relatedId',
            to: 'JoinModel.ownerId',
          },
          to: 'OwnerModel.id',
        },
      });
    }).to.throwException((err) => {
      expect(err.message).to.contain(
        "OwnerModel.relationMappings.testRelation: Cannot find module '/not/a/path/to/a/model'",
      );
    });
  });

  it('should fail if join.through.to is missing', () => {
    const relation = new ManyToManyRelation('testRelation', OwnerModel);

    expect(() => {
      relation.setMapping({
        relation: ManyToManyRelation,
        modelClass: RelatedModel,
        join: {
          from: 'RelatedModel.ownerId',
          through: {
            from: 'JoinModel.relatedId',
          },
          to: 'OwnerModel.id',
        },
      });
    }).to.throwException((err) => {
      expect(err.message).to.contain(
        'OwnerModel.relationMappings.testRelation: join.through must be an object that describes the join table. For example: {from: "JoinTable.someId", to: "JoinTable.someOtherId"}',
      );
    });
  });

  it('should fail if join.through.from is missing', () => {
    const relation = new ManyToManyRelation('testRelation', OwnerModel);

    expect(() => {
      relation.setMapping({
        relation: ManyToManyRelation,
        modelClass: RelatedModel,
        join: {
          from: 'RelatedModel.ownerId',
          through: {
            to: 'JoinModel.ownerId',
          },
          to: 'OwnerModel.id',
        },
      });
    }).to.throwException((err) => {
      expect(err.message).to.contain(
        'OwnerModel.relationMappings.testRelation: join.through must be an object that describes the join table. For example: {from: "JoinTable.someId", to: "JoinTable.someOtherId"}',
      );
    });
  });

  it('join.through.from should have format joinTable.columnName', () => {
    const relation = new ManyToManyRelation('testRelation', OwnerModel);

    expect(() => {
      relation.setMapping({
        relation: ManyToManyRelation,
        modelClass: RelatedModel,
        join: {
          from: 'RelatedModel.ownerId',
          through: {
            from: 'relatedId',
            to: 'JoinModel.ownerId',
          },
          to: 'OwnerModel.id',
        },
      });
    }).to.throwException((err) => {
      expect(err.message).to.contain(
        'OwnerModel.relationMappings.testRelation: join.through.from must have format JoinTable.columnName. For example "JoinTable.someId" or in case of composite key ["JoinTable.a", "JoinTable.b"].',
      );
    });
  });

  it('join.through.to should have format JoinModel.columnName', () => {
    const relation = new ManyToManyRelation('testRelation', OwnerModel);

    expect(() => {
      relation.setMapping({
        relation: ManyToManyRelation,
        modelClass: RelatedModel,
        join: {
          from: 'RelatedModel.ownerId',
          through: {
            from: 'JoinModel.relatedId',
            to: 'ownerId',
          },
          to: 'OwnerModel.id',
        },
      });
    }).to.throwException((err) => {
      expect(err.message).to.contain(
        'OwnerModel.relationMappings.testRelation: join.through.to must have format JoinTable.columnName. For example "JoinTable.someId" or in case of composite key ["JoinTable.a", "JoinTable.b"].',
      );
    });
  });

  it('join.through `to` and `from` should point to the same table', () => {
    const relation = new ManyToManyRelation('testRelation', OwnerModel);

    expect(() => {
      relation.setMapping({
        relation: ManyToManyRelation,
        modelClass: RelatedModel,
        join: {
          from: 'RelatedModel.ownerId',
          through: {
            from: 'JoinModel.relatedId',
            to: 'OtherTable.ownerId',
          },
          to: 'OwnerModel.id',
        },
      });
    }).to.throwException((err) => {
      expect(err.message).to.contain(
        'OwnerModel.relationMappings.testRelation: join.through `from` and `to` must point to the same join table.',
      );
    });
  });

  it('should accept a modifier in join.through', () => {
    // modifier defined in join.through.modify
    const modifier = (builder) => builder.where('someColumn', 'foo');
    createJoinThroughModifiedRelation(modifier);

    expect(relation.joinTableModify).to.be.a(Function);

    // test also join.through.filter
    const relationFilter = new ManyToManyRelation('testRelation', OwnerModel);
    relationFilter.setMapping({
      relation: ManyToManyRelation,
      modelClass: RelatedModel,
      join: {
        from: 'OwnerModel.id',
        through: {
          from: 'JoinModel.ownerId',
          to: 'JoinModel.relatedId',
          filter: modifier,
        },
        to: 'RelatedModel.ownerId',
      },
    });

    expect(relationFilter.joinTableModify).to.be.a(Function);
  });

  it('should keep the join.through modifier in clones, which bindKnex() uses', () => {
    const modifier = (builder) => builder.where('someColumn', 'foo');
    createJoinThroughModifiedRelation(modifier);

    expect(relation.clone().joinTableModify).to.equal(relation.joinTableModify);
  });

  describe('find', () => {
    it('should generate a find query', () => {
      const owner = OwnerModel.fromJson({ oid: 666 });
      const expectedResult = [
        { a: 1, objectiontmpjoin0: 666 },
        { a: 2, objectiontmpjoin0: 666 },
      ];

      mockKnexQueryResults = [expectedResult];

      const builder = QueryBuilder.forClass(RelatedModel)
        .where('name', 'Teppo')
        .orWhere('age', '>', 60)
        .findOperationFactory((builder) => {
          return relation.find(builder, RelationOwner.create(owner));
        });

      return builder.then((result) => {
        expect(result).to.have.length(2);
        expect(result).to.eql(expectedResult);
        expect(owner.nameOfOurRelation).to.eql(expectedResult);
        expect(result[0]).to.be.a(RelatedModel);
        expect(result[1]).to.be.a(RelatedModel);

        expect(executedQueries).to.have.length(1);
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(
          [
            'select "RelatedModel".*, "JoinModel"."extra1" as "extra1", "JoinModel"."extra2" as "extra2", "JoinModel"."ownerId" as "objectiontmpjoin0"',
            'from "RelatedModel"',
            'inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId"',
            'where "JoinModel"."ownerId" in (666)',
            'and ("name" = \'Teppo\'',
            'or "age" > 60)',
          ].join(' '),
        );
      });
    });

    it('should generate a find query (composite key)', () => {
      const owner = OwnerModel.fromJson({ aid: 11, bid: 22 });
      const expectedResult = [
        { a: 1, objectiontmpjoin0: 11, objectiontmpjoin1: 22 },
        { a: 2, objectiontmpjoin0: 11, objectiontmpjoin1: 22 },
      ];

      mockKnexQueryResults = [expectedResult];

      const builder = QueryBuilder.forClass(RelatedModel)
        .where('name', 'Teppo')
        .orWhere('age', '>', 60)
        .findOperationFactory((builder) => {
          return compositeKeyRelation.find(builder, RelationOwner.create(owner));
        });

      return builder.then((result) => {
        expect(result).to.have.length(2);
        expect(result).to.eql(expectedResult);
        expect(owner.nameOfOurRelation).to.eql(expectedResult);
        expect(result[0]).to.be.a(RelatedModel);
        expect(result[1]).to.be.a(RelatedModel);

        expect(executedQueries).to.have.length(1);
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(
          [
            'select "RelatedModel".*, "JoinModel"."ownerAId" as "objectiontmpjoin0", "JoinModel"."ownerBId" as "objectiontmpjoin1"',
            'from "RelatedModel"',
            'inner join "JoinModel" on "RelatedModel"."cid" = "JoinModel"."relatedCId" and "RelatedModel"."did" = "JoinModel"."relatedDId"',
            'where ("JoinModel"."ownerAId", "JoinModel"."ownerBId") in ((11, 22))',
            'and ("name" = \'Teppo\'',
            'or "age" > 60)',
          ].join(' '),
        );
      });
    });

    it('should find for multiple owners', () => {
      const owners = [OwnerModel.fromJson({ oid: 666 }), OwnerModel.fromJson({ oid: 667 })];

      const expectedResult = [
        { a: 1, objectiontmpjoin0: 666 },
        { a: 2, objectiontmpjoin0: 666 },
        { a: 3, objectiontmpjoin0: 667 },
        { a: 4, objectiontmpjoin0: 667 },
      ];

      mockKnexQueryResults = [expectedResult];

      const builder = QueryBuilder.forClass(RelatedModel)
        .where('name', 'Teppo')
        .orWhere('age', '>', 60)
        .findOperationFactory(function () {
          return relation.find(this, RelationOwner.create(owners));
        });

      return builder.then((result) => {
        expect(result).to.have.length(4);
        expect(result).to.eql(expectedResult);
        expect(owners[0].nameOfOurRelation).to.eql([{ a: 1 }, { a: 2 }]);
        expect(owners[1].nameOfOurRelation).to.eql([{ a: 3 }, { a: 4 }]);
        expect(result[0]).to.be.a(RelatedModel);
        expect(result[1]).to.be.a(RelatedModel);
        expect(result[2]).to.be.a(RelatedModel);
        expect(result[3]).to.be.a(RelatedModel);

        expect(executedQueries).to.have.length(1);
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(
          [
            'select "RelatedModel".*, "JoinModel"."extra1" as "extra1", "JoinModel"."extra2" as "extra2", "JoinModel"."ownerId" as "objectiontmpjoin0"',
            'from "RelatedModel"',
            'inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId"',
            'where "JoinModel"."ownerId" = any(\'{666,667}\')',
            'and ("name" = \'Teppo\'',
            'or "age" > 60)',
          ].join(' '),
        );
      });
    });

    it('should find for multiple owners (composite key)', () => {
      const owners = [
        OwnerModel.fromJson({ aid: 11, bid: 22 }),
        OwnerModel.fromJson({ aid: 11, bid: 33 }),
      ];

      const expectedResult = [
        { a: 1, objectiontmpjoin0: 11, objectiontmpjoin1: 22 },
        { a: 2, objectiontmpjoin0: 11, objectiontmpjoin1: 22 },
        { a: 3, objectiontmpjoin0: 11, objectiontmpjoin1: 33 },
        { a: 4, objectiontmpjoin0: 11, objectiontmpjoin1: 33 },
      ];

      mockKnexQueryResults = [expectedResult];

      const builder = QueryBuilder.forClass(RelatedModel)
        .where('name', 'Teppo')
        .orWhere('age', '>', 60)
        .findOperationFactory(function () {
          return compositeKeyRelation.find(this, RelationOwner.create(owners));
        });

      return builder.then((result) => {
        expect(result).to.have.length(4);
        expect(result).to.eql(expectedResult);
        expect(owners[0].nameOfOurRelation).to.eql([{ a: 1 }, { a: 2 }]);
        expect(owners[1].nameOfOurRelation).to.eql([{ a: 3 }, { a: 4 }]);
        expect(result[0]).to.be.a(RelatedModel);
        expect(result[1]).to.be.a(RelatedModel);
        expect(result[2]).to.be.a(RelatedModel);
        expect(result[3]).to.be.a(RelatedModel);

        expect(executedQueries).to.have.length(1);
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(
          [
            'select "RelatedModel".*, "JoinModel"."ownerAId" as "objectiontmpjoin0", "JoinModel"."ownerBId" as "objectiontmpjoin1"',
            'from "RelatedModel"',
            'inner join "JoinModel" on "RelatedModel"."cid" = "JoinModel"."relatedCId" and "RelatedModel"."did" = "JoinModel"."relatedDId"',
            'where ("JoinModel"."ownerAId", "JoinModel"."ownerBId") in ((11, 22), (11, 33))',
            'and ("name" = \'Teppo\'',
            'or "age" > 60)',
          ].join(' '),
        );
      });
    });

    it('explicit selects should override the RelatedModel.*', () => {
      const owner = OwnerModel.fromJson({ oid: 666 });
      const expectedResult = [
        { a: 1, objectiontmpjoin0: 666 },
        { a: 2, objectiontmpjoin0: 666 },
      ];

      mockKnexQueryResults = [expectedResult];

      const builder = QueryBuilder.forClass(RelatedModel)
        .where('name', 'Teppo')
        .orWhere('age', '>', 60)
        .select('name')
        .findOperationFactory(function () {
          return relation.find(this, RelationOwner.create(owner));
        });

      return builder.then((result) => {
        expect(result).to.have.length(2);
        expect(result).to.eql(expectedResult);
        expect(owner.nameOfOurRelation).to.eql(expectedResult);
        expect(result[0]).to.be.a(RelatedModel);
        expect(result[1]).to.be.a(RelatedModel);

        expect(executedQueries).to.have.length(1);
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(
          [
            'select "JoinModel"."ownerId" as "objectiontmpjoin0", "RelatedModel"."rid", "name"',
            'from "RelatedModel"',
            'inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId"',
            'where "JoinModel"."ownerId" in (666)',
            'and ("name" = \'Teppo\'',
            'or "age" > 60)',
          ].join(' '),
        );
      });
    });

    // TODO expectedResult array is changed in-place and the items in it are replaced with model instances. SHOULD FIX THAT!
    it('should apply the modifier', () => {
      createModifiedRelation({ someColumn: 100 });

      const owner = OwnerModel.fromJson({ oid: 666 });
      const expectedResult = [
        { a: 1, objectiontmpjoin0: 666 },
        { a: 2, objectiontmpjoin0: 666 },
      ];

      mockKnexQueryResults = [expectedResult];

      const builder = QueryBuilder.forClass(RelatedModel)
        .where('name', 'Teppo')
        .orWhere('age', '>', 60)
        .findOperationFactory(function () {
          return relation.find(this, RelationOwner.create(owner));
        });

      return builder.then((result) => {
        expect(result).to.have.length(2);
        expect(result).to.eql(expectedResult);
        expect(owner.nameOfOurRelation).to.eql(expectedResult);
        expect(result[0]).to.be.a(RelatedModel);
        expect(result[1]).to.be.a(RelatedModel);

        expect(executedQueries).to.have.length(1);
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(
          [
            'select "RelatedModel".*, "JoinModel"."ownerId" as "objectiontmpjoin0"',
            'from "RelatedModel"',
            'inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId"',
            'where "JoinModel"."ownerId" in (666)',
            'and "someColumn" = 100',
            'and ("name" = \'Teppo\'',
            'or "age" > 60)',
          ].join(' '),
        );
      });
    });

    // TODO expectedResult array is changed in-place and the items in it are replaced with model instances. SHOULD FIX THAT!
    it('should support modifiers', () => {
      createModifiedRelation('modifier');

      const owner = OwnerModel.fromJson({ oid: 666 });
      const expectedResult = [
        { a: 1, objectiontmpjoin0: 666 },
        { a: 2, objectiontmpjoin0: 666 },
      ];

      mockKnexQueryResults = [expectedResult];

      const builder = QueryBuilder.forClass(RelatedModel)
        .where('name', 'Teppo')
        .orWhere('age', '>', 60)
        .findOperationFactory(function () {
          return relation.find(this, RelationOwner.create(owner));
        });

      return builder.then((result) => {
        expect(result).to.have.length(2);
        expect(result).to.eql(expectedResult);
        expect(owner.nameOfOurRelation).to.eql(expectedResult);
        expect(result[0]).to.be.a(RelatedModel);
        expect(result[1]).to.be.a(RelatedModel);

        expect(executedQueries).to.have.length(1);
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(
          [
            'select "RelatedModel".*, "JoinModel"."ownerId" as "objectiontmpjoin0"',
            'from "RelatedModel"',
            'inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId"',
            'where "JoinModel"."ownerId" in (666)',
            'and "filteredProperty" = true',
            'and ("name" = \'Teppo\'',
            'or "age" > 60)',
          ].join(' '),
        );
      });
    });

    it('should support modifiers in join.through', () => {
      createJoinThroughModifiedRelation((builder) => builder.where('someColumn', 'foo'));

      const owner = OwnerModel.fromJson({ oid: 666 });

      const builder = QueryBuilder.forClass(RelatedModel).findOperationFactory(function () {
        return relation.find(this, RelationOwner.create(owner));
      });

      return builder.then(() => {
        expect(executedQueries).to.have.length(1);
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(
          [
            'select "RelatedModel".*, "JoinModel"."ownerId" as "objectiontmpjoin0"',
            'from "RelatedModel"',
            'inner join (select "JoinModel".* from "JoinModel" where "someColumn" = \'foo\') as "JoinModel"',
            'on "RelatedModel"."rid" = "JoinModel"."relatedId"',
            'where "JoinModel"."ownerId" in (666)',
          ].join(' '),
        );
      });
    });
  });

  describe('insert', () => {
    it('should generate an insert query', () => {
      mockKnexQueryResults = [[1, 2]];

      const owner = OwnerModel.fromJson({ oid: 666 });
      const related = [
        RelatedModel.fromJson({ a: 'str1', rid: 3 }),
        RelatedModel.fromJson({ a: 'str2', rid: 4 }),
      ];

      owner.nameOfOurRelation = [RelatedModel.fromJson({ a: 'str0', id: 3 })];

      const builder = QueryBuilder.forClass(RelatedModel)
        .insertOperationFactory((builder) => {
          return relation.insert(builder, RelationOwner.create(owner));
        })
        .insert(related);

      const toString = builder.toKnexQuery().toString();
      const toSql = builder.toKnexQuery().toString();

      return builder.then((result) => {
        expect(executedQueries).to.have.length(2);
        expect(executedQueries[0]).to.equal(toString);
        expect(executedQueries[0]).to.equal(toSql);
        expect(executedQueries[0]).to.equal(
          'insert into "RelatedModel" ("a", "rid") values (\'str1\', 3), (\'str2\', 4) returning "id"',
        );
        expect(executedQueries[1]).to.equal(
          'insert into "JoinModel" ("ownerId", "relatedId") values (666, 3), (666, 4) returning "relatedId"',
        );

        expect(sortBy(owner.nameOfOurRelation, 'id')).to.eql([
          { a: 'str1', id: 1, rid: 3 },
          { a: 'str2', id: 2, rid: 4 },
          { a: 'str0', id: 3 },
        ]);

        expect(result).to.eql([
          { a: 'str1', id: 1, rid: 3 },
          { a: 'str2', id: 2, rid: 4 },
        ]);

        expect(result[0]).to.be.a(RelatedModel);
        expect(result[1]).to.be.a(RelatedModel);
      });
    });

    it('should generate an insert query (composite key)', () => {
      mockKnexQueryResults = [
        [
          { id: 1, cid: 33, did: 44 },
          { id: 2, cid: 33, did: 55 },
        ],
      ];

      const owner = OwnerModel.fromJson({ aid: 11, bid: 22 });
      const related = [
        RelatedModel.fromJson({ a: 'str1', cid: 33, did: 44 }),
        RelatedModel.fromJson({ a: 'str2', cid: 33, did: 55 }),
      ];

      owner.nameOfOurRelation = [RelatedModel.fromJson({ a: 'str0', id: 3 })];

      const builder = QueryBuilder.forClass(RelatedModel)
        .insertOperationFactory((builder) => {
          return compositeKeyRelation.insert(builder, RelationOwner.create(owner));
        })
        .insert(related);

      const toString = builder.toKnexQuery().toString();
      const toSql = builder.toKnexQuery().toString();

      return builder.then((result) => {
        expect(executedQueries).to.have.length(2);
        expect(executedQueries[0]).to.equal(toString);
        expect(executedQueries[0]).to.equal(toSql);
        expect(executedQueries[0]).to.equal(
          'insert into "RelatedModel" ("a", "cid", "did") values (\'str1\', 33, 44), (\'str2\', 33, 55) returning "id"',
        );
        expect(executedQueries[1]).to.equal(
          'insert into "JoinModel" ("ownerAId", "ownerBId", "relatedCId", "relatedDId") values (11, 22, 33, 44), (11, 22, 33, 55) returning "relatedCId", "relatedDId"',
        );

        expect(sortBy(owner.nameOfOurRelation, 'id')).to.eql([
          { a: 'str1', id: 1, cid: 33, did: 44 },
          { a: 'str2', id: 2, cid: 33, did: 55 },
          { a: 'str0', id: 3 },
        ]);

        expect(result).to.eql([
          { a: 'str1', id: 1, cid: 33, did: 44 },
          { a: 'str2', id: 2, cid: 33, did: 55 },
        ]);

        expect(result[0]).to.be.a(RelatedModel);
        expect(result[1]).to.be.a(RelatedModel);
      });
    });

    it('should accept json object array', () => {
      mockKnexQueryResults = [[1, 2]];

      const owner = OwnerModel.fromJson({ oid: 666 });
      const related = [
        { a: 'str1', rid: 3 },
        { a: 'str2', rid: 4 },
      ];

      const builder = QueryBuilder.forClass(RelatedModel)
        .insertOperationFactory((builder) => {
          return relation.insert(builder, RelationOwner.create(owner));
        })
        .insert(related);

      const toString = builder.toKnexQuery().toString();
      const toSql = builder.toKnexQuery().toString();

      return builder.then((result) => {
        expect(executedQueries).to.have.length(2);
        expect(executedQueries[0]).to.equal(toString);
        expect(executedQueries[0]).to.equal(toSql);
        expect(executedQueries[0]).to.equal(
          'insert into "RelatedModel" ("a", "rid") values (\'str1\', 3), (\'str2\', 4) returning "id"',
        );
        expect(executedQueries[1]).to.equal(
          'insert into "JoinModel" ("ownerId", "relatedId") values (666, 3), (666, 4) returning "relatedId"',
        );

        expect(owner.nameOfOurRelation).to.eql([
          { a: 'str1', id: 1, rid: 3 },
          { a: 'str2', id: 2, rid: 4 },
        ]);

        expect(result).to.eql([
          { a: 'str1', id: 1, rid: 3 },
          { a: 'str2', id: 2, rid: 4 },
        ]);

        expect(result[0]).to.be.a(RelatedModel);
        expect(result[1]).to.be.a(RelatedModel);
      });
    });

    it('should accept single model', () => {
      mockKnexQueryResults = [[1]];

      const owner = OwnerModel.fromJson({ oid: 666 });
      const related = RelatedModel.fromJson({ a: 'str1', rid: 2 });

      const builder = QueryBuilder.forClass(RelatedModel)
        .insertOperationFactory((builder) => {
          return relation.insert(builder, RelationOwner.create(owner));
        })
        .insert(related);

      const toString = builder.toKnexQuery().toString();
      const toSql = builder.toKnexQuery().toString();

      return builder.then((result) => {
        expect(executedQueries).to.have.length(2);
        expect(executedQueries[0]).to.equal(toString);
        expect(executedQueries[0]).to.equal(toSql);
        expect(executedQueries[0]).to.equal(
          'insert into "RelatedModel" ("a", "rid") values (\'str1\', 2) returning "id"',
        );
        expect(executedQueries[1]).to.equal(
          'insert into "JoinModel" ("ownerId", "relatedId") values (666, 2) returning "relatedId"',
        );

        expect(result).to.eql({ a: 'str1', id: 1, rid: 2 });
        expect(result).to.be.a(RelatedModel);
      });
    });

    it('should accept single json object', () => {
      mockKnexQueryResults = [[1]];

      const owner = OwnerModel.fromJson({ oid: 666 });
      const related = { a: 'str1', rid: 2 };

      const builder = QueryBuilder.forClass(RelatedModel)
        .insertOperationFactory((builder) => {
          return relation.insert(builder, RelationOwner.create(owner));
        })
        .insert(related);

      const toString = builder.toKnexQuery().toString();
      const toSql = builder.toKnexQuery().toString();

      return builder.then((result) => {
        expect(executedQueries).to.have.length(2);
        expect(executedQueries[0]).to.equal(toString);
        expect(executedQueries[0]).to.equal(toSql);
        expect(executedQueries[0]).to.equal(
          'insert into "RelatedModel" ("a", "rid") values (\'str1\', 2) returning "id"',
        );
        expect(executedQueries[1]).to.equal(
          'insert into "JoinModel" ("ownerId", "relatedId") values (666, 2) returning "relatedId"',
        );

        expect(result).to.eql({ a: 'str1', id: 1, rid: 2 });
        expect(result).to.be.a(RelatedModel);
      });
    });

    it('should insert extra properties to join table', () => {
      mockKnexQueryResults = [[1, 2]];

      const owner = OwnerModel.fromJson({ oid: 666 });
      const related = RelatedModel.fromJson({
        a: 'str2',
        rid: 4,
        extra1: 'extraVal1',
        extra2: 'extraVal2',
      });

      owner.nameOfOurRelation = [RelatedModel.fromJson({ a: 'str0', id: 3 })];

      const builder = QueryBuilder.forClass(RelatedModel)
        .insertOperationFactory((builder) => {
          return relation.insert(builder, RelationOwner.create(owner));
        })
        .insert(related);

      const toString = builder.toKnexQuery().toString();
      const toSql = builder.toKnexQuery().toString();

      return builder.then((result) => {
        expect(executedQueries).to.have.length(2);
        expect(executedQueries[0]).to.equal(toString);
        expect(executedQueries[0]).to.equal(toSql);
        expect(executedQueries[0]).to.equal(
          'insert into "RelatedModel" ("a", "rid") values (\'str2\', 4) returning "id"',
        );
        expect(executedQueries[1]).to.equal(
          'insert into "JoinModel" ("extra1", "extra2", "ownerId", "relatedId") values (\'extraVal1\', \'extraVal2\', 666, 4) returning "relatedId"',
        );

        expect(
          sortBy(
            owner.nameOfOurRelation.map((it) => it.toJSON()),
            'id',
          ),
        ).to.eql([
          { a: 'str2', id: 1, rid: 4, extra1: 'extraVal1', extra2: 'extraVal2' },
          { a: 'str0', id: 3 },
        ]);

        expect(result).to.be.a(RelatedModel);
        expect(result.toJSON()).to.eql({
          a: 'str2',
          id: 1,
          rid: 4,
          extra1: 'extraVal1',
          extra2: 'extraVal2',
        });
      });
    });

    it('should insert extra properties to join table (not all)', () => {
      mockKnexQueryResults = [[1, 2]];

      const owner = OwnerModel.fromJson({ oid: 666 });
      const related = RelatedModel.fromJson({ a: 'str2', rid: 4, extra2: 'extraVal2' });

      owner.nameOfOurRelation = [RelatedModel.fromJson({ a: 'str0', id: 3 })];

      const builder = QueryBuilder.forClass(RelatedModel)
        .insertOperationFactory((builder) => {
          return relation.insert(builder, RelationOwner.create(owner));
        })
        .insert(related);

      const toString = builder.toKnexQuery().toString();
      const toSql = builder.toKnexQuery().toString();

      return builder.then((result) => {
        expect(executedQueries).to.have.length(2);
        expect(executedQueries[0]).to.equal(toString);
        expect(executedQueries[0]).to.equal(toSql);
        expect(executedQueries[0]).to.equal(
          'insert into "RelatedModel" ("a", "rid") values (\'str2\', 4) returning "id"',
        );
        expect(executedQueries[1]).to.equal(
          'insert into "JoinModel" ("extra2", "ownerId", "relatedId") values (\'extraVal2\', 666, 4) returning "relatedId"',
        );

        expect(
          sortBy(
            owner.nameOfOurRelation.map((it) => it.toJSON()),
            'id',
          ),
        ).to.eql([
          { a: 'str2', id: 1, rid: 4, extra2: 'extraVal2' },
          { a: 'str0', id: 3 },
        ]);

        expect(result).to.be.a(RelatedModel);
        expect(result.toJSON()).to.eql({ a: 'str2', id: 1, rid: 4, extra2: 'extraVal2' });
      });
    });
  });

  describe('update', () => {
    it('should generate an update query', () => {
      mockKnexQueryResults = [42];

      const owner = OwnerModel.fromJson({ oid: 666 });
      const update = RelatedModel.fromJson({ a: 'str1' });

      const builder = QueryBuilder.forClass(RelatedModel)
        .updateOperationFactory((builder) => {
          return relation.update(builder, RelationOwner.create(owner));
        })
        .update(update)
        .where('gender', 'male')
        .whereNotNull('thingy')
        .select('shouldBeIgnored');

      return builder.then((numUpdated) => {
        expect(numUpdated).to.equal(42);
        expect(executedQueries).to.have.length(1);
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.eql(
          `update "RelatedModel" set "a" = 'str1' where "RelatedModel"."id" in (select "RelatedModel"."id" from "RelatedModel" inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId" where "JoinModel"."ownerId" in (666) and "gender" = 'male' and "thingy" is not null)`,
        );
      });
    });

    it('should generate an update query (composite key)', () => {
      mockKnexQueryResults = [42];

      const owner = OwnerModel.fromJson({ aid: 11, bid: 22 });
      const update = RelatedModel.fromJson({ a: 'str1' });

      const builder = QueryBuilder.forClass(RelatedModel)
        .updateOperationFactory((builder) => {
          return compositeKeyRelation.update(builder, RelationOwner.create(owner));
        })
        .update(update)
        .where('gender', 'male')
        .whereNotNull('thingy')
        .select('shouldBeIgnored');

      return builder.then((numUpdated) => {
        expect(numUpdated).to.equal(42);
        expect(executedQueries).to.have.length(1);
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.eql(
          `update "RelatedModel" set "a" = 'str1' where "RelatedModel"."id" in (select "RelatedModel"."id" from "RelatedModel" inner join "JoinModel" on "RelatedModel"."cid" = "JoinModel"."relatedCId" and "RelatedModel"."did" = "JoinModel"."relatedDId" where ("JoinModel"."ownerAId", "JoinModel"."ownerBId") in ((11, 22)) and "gender" = 'male' and "thingy" is not null)`,
        );
      });
    });

    it('should accept json object', () => {
      mockKnexQueryResults = [42];

      const owner = OwnerModel.fromJson({ oid: 666 });
      const update = { a: 'str1' };

      return QueryBuilder.forClass(RelatedModel)
        .updateOperationFactory((builder) => {
          return relation.update(builder, RelationOwner.create(owner));
        })
        .update(update)
        .where('gender', 'male')
        .whereNotNull('thingy')
        .select('shouldBeIgnored')
        .then((numUpdated) => {
          expect(numUpdated).to.equal(42);
          expect(executedQueries).to.have.length(1);
          expect(executedQueries[0]).to.eql(
            `update "RelatedModel" set "a" = 'str1' where "RelatedModel"."id" in (select "RelatedModel"."id" from "RelatedModel" inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId" where "JoinModel"."ownerId" in (666) and "gender" = 'male' and "thingy" is not null)`,
          );
        });
    });

    it('should apply the modifier', () => {
      createModifiedRelation({ someColumn: 100 });
      const owner = OwnerModel.fromJson({ oid: 666 });
      const update = RelatedModel.fromJson({ a: 'str1' });

      return QueryBuilder.forClass(RelatedModel)
        .updateOperationFactory((builder) => {
          return relation.update(builder, RelationOwner.create(owner));
        })
        .update(update)
        .where('gender', 'male')
        .whereNotNull('thingy')
        .select('shouldBeIgnored')
        .then(() => {
          expect(executedQueries).to.have.length(1);
          expect(executedQueries[0]).to.eql(
            `update "RelatedModel" set "a" = 'str1' where "RelatedModel"."id" in (select "RelatedModel"."id" from "RelatedModel" inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId" where "JoinModel"."ownerId" in (666) and "someColumn" = 100 and "gender" = 'male' and "thingy" is not null)`,
          );
        });
    });
  });

  describe('patch', () => {
    // dito #161, from ditojs/objection 918cac40 and 59db0841: the ids of the
    // related rows first, then their join rows while the filters still match
    // them, then the related rows by their ids.
    it('patch with extras should patch the join rows first and the related rows by their ids (#161)', () => {
      mockKnexQueryResults = [[{ id: 5 }], 1, 1];
      const owner = OwnerModel.fromJson({ oid: 666 });

      return QueryBuilder.forClass(RelatedModel)
        .patchOperationFactory((builder) => {
          return relation.patch(builder, RelationOwner.create(owner));
        })
        .patch({ a: 'str1', extra2: 'extraVal' })
        .where('RelatedModel.code', 55)
        .then((numUpdated) => {
          expect(numUpdated).to.equal(1);
          expect(executedQueries).to.eql([
            `select distinct "RelatedModel"."id" from "RelatedModel" inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId" where "JoinModel"."ownerId" in (666) and "RelatedModel"."code" = 55`,
            `update "JoinModel" set "extra2" = 'extraVal' where "JoinModel"."ownerId" in (666) and exists (select 1 from "RelatedModel" where "RelatedModel"."rid" = "JoinModel"."relatedId" and "RelatedModel"."code" = 55)`,
            `update "RelatedModel" set "a" = 'str1' where ("RelatedModel"."id" in (5))`,
          ]);
        });
    });

    it('patch with extras should patch no related rows if the filters match none (#161)', () => {
      mockKnexQueryResults = [[]];
      const owner = OwnerModel.fromJson({ oid: 666 });

      return QueryBuilder.forClass(RelatedModel)
        .patchOperationFactory((builder) => {
          return relation.patch(builder, RelationOwner.create(owner));
        })
        .patch({ a: 'str1', extra2: 'extraVal' })
        .where('RelatedModel.code', 55)
        .then(() => {
          expect(executedQueries).to.eql([
            `select distinct "RelatedModel"."id" from "RelatedModel" inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId" where "JoinModel"."ownerId" in (666) and "RelatedModel"."code" = 55`,
            `update "JoinModel" set "extra2" = 'extraVal' where "JoinModel"."ownerId" in (666) and exists (select 1 from "RelatedModel" where "RelatedModel"."rid" = "JoinModel"."relatedId" and "RelatedModel"."code" = 55)`,
            `update "RelatedModel" set "a" = 'str1' where (1 = 0)`,
          ]);
        });
    });

    it('patch with extras should build the statement with the filter subquery', () => {
      const owner = OwnerModel.fromJson({ oid: 666 });

      const sql = QueryBuilder.forClass(RelatedModel)
        .patchOperationFactory((builder) => {
          return relation.patch(builder, RelationOwner.create(owner));
        })
        .patch({ a: 'str1', extra2: 'extraVal' })
        .where('RelatedModel.code', 55)
        .toKnexQuery()
        .toString();

      expect(executedQueries).to.eql([]);
      expect(sql).to.equal(
        `update "RelatedModel" set "a" = 'str1' where ("RelatedModel"."id" in (select "RelatedModel"."id" from "RelatedModel" inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId" where "JoinModel"."ownerId" in (666) and "RelatedModel"."code" = 55))`,
      );
    });

    it('should generate a patch query', () => {
      mockKnexQueryResults = [42];

      const owner = OwnerModel.fromJson({ oid: 666 });
      const patch = RelatedModel.fromJson({ a: 'str1' });

      const builder = QueryBuilder.forClass(RelatedModel)
        .patchOperationFactory((builder) => {
          return relation.patch(builder, RelationOwner.create(owner));
        })
        .patch(patch)
        .where('gender', 'male')
        .whereNotNull('thingy')
        .select('shouldBeIgnored');

      return builder.then((numUpdated) => {
        expect(numUpdated).to.equal(42);
        expect(executedQueries).to.have.length(1);
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.eql(
          `update "RelatedModel" set "a" = 'str1' where "RelatedModel"."id" in (select "RelatedModel"."id" from "RelatedModel" inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId" where "JoinModel"."ownerId" in (666) and "gender" = 'male' and "thingy" is not null)`,
        );
      });
    });

    it('should accept json object', () => {
      mockKnexQueryResults = [42];

      RelatedModel.jsonSchema = {
        type: 'object',
        required: ['b'],
        properties: {
          id: { type: 'number' },
          a: { type: 'string' },
          b: { type: 'string' },
        },
      };

      const owner = OwnerModel.fromJson({ oid: 666 });
      const patch = { a: 'str1' };

      return QueryBuilder.forClass(RelatedModel)
        .patchOperationFactory((builder) => {
          return relation.patch(builder, RelationOwner.create(owner));
        })
        .patch(patch)
        .where('gender', 'male')
        .whereNotNull('thingy')
        .select('shouldBeIgnored')
        .then((numUpdated) => {
          expect(numUpdated).to.equal(42);
          expect(executedQueries).to.have.length(1);
          expect(executedQueries[0]).to.eql(
            `update "RelatedModel" set "a" = 'str1' where "RelatedModel"."id" in (select "RelatedModel"."id" from "RelatedModel" inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId" where "JoinModel"."ownerId" in (666) and "gender" = 'male' and "thingy" is not null)`,
          );
        });
    });

    it('should work with increment', () => {
      const owner = OwnerModel.fromJson({ oid: 666 });

      return QueryBuilder.forClass(RelatedModel)
        .patchOperationFactory((builder) => {
          return relation.patch(builder, RelationOwner.create(owner));
        })
        .increment('test', 1)
        .then(() => {
          expect(executedQueries).to.have.length(1);
          expect(executedQueries[0]).to.eql(
            `update "RelatedModel" set "test" = "test" + 1 where "RelatedModel"."id" in (select "RelatedModel"."id" from "RelatedModel" inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId" where "JoinModel"."ownerId" in (666))`,
          );
        });
    });

    it('should work with decrement', () => {
      const owner = OwnerModel.fromJson({ oid: 666 });

      return QueryBuilder.forClass(RelatedModel)
        .patchOperationFactory((builder) => {
          return relation.patch(builder, RelationOwner.create(owner));
        })
        .decrement('test', 10)
        .then(() => {
          expect(executedQueries).to.have.length(1);
          expect(executedQueries[0]).to.eql(
            `update "RelatedModel" set "test" = "test" - 10 where "RelatedModel"."id" in (select "RelatedModel"."id" from "RelatedModel" inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId" where "JoinModel"."ownerId" in (666))`,
          );
        });
    });

    it('should apply the modifier', () => {
      createModifiedRelation({ someColumn: 100 });

      const owner = OwnerModel.fromJson({ oid: 666 });
      const patch = RelatedModel.fromJson({ a: 'str1' });

      return QueryBuilder.forClass(RelatedModel)
        .patchOperationFactory((builder) => {
          return relation.patch(builder, RelationOwner.create(owner));
        })
        .patch(patch)
        .where('gender', 'male')
        .whereNotNull('thingy')
        .select('shouldBeIgnored')
        .then(() => {
          expect(executedQueries).to.have.length(1);
          expect(executedQueries[0]).to.eql(
            `update "RelatedModel" set "a" = 'str1' where "RelatedModel"."id" in (select "RelatedModel"."id" from "RelatedModel" inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId" where "JoinModel"."ownerId" in (666) and "someColumn" = 100 and "gender" = 'male' and "thingy" is not null)`,
          );
        });
    });
  });

  describe('delete', () => {
    it('should generate a delete query', () => {
      const owner = OwnerModel.fromJson({ oid: 666 });

      const builder = QueryBuilder.forClass(RelatedModel)
        .deleteOperationFactory((builder) => {
          return relation.delete(builder, RelationOwner.create(owner));
        })
        .delete()
        .where('gender', 'male')
        .whereNotNull('thingy')
        .select('shouldBeIgnored');

      return builder.then((result) => {
        expect(executedQueries).to.have.length(1);
        expect(result).to.eql({});

        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.eql(
          `delete from "RelatedModel" where "RelatedModel"."id" in (select "RelatedModel"."id" from "RelatedModel" inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId" where "JoinModel"."ownerId" in (666) and "gender" = 'male' and "thingy" is not null)`,
        );
      });
    });

    it('should generate a delete query (composite key)', () => {
      const owner = OwnerModel.fromJson({ aid: 11, bid: 22 });

      const builder = QueryBuilder.forClass(RelatedModel)
        .deleteOperationFactory((builder) => {
          return compositeKeyRelation.delete(builder, RelationOwner.create(owner));
        })
        .delete()
        .where('gender', 'male')
        .whereNotNull('thingy')
        .select('shouldBeIgnored');

      return builder.then((result) => {
        expect(executedQueries).to.have.length(1);
        expect(result).to.eql({});

        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.eql(
          `delete from "RelatedModel" where "RelatedModel"."id" in (select "RelatedModel"."id" from "RelatedModel" inner join "JoinModel" on "RelatedModel"."cid" = "JoinModel"."relatedCId" and "RelatedModel"."did" = "JoinModel"."relatedDId" where ("JoinModel"."ownerAId", "JoinModel"."ownerBId") in ((11, 22)) and "gender" = 'male' and "thingy" is not null)`,
        );
      });
    });

    it('should apply the modifier', () => {
      createModifiedRelation({ someColumn: 100 });
      const owner = OwnerModel.fromJson({ oid: 666 });

      return QueryBuilder.forClass(RelatedModel)
        .deleteOperationFactory((builder) => {
          return relation.delete(builder, RelationOwner.create(owner));
        })
        .delete()
        .where('gender', 'male')
        .whereNotNull('thingy')
        .select('shouldBeIgnored')
        .then((result) => {
          expect(executedQueries).to.have.length(1);
          expect(result).to.eql({});
          expect(executedQueries[0]).to.eql(
            `delete from "RelatedModel" where "RelatedModel"."id" in (select "RelatedModel"."id" from "RelatedModel" inner join "JoinModel" on "RelatedModel"."rid" = "JoinModel"."relatedId" where "JoinModel"."ownerId" in (666) and "someColumn" = 100 and "gender" = 'male' and "thingy" is not null)`,
          );
        });
    });
  });

  describe('relate', () => {
    it('should generate a relate query', () => {
      mockKnexQueryResults = [[5]];
      const owner = OwnerModel.fromJson({ oid: 666 });

      const builder = QueryBuilder.forClass(RelatedModel)
        .relateOperationFactory((builder) => {
          return relation.relate(builder, RelationOwner.create(owner));
        })
        .relate(10);

      return builder.then((result) => {
        expect(executedQueries).to.have.length(1);
        expect(result).to.eql(1);

        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.eql(
          [
            'insert into "JoinModel" ("ownerId", "relatedId") values (666, 10) returning "relatedId"',
          ].join(' '),
        );
      });
    });

    it('should generate a relate query (array value)', () => {
      mockKnexQueryResults = [[5, 6, 7]];
      const owner = OwnerModel.fromJson({ oid: 666 });

      const builder = QueryBuilder.forClass(RelatedModel)
        .relateOperationFactory((builder) => {
          return relation.relate(builder, RelationOwner.create(owner));
        })
        .relate([10, 20, 30]);

      return builder.then((result) => {
        expect(executedQueries).to.have.length(1);
        expect(result).to.eql(3);

        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.eql(
          [
            'insert into "JoinModel" ("ownerId", "relatedId") values (666, 10), (666, 20), (666, 30) returning "relatedId"',
          ].join(' '),
        );
      });
    });

    it('should generate a relate query (object value)', () => {
      mockKnexQueryResults = [[5, 6, 7]];
      const owner = OwnerModel.fromJson({ oid: 666 });

      const builder = QueryBuilder.forClass(RelatedModel)
        .relateOperationFactory((builder) => {
          return relation.relate(builder, RelationOwner.create(owner));
        })
        .relate([{ rid: 10 }, { rid: 20 }, { rid: 30 }]);

      return builder.then((result) => {
        expect(executedQueries).to.have.length(1);
        expect(result).to.eql(3);

        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.eql(
          [
            'insert into "JoinModel" ("ownerId", "relatedId") values (666, 10), (666, 20), (666, 30) returning "relatedId"',
          ].join(' '),
        );
      });
    });

    it('should generate a relate query (composite key)', () => {
      mockKnexQueryResults = [
        [
          { relatedCId: 33, relatedDId: 44 },
          { relatedCId: 33, relatedDId: 55 },
          { relatedCId: 66, relatedDId: 77 },
        ],
      ];

      const owner = OwnerModel.fromJson({ aid: 11, bid: 22 });
      const builder = QueryBuilder.forClass(RelatedModel)
        .relateOperationFactory((builder) => {
          return compositeKeyRelation.relate(builder, RelationOwner.create(owner));
        })
        .relate([
          [33, 44],
          [33, 55],
          [66, 77],
        ]);

      return builder.then((result) => {
        expect(executedQueries).to.have.length(1);
        expect(result).to.eql(3);

        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.eql(
          [
            'insert into "JoinModel" ("ownerAId", "ownerBId", "relatedCId", "relatedDId") values (11, 22, 33, 44), (11, 22, 33, 55), (11, 22, 66, 77) returning "relatedCId", "relatedDId"',
          ].join(' '),
        );
      });
    });

    it('should generate a relate query (composite key with object value)', () => {
      mockKnexQueryResults = [
        [
          { relatedCId: 33, relatedDId: 44 },
          { relatedCId: 33, relatedDId: 55 },
          { relatedCId: 66, relatedDId: 77 },
        ],
      ];

      const owner = OwnerModel.fromJson({ aid: 11, bid: 22 });
      const builder = QueryBuilder.forClass(RelatedModel)
        .relateOperationFactory((builder) => {
          return compositeKeyRelation.relate(builder, RelationOwner.create(owner));
        })
        .relate([
          { cid: 33, did: 44 },
          { cid: 33, did: 55 },
          { cid: 66, did: 77 },
        ]);

      return builder.then((result) => {
        expect(executedQueries).to.have.length(1);
        expect(result).to.equal(3);

        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.eql(
          [
            'insert into "JoinModel" ("ownerAId", "ownerBId", "relatedCId", "relatedDId") values (11, 22, 33, 44), (11, 22, 33, 55), (11, 22, 66, 77) returning "relatedCId", "relatedDId"',
          ].join(' '),
        );
      });
    });

    it('should accept one id', () => {
      mockKnexQueryResults = [[5]];
      const owner = OwnerModel.fromJson({ oid: 666 });

      return QueryBuilder.forClass(RelatedModel)
        .relateOperationFactory((builder) => {
          return relation.relate(builder, RelationOwner.create(owner));
        })
        .relate(11)
        .then((result) => {
          expect(executedQueries).to.have.length(1);
          expect(result).to.eql(1);
          expect(executedQueries[0]).to.eql(
            'insert into "JoinModel" ("ownerId", "relatedId") values (666, 11) returning "relatedId"',
          );
        });
    });

    it('should also insert extra properties', () => {
      mockKnexQueryResults = [[5]];
      const owner = OwnerModel.fromJson({ oid: 666 });

      const builder = QueryBuilder.forClass(RelatedModel)
        .relateOperationFactory((builder) => {
          return relation.relate(builder, RelationOwner.create(owner));
        })
        .relate({ rid: 10, extra2: 'foo', shouldNotBeInQuery: 'bar' });

      return builder.then((result) => {
        expect(executedQueries).to.have.length(1);
        expect(result).to.eql(1);

        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.eql(
          [
            'insert into "JoinModel" ("extra2", "ownerId", "relatedId") values (\'foo\', 666, 10) returning "relatedId"',
          ].join(' '),
        );
      });
    });
  });

  describe('unrelate', () => {
    it('should generate a unrelate query', () => {
      mockKnexQueryResults = [123];
      createModifiedRelation({ someColumn: 100 });
      const owner = OwnerModel.fromJson({ oid: 666 });

      const builder = QueryBuilder.forClass(RelatedModel)
        .unrelateOperationFactory((builder) => {
          return relation.unrelate(builder, RelationOwner.create(owner));
        })
        .unrelate()
        .whereIn('code', [55, 66, 77]);

      return builder.then((result) => {
        expect(executedQueries).to.have.length(1);
        expect(result).to.eql(123);

        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.eql(
          `delete from "JoinModel" where "JoinModel"."ownerId" in (666) and exists (select 1 from "RelatedModel" where "RelatedModel"."rid" = "JoinModel"."relatedId" and "someColumn" = 100 and "code" in (55, 66, 77))`,
        );
      });
    });

    it('should generate a unrelate query (composite key)', () => {
      const owner = OwnerModel.fromJson({ aid: 11, bid: 22 });

      const builder = QueryBuilder.forClass(RelatedModel)
        .unrelateOperationFactory((builder) => {
          return compositeKeyRelation.unrelate(builder, RelationOwner.create(owner));
        })
        .unrelate()
        .whereIn('code', [55, 66, 77])
        .where('someColumn', 100);

      return builder.then((result) => {
        expect(executedQueries).to.have.length(1);
        expect(result).to.eql({});

        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.equal(builder.toKnexQuery().toString());
        expect(executedQueries[0]).to.eql(
          `delete from "JoinModel" where ("JoinModel"."ownerAId", "JoinModel"."ownerBId") in ((11, 22)) and exists (select 1 from "RelatedModel" where "RelatedModel"."cid" = "JoinModel"."relatedCId" and "RelatedModel"."did" = "JoinModel"."relatedDId" and "code" in (55, 66, 77) and "someColumn" = 100)`,
        );
      });
    });
  });

  function createModifiedRelation(modify) {
    relation = new ManyToManyRelation('nameOfOurRelation', OwnerModel);
    relation.setMapping({
      modelClass: RelatedModel,
      relation: ManyToManyRelation,
      modify: modify,
      join: {
        from: 'OwnerModel.oid',
        through: {
          from: 'JoinModel.ownerId',
          to: 'JoinModel.relatedId',
        },
        to: 'RelatedModel.rid',
      },
    });
  }

  function createJoinThroughModifiedRelation(modify) {
    relation = new ManyToManyRelation('nameOfOurRelation', OwnerModel);
    relation.setMapping({
      modelClass: RelatedModel,
      relation: ManyToManyRelation,
      join: {
        from: 'OwnerModel.oid',
        through: {
          from: 'JoinModel.ownerId',
          to: 'JoinModel.relatedId',
          modify: modify,
        },
        to: 'RelatedModel.rid',
      },
    });
  }
});

function isSubclassOf(Constructor, SuperConstructor) {
  if (!isFunction(SuperConstructor)) {
    return false;
  }

  while (isFunction(Constructor)) {
    if (Constructor === SuperConstructor) {
      return true;
    }

    Constructor = Object.getPrototypeOf(Constructor);
  }

  return false;
}
