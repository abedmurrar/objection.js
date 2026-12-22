const expect = require('expect.js');
const Knex = require('knex');
const { Model } = require('../../../');

// The where clauses that a build hook adds are in their own scope: an
// `orWhere()` of the query can't escape them, and one of the hook can't escape
// the query's.
describe('where clauses of onBuild() hooks', () => {
  const knex = Knex({ client: 'pg' });

  class Item extends Model {
    static get tableName() {
      return 'items';
    }
  }

  after(() => knex.destroy());

  const sql = (query) => query.toKnexQuery().toString();

  it("an orWhere() of the query should not escape a hook's where", () => {
    expect(
      sql(
        Item.query(knex)
          .where('a', 1)
          .orWhere('b', 2)
          .onBuild((query) => query.whereNull('deletedAt')),
      ),
    ).to.equal('select "items".* from "items" where ("a" = 1 or "b" = 2) and "deletedAt" is null');
  });

  it("an orWhere() of a hook should not escape the query's where", () => {
    expect(
      sql(
        Item.query(knex)
          .where('tenantId', 7)
          .onBuild((query) => query.where('a', 1).orWhere('b', 2)),
      ),
    ).to.equal('select "items".* from "items" where "tenantId" = 7 and ("a" = 1 or "b" = 2)');
  });

  it('should scope the hooks of context({ onBuild })', () => {
    expect(
      sql(
        Item.query(knex)
          .context({ onBuild: (query) => query.where('tenantId', 7) })
          .where('a', 1)
          .orWhere('b', 2),
      ),
    ).to.equal('select "items".* from "items" where ("a" = 1 or "b" = 2) and "tenantId" = 7');
  });

  it('should not change a query whose clauses are all and-ed', () => {
    expect(
      sql(
        Item.query(knex)
          .where('a', 1)
          .onBuild((query) => query.where('b', 2)),
      ),
    ).to.equal('select "items".* from "items" where "a" = 1 and "b" = 2');
  });

  it('should keep the values bound', () => {
    const { bindings } = Item.query(knex)
      .where('a', "x' or 1=1 --")
      .orWhere('b', 2)
      .onBuild((query) => query.where('c', "'; drop table items; --"))
      .toKnexQuery()
      .toSQL();

    expect(bindings).to.eql(["x' or 1=1 --", 2, "'; drop table items; --"]);
  });
});
