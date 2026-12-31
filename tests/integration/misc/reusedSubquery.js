const expect = require('expect.js');
const { Model } = require('../../../');

// A subquery that the app also runs on its own, or uses in several queries.
module.exports = (session) => {
  const { knex } = session;

  describe('a subquery that is used again', () => {
    const ofTenant = (query, id) => query.where(`${query.tableRef()}.tenantId`, id);

    // Not bound to a knex instance: each query gets its own.
    class Film extends Model {
      static tableName = 'rs_films';
      static filters = { tenant: ofTenant };
    }

    class Rating extends Model {
      static tableName = 'rs_ratings';
      static filters = { tenant: ofTenant };
    }

    before(async () => {
      for (const { tableName } of [Film, Rating]) {
        await knex.schema.dropTableIfExists(tableName);
        await knex.schema.createTable(tableName, (table) => {
          table.integer('id').primary();
          table.integer('tenantId');
          table.integer('filmId');
        });
        await knex(tableName).insert([
          { id: 1, tenantId: 1, filmId: 1 },
          { id: 2, tenantId: 2, filmId: 2 },
        ]);
      }
    });

    after(async () => {
      for (const { tableName } of [Film, Rating]) {
        await knex.schema.dropTableIfExists(tableName);
      }
    });

    const ids = (rows) => rows.map((row) => row.id);

    it("doesn't keep the filters of the query it was in", async () => {
      const BoundFilm = Film.bindKnex(knex);
      const films = BoundFilm.query().select('id').orderBy('id');
      const rated = (tenant) =>
        Rating.query(knex).filters({ tenant }).whereIn('filmId', films).orderBy('id');

      expect(ids(await rated(1))).to.eql([1]);
      expect(ids(await rated(2))).to.eql([2]);
      expect(ids(await Rating.query(knex).whereIn('filmId', films).orderBy('id'))).to.eql([1, 2]);

      expect(await films.resultSize()).to.equal(2);
      expect((await films.clone().page(0, 1)).total).to.equal(2);
      expect(films.toKnexQuery().toString()).to.not.contain('tenantId');
      expect(ids(await films)).to.eql([1, 2]);
    });

    it("doesn't keep the transaction of the query it was in", async () => {
      const films = Film.query().select('id').orderBy('id');

      const rows = await knex.transaction((trx) => Rating.query(trx).whereIn('filmId', films));
      expect(rows).to.have.length(2);

      expect(ids(await films.knex(knex))).to.eql([1, 2]);

      let error = null;
      try {
        await Film.query().whereIn('id', [1]);
      } catch (err) {
        error = err;
      }
      const other = Film.query().select('id');
      await knex.transaction((trx) => Rating.query(trx).whereIn('filmId', other));
      let otherError = null;
      try {
        await other;
      } catch (err) {
        otherError = err;
      }

      // The same as a query that was never a subquery: it has no connection.
      expect(otherError.message).to.equal(error.message);
    });
  });
};
