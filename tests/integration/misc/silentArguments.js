const expect = require('expect.js');
const { Model, fn, raw, ref } = require('../../../');

// Arguments that were left out, or written as something else, without an error.
module.exports = (session) => {
  const { knex } = session;

  describe('arguments that were left out without an error', () => {
    class Film extends Model {
      static tableName = 'sa_films';
      static jsonAttributes = ['data'];
    }

    before(async () => {
      Film.knex(knex);

      await knex.schema.dropTableIfExists('sa_films');
      await knex.schema.createTable('sa_films', (table) => {
        table.integer('id').primary();
        table.string('title');
        table.integer('year');
        table.integer('remakeOf');
        table.jsonb('data');
      });
    });

    beforeEach(async () => {
      await Film.query().delete();
      await Film.query().insert([
        { id: 1, title: 'Alien', year: 1979, remakeOf: 1, data: { a: 1 } },
        { id: 2, title: 'Dune', year: 2021, remakeOf: 1, data: { a: 2 } },
      ]);
    });

    after(() => knex.schema.dropTableIfExists('sa_films'));

    it('merge() with one column keeps the others', async () => {
      await Film.query()
        .insert({ id: 1, title: 'Aliens', year: 1986 })
        .onConflict('id')
        .merge('title');

      const film = await Film.query().findById(1);
      expect(film.title).to.equal('Aliens');
      expect(film.year).to.equal(1979);
    });

    it('whereInComposite() with a ref() in the values', async () => {
      const films = await Film.query().whereInComposite(
        ['id', 'year'],
        [
          [ref('remakeOf'), 1979],
          [2, 1900],
        ],
      );

      expect(films.map((film) => film.id)).to.eql([1]);
    });

    it('SQL in a JSON value throws, and works as the error says', async () => {
      let error = null;

      try {
        await Film.query()
          .findById(1)
          .patch({ data: { title: ref('title') } });
      } catch (err) {
        error = err;
      }

      expect(error.message).to.contain('not run as SQL inside a JSON value');
      expect((await Film.query().findById(1)).data).to.eql({ a: 1 });

      await Film.query()
        .findById(1)
        .patch({ 'data:title': ref('title') });
      expect((await Film.query().findById(1)).data).to.eql({ a: 1, title: 'Alien' });

      const document = session.isMySql()
        ? fn.jsonObject({ title: ref('title') })
        : raw(`${session.isPostgres() ? 'jsonb_build_object' : 'json_object'}('title', ??)`, [
            'title',
          ]);

      await Film.query().findById(2).patch({ data: document });
      expect((await Film.query().findById(2)).data).to.eql({ title: 'Dune' });
    });
  });
};
