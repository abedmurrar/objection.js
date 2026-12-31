const expect = require('expect.js');
const Knex = require('knex');
const { Model } = require('../../../');

// The ids of `for(ids)` find the owners in a subquery when the relation starts from
// another column. It has to read the table of the schema that the query is in: with one
// schema for each tenant, the default one has other owners with these ids.
describe('the owners of relatedQuery().for(ids) in a schema', () => {
  const knex = Knex({ client: 'pg' });

  class Studio extends Model {
    static tableName = 'studios';
  }

  class Movie extends Model {
    static tableName = 'movies';

    static relationMappings = {
      studio: {
        relation: Model.BelongsToOneRelation,
        modelClass: Studio,
        join: { from: 'movies.studioId', to: 'studios.id' },
      },
      codes: {
        relation: Model.HasManyRelation,
        modelClass: Studio,
        join: { from: 'movies.code', to: 'studios.code' },
      },
    };
  }

  const sqlOf = (query) => query.toKnexQuery().toSQL().sql;
  const owners = (column, schema = '"app".') =>
    `(select "movies"."${column}" from ${schema}"movies" where "movies"."id" in (?))`;

  after(() => knex.destroy());

  it('should be read in the schema of the query', () => {
    expect(sqlOf(Movie.relatedQuery('studio', knex).for(1).withSchema('app'))).to.equal(
      `select "studios".* from "app"."studios" where "studios"."id" in ${owners('studioId')}`,
    );
    expect(sqlOf(Movie.relatedQuery('codes', knex).withSchema('app').for(1))).to.equal(
      `select "studios".* from "app"."studios" where "studios"."code" in ${owners('code')}`,
    );
  });

  it('should be read in the schema of a write', () => {
    const related = () => Movie.relatedQuery('codes', knex).for(1);

    for (const query of [related().patch({ name: 'New' }), related().delete()]) {
      expect(sqlOf(query.withSchema('app'))).to.contain(owners('code'));
    }
  });

  it('should be read without a schema when the query has none', () => {
    expect(sqlOf(Movie.relatedQuery('studio', knex).for(1))).to.contain(owners('studioId', ''));
  });

  it('should leave the schema of a query in for() alone', () => {
    const query = Movie.relatedQuery('studio', knex)
      .for(Movie.query().findById(1).withSchema('other'))
      .withSchema('app');

    expect(sqlOf(query)).to.contain('from "other"."movies"');
  });
});
