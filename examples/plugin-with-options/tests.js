'use strict';

const sessionPluginFactory = require('./');
const expect = require('expect.js');
const { Model } = require('objection');
const Knex = require('knex');

const ISO_DATE_REGEX = /\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d:[0-5]\d\.\d+([+-][0-2]\d:[0-5]\d|Z)/;

describe('example plugin tests', () => {
  let knex;

  before(() => {
    knex = Knex({
      client: 'sqlite3',
      useNullAsDefault: true,
      connection: {
        filename: './test.db',
      },
    });
  });

  before(() => {
    return knex.schema.createTable('people', (table) => {
      table.increments('id').primary();
      table.string('name');
      table.string('createdBy');
      table.string('createdAt');
      table.string('modifiedBy');
      table.string('modifiedAt');
    });
  });

  after(() => {
    return knex.schema.dropTable('people');
  });

  after(() => {
    return knex.destroy();
  });

  beforeEach(() => {
    return knex('people').delete();
  });

  it('should add `createdBy` and `createdAt` properties automatically on insert', () => {
    const sessionPlugin = sessionPluginFactory();

    const session = {
      userId: 'foo',
    };

    class Person extends sessionPlugin(Model) {
      static get tableName() {
        return 'people';
      }
    }

    return Person.query(knex)
      .session(session)
      .insert({ name: 'Sam Reed' })
      .then((sam) => {
        expect(sam.createdBy).to.equal(session.userId);
        expect(sam.createdAt).to.match(ISO_DATE_REGEX);
      });
  });

  it('should add `modifiedBy` and `modifiedAt` properties automatically on update', () => {
    const sessionPlugin = sessionPluginFactory();

    class Person extends sessionPlugin(Model) {
      static get tableName() {
        return 'people';
      }
    }

    return Person.query(knex)
      .session({ userId: 'foo' })
      .insert({ name: 'Sam Reed' })
      .then((sam) => {
        return sam.$query(knex).session({ userId: 'bar' }).patchAndFetch({ name: 'Samuel Reed' });
      })
      .then((samuel) => {
        expect(samuel.createdBy).to.equal('foo');
        expect(samuel.createdAt).to.match(ISO_DATE_REGEX);
        expect(samuel.modifiedBy).to.equal('bar');
        expect(samuel.modifiedAt).to.match(ISO_DATE_REGEX);
      });
  });

  it('should not add `modifiedBy` or `createdBy` if `options.setModifiedBy` and `options.setCreatedBy` are false', () => {
    const sessionPlugin = sessionPluginFactory({
      setModifiedBy: false,
      setCreatedBy: false,
    });

    class Person extends sessionPlugin(Model) {
      static get tableName() {
        return 'people';
      }
    }

    return Person.query(knex)
      .session({ userId: 'foo' })
      .insert({ name: 'Sam Reed' })
      .then((sam) => {
        return sam.$query(knex).session({ userId: 'bar' }).patchAndFetch({ name: 'Samuel Reed' });
      })
      .then((samuel) => {
        expect(samuel.createdBy).to.equal(null);
        expect(samuel.createdAt).to.match(ISO_DATE_REGEX);
        expect(samuel.modifiedBy).to.equal(null);
        expect(samuel.modifiedAt).to.match(ISO_DATE_REGEX);
      });
  });
});
