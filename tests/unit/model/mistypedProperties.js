const fs = require('node:fs');
const path = require('node:path');
const expect = require('expect.js');
const Knex = require('knex');
const { Model, QueryBuilder } = require('../../../');
const { meantHook, meantSetting } = require('../../../lib/model/mistypedProperties');
const { resetWarnings } = require('../../../lib/utils/warning');

// `static jsonSchma` turned the validation off without a word, and `beforeInsert()` without
// the `$`, like one that hashes a password, never ran.
describe('mistyped properties of a model class', () => {
  const knex = Knex({ client: 'mysql2' });
  const originalEmitWarning = process.emitWarning;
  let warnings;

  beforeEach(() => {
    resetWarnings();
    warnings = [];
    process.emitWarning = (message, { type, code }) => warnings.push({ message, type, code });
  });

  afterEach(() => {
    process.emitWarning = originalEmitWarning;
  });

  after(() => knex.destroy());

  function warningsOf(modelClass) {
    warnings = [];
    modelClass.fromJson({ title: 'a' });
    return warnings.map((it) => it.message);
  }

  it('should warn once about a static property', () => {
    class Movie extends Model {
      static tableName = 'movies';
      static jsonSchma = { type: 'object', required: ['title'] };
    }

    Movie.fromJson({});
    Movie.fromJson({});
    Movie.bindKnex(knex).fromJson({});

    expect(warnings).to.eql([
      {
        message:
          'The model class Movie has a static property "jsonSchma", which objection doesn\'t ' +
          'use. Did you mean "jsonSchema"?',
        type: 'ObjectionWarning',
        code: 'OBJECTION_MODEL_PROPERTY',
      },
    ]);
  });

  it('should warn for a class that is only read', () => {
    class Movie extends Model {
      static tableName = 'movies';
      static jsonAttribute = ['tags'];
    }

    Movie.fromDatabaseJson({ id: 1, tags: '[]' });
    Movie.getJsonAttributes();

    expect(warnings).to.have.length(1);
    expect(warnings[0].message).to.contain('Did you mean "jsonAttributes"?');
  });

  it('should warn about hooks, also without the $', () => {
    class User extends Model {
      static tableName = 'users';
      static beforeInsrt() {}
      beforeInsert() {}
      $beforeUdpate() {}
    }

    expect(warningsOf(User)).to.eql([
      'The model class User has a static property "beforeInsrt", which objection doesn\'t ' +
        'use. Did you mean "beforeInsert"?',
      'The model class User has a method "beforeInsert", which objection doesn\'t use. ' +
        'Did you mean "$beforeInsert"?',
      'The model class User has a method "$beforeUdpate", which objection doesn\'t use. ' +
        'Did you mean "$beforeUpdate"?',
    ]);
  });

  it('should name the class that has the property', () => {
    class BaseModel extends Model {
      static queryBuilder = QueryBuilder;
    }

    class Movie extends BaseModel {
      static tableName = 'movies';
    }

    class Review extends BaseModel {
      static tableName = 'reviews';
    }

    expect(warningsOf(Movie)).to.eql([
      'The model class BaseModel has a static property "queryBuilder", which objection ' +
        'doesn\'t use. Did you mean "QueryBuilder"?',
    ]);
    expect(warningsOf(Review)).to.eql([]);
  });

  it("should not call the class's getters", () => {
    let calls = 0;

    class Movie extends Model {
      static tableName = 'movies';
      static get relationMapping() {
        calls++;
        return {};
      }
    }

    expect(warningsOf(Movie)).to.have.length(1);
    expect(calls).to.be(0);
  });

  it('should not warn when the class has the right one too', () => {
    class BaseModel extends Model {
      static jsonSchemas = {};
      beforeInsert() {}
    }

    class Movie extends BaseModel {
      static tableName = 'movies';
      static jsonSchema = { type: 'object' };
      $beforeInsert() {
        this.beforeInsert();
      }
    }

    expect(warningsOf(Movie)).to.eql([]);
  });

  it("should not warn about an app's own properties", () => {
    class Movie extends Model {
      static tableName = 'movies';
      static column = 'title';
      static currency = 'USD';
      static idProp = 'id';
      static fields = ['title'];
      static refs = [];
      static filter(query) {
        return query;
      }
      static modifier() {}
      parseJson() {}
      formatJson() {}
      beforeSave() {}
      $refresh() {}
    }

    expect(warningsOf(Movie)).to.eql([]);
  });

  it("should not take one of objection's for another one", () => {
    const names = (target) => Object.getOwnPropertyNames(target);

    expect(names(Model).filter((name) => !name.startsWith('$$') && meantSetting(name))).to.eql([]);
    expect(names(Model.prototype).filter((name) => meantHook(name))).to.eql([]);
  });

  it('should know every static property of the docs', () => {
    const page = path.join(__dirname, '../../../doc/api/model/static-properties.md');
    const properties = [...fs.readFileSync(page, 'utf8').matchAll(/^## `static` (\w+)/gm)]
      .map((match) => match[1])
      // Every query throws without the first one, and the names of the others are too close
      // to those that an app can have, like `idProp`, or hardly ever set.
      .filter((name) => !['tableName', 'uidProp', 'uidRefProp', 'dbRefProp'].includes(name))
      .filter((name) => name !== 'propRefRegex' && !name.endsWith('Relation'));

    expect(properties.length).to.be.greaterThan(15);
    expect(properties.filter((name) => meantSetting(`${name}x`) !== name)).to.eql([]);
  });
});
