const expect = require('expect.js');
const { Model } = require('../../../');

// Many-to-many writes on SQLite tables without a rowid. They filtered the
// related rows by `_rowid_`, and threw `no such column: _rowid_`.
module.exports = (session) => {
  if (!session.isSqlite()) {
    return;
  }

  describe('many-to-many writes on SQLite tables WITHOUT ROWID', () => {
    const knex = session.knex;

    class Tag extends Model {
      static tableName = 'wr_tag';
    }

    // A related model with a composite id.
    class Slot extends Model {
      static tableName = 'wr_slot';
      static idColumn = ['day', 'hour'];
    }

    class Movie extends Model {
      static tableName = 'wr_movie';

      static relationMappings = {
        tags: {
          relation: Model.ManyToManyRelation,
          modelClass: Tag,
          join: {
            from: 'wr_movie.id',
            through: { from: 'wr_movie_tag.movieId', to: 'wr_movie_tag.tagId' },
            to: 'wr_tag.id',
          },
        },
        slots: {
          relation: Model.ManyToManyRelation,
          modelClass: Slot,
          join: {
            from: 'wr_movie.id',
            through: {
              from: 'wr_movie_slot.movieId',
              to: ['wr_movie_slot.day', 'wr_movie_slot.hour'],
            },
            to: ['wr_slot.day', 'wr_slot.hour'],
          },
        },
      };
    }

    const tables = ['wr_movie_slot', 'wr_movie_tag', 'wr_slot', 'wr_tag', 'wr_movie'];

    before(async () => {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.raw('create table wr_movie (id integer primary key, title text)');
      await knex.raw('create table wr_tag (id text primary key, name text) without rowid');
      await knex.raw(
        'create table wr_movie_tag (movieId integer, tagId text, primary key (movieId, tagId)) without rowid',
      );
      await knex.raw(
        'create table wr_slot (day text, hour integer, label text, primary key (day, hour)) without rowid',
      );
      await knex.raw(
        'create table wr_movie_slot (movieId integer, day text, hour integer, primary key (movieId, day, hour)) without rowid',
      );
    });

    after(async () => {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    let movie;

    beforeEach(async () => {
      for (const table of tables) {
        await knex(table).delete();
      }

      await knex('wr_movie').insert([
        { id: 1, title: 'one' },
        { id: 2, title: 'two' },
      ]);
      await knex('wr_tag').insert([
        { id: 'a', name: 'A' },
        { id: 'b', name: 'B' },
        { id: 'c', name: 'C' },
      ]);
      await knex('wr_movie_tag').insert([
        { movieId: 1, tagId: 'a' },
        { movieId: 1, tagId: 'b' },
        { movieId: 2, tagId: 'c' },
      ]);
      await knex('wr_slot').insert([
        { day: 'mon', hour: 9, label: 'x' },
        { day: 'mon', hour: 10, label: 'x' },
        { day: 'tue', hour: 9, label: 'x' },
      ]);
      await knex('wr_movie_slot').insert([
        { movieId: 1, day: 'mon', hour: 9 },
        { movieId: 1, day: 'mon', hour: 10 },
        { movieId: 2, day: 'tue', hour: 9 },
      ]);

      movie = await Movie.query(knex).findById(1);
    });

    it('patch() changes the related rows the filters pick', async () => {
      const count = await movie.$relatedQuery('tags', knex).patch({ name: 'X' }).where('name', 'A');
      const tags = await knex('wr_tag').orderBy('id');

      expect(count).to.equal(1);
      expect(tags.map((tag) => tag.name)).to.eql(['X', 'B', 'C']);
    });

    it('delete() deletes only the related rows of the owner', async () => {
      const count = await movie.$relatedQuery('tags', knex).delete();
      const tags = await knex('wr_tag').orderBy('id');

      expect(count).to.equal(2);
      expect(tags.map((tag) => tag.id)).to.eql(['c']);
    });

    it('unrelate() removes the join rows', async () => {
      await movie.$relatedQuery('tags', knex).unrelate().where('wr_tag.id', 'b');
      const joins = await knex('wr_movie_tag').orderBy('tagId');

      expect(joins.map((row) => row.tagId)).to.eql(['a', 'c']);
    });

    it('patch() and delete() of related rows with a composite id', async () => {
      await movie.$relatedQuery('slots', knex).patch({ label: 'y' }).where('wr_slot.hour', 10);
      expect((await knex('wr_slot').orderBy(['day', 'hour'])).map((slot) => slot.label)).to.eql([
        'x',
        'y',
        'x',
      ]);

      const count = await movie.$relatedQuery('slots', knex).delete();
      const slots = await knex('wr_slot');

      expect(count).to.equal(2);
      expect(slots.map((slot) => `${slot.day}:${slot.hour}`)).to.eql(['tue:9']);
    });
  });
};
