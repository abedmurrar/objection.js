const Knex = require('knex');
const expect = require('expect.js');
const { Model, fn, knexSnakeCaseMappers } = require('../../../');

// SQL that objection writes itself must have the names that knex converts, and
// keep those that belong to the database, like the `excluded` row of an upsert.
module.exports = (session) => {
  describe('names in upper case with knexSnakeCaseMappers()', () => {
    let knex;

    class Movie extends Model {
      static tableName = 'upperNamesMovie';
    }

    class Seat extends Model {
      static tableName = 'upperNamesSeat';
      static idColumn = ['hallId', 'seatId'];
    }

    before(async () => {
      knex = Knex({ ...session.opt.knexConfig, ...knexSnakeCaseMappers({ upperCase: true }) });

      await knex.schema.dropTableIfExists('upperNamesMovie');
      await knex.schema.createTable('upperNamesMovie', (table) => {
        table.integer('id').primary();
        table.string('imdbCode', 20).unique();
        table.string('movieTitle');
        table.integer('voteCount');
      });
    });

    after(async () => {
      await knex.schema.dropTableIfExists('upperNamesMovie');
      await knex.schema.dropTableIfExists('upperNamesSeat');
      await knex.destroy();
    });

    beforeEach(async () => {
      await knex('upperNamesMovie').delete();
      await knex('upperNamesMovie').insert({
        id: 1,
        imdbCode: 'tt1',
        movieTitle: 'old',
        voteCount: 5,
      });
    });

    const upsert = async (merge) => {
      await Movie.query(knex)
        .insert({ id: 1, imdbCode: 'tt1', movieTitle: 'new', voteCount: 2 })
        .onConflict('imdbCode')
        .merge(...merge);

      const row = await knex('upperNamesMovie').first();
      return [row.movieTitle, row.voteCount];
    };

    it('merge() should update every column', async () => {
      expect(await upsert([])).to.eql(['new', 2]);
    });

    it('merge([columns]) should update the columns', async () => {
      expect(await upsert([['movieTitle']])).to.eql(['new', 5]);
    });

    it('fn.excluded() should be the value of the insert', async () => {
      expect(
        await upsert([{ voteCount: Movie.ref('voteCount').plus(fn.excluded('voteCount')) }]),
      ).to.eql(['old', 7]);
    });

    if (session.isMySql()) {
      it('a batch insert should give the models the generated part of their composite ids', async () => {
        await knex.schema.dropTableIfExists('upperNamesSeat');
        await knex.raw(
          'create table ?? (?? int not null, ?? int not null auto_increment, primary key (??, ??), index (??))',
          ['upperNamesSeat', 'hallId', 'seatId', 'hallId', 'seatId', 'seatId'],
        );

        const seats = await Seat.query(knex).insert([{ hallId: 1 }, { hallId: 2 }]);
        const rows = await knex('upperNamesSeat').orderBy('seatId');

        expect(rows).to.have.length(2);
        expect(seats.map((seat) => seat.toJSON())).to.eql(rows.map((row) => ({ ...row })));
      });
    }
  });
};
