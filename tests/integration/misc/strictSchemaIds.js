const { expect } = require('chai');
const { Model, ValidationError } = require('../../../');

// A `jsonSchema` with `additionalProperties: false` that doesn't list the id, as no
// insert gives one. `patchMany()` and the updates of `upsertGraph()` only find the
// row by it.
module.exports = (session) => {
  const { knex } = session;

  describe('ids that a strict jsonSchema does not list', () => {
    class Review extends Model {
      static tableName = 'strict_reviews';
      static jsonSchema = {
        type: 'object',
        required: ['score'],
        additionalProperties: false,
        properties: {
          movieId: { type: 'integer' },
          score: { type: 'integer' },
        },
      };
    }

    class Movie extends Model {
      static tableName = 'strict_movies';
      static jsonSchema = {
        type: 'object',
        required: ['title'],
        additionalProperties: false,
        properties: {
          title: { type: 'string' },
          details: {
            type: ['object', 'null'],
            additionalProperties: false,
            properties: { country: { type: 'string' } },
          },
        },
      };
      static relationMappings = {
        reviews: {
          relation: Model.HasManyRelation,
          modelClass: Review,
          join: { from: 'strict_movies.id', to: 'strict_reviews.movieId' },
        },
      };
    }

    class Credit extends Model {
      static tableName = 'strict_credits';
      static idColumn = ['movieId', 'personId'];
      static jsonSchema = {
        type: 'object',
        additionalProperties: false,
        properties: { movieId: { type: 'integer' }, role: { type: 'string' } },
      };
    }

    before(async () => {
      for (const table of ['strict_reviews', 'strict_credits', 'strict_movies']) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('strict_movies', (table) => {
        table.increments('id');
        table.string('title');
        table.json('details');
      });
      await knex.schema.createTable('strict_reviews', (table) => {
        table.increments('id');
        table.integer('movieId');
        table.integer('score');
      });
      await knex.schema.createTable('strict_credits', (table) => {
        table.integer('movieId');
        table.integer('personId');
        table.string('role');
        table.primary(['movieId', 'personId']);
      });
    });

    after(async () => {
      for (const table of ['strict_reviews', 'strict_credits', 'strict_movies']) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    beforeEach(async () => {
      await knex('strict_reviews').delete();
      await knex('strict_credits').delete();
      await knex('strict_movies').delete();
      await knex('strict_movies').insert([
        { id: 1, title: 'a' },
        { id: 2, title: 'b' },
      ]);
      // Not an id that the sequence of PostgreSQL gives to the first new review.
      await knex('strict_reviews').insert({ id: 100, movieId: 1, score: 1 });
      await knex('strict_credits').insert([
        { movieId: 1, personId: 1, role: 'a' },
        { movieId: 1, personId: 2, role: 'b' },
      ]);
    });

    const titles = () => knex('strict_movies').orderBy('id').pluck('title');

    async function errorOf(query) {
      const err = await query.then(
        () => null,
        (err) => err,
      );
      expect(err).to.be.an.instanceOf(ValidationError);
      return Object.keys(err.data);
    }

    for (const method of ['patchMany', 'updateMany']) {
      it(`${method}() should take them`, async () => {
        const count = await Movie.query(knex)[method]([
          { id: 1, title: 'a2' },
          { id: 2, title: 'b2' },
        ]);

        expect(count).to.equal(2);
        expect(await titles()).to.eql(['a2', 'b2']);
      });

      it(`${method}() should take the columns of a composite id`, async () => {
        await Credit.query(knex)[method]([
          { movieId: 1, personId: 1, role: 'a2' },
          { movieId: 1, personId: 2, role: 'b2' },
        ]);

        expect(await knex('strict_credits').orderBy('personId').pluck('role')).to.eql(['a2', 'b2']);
      });

      it(`${method}() should still validate the rest of the rows`, async () => {
        const row = { id: 1, title: 'a2' };
        const run = (row) => errorOf(Movie.query(knex)[method]([row]));

        expect(await run({ ...row, title: 1 })).to.eql(['title']);
        expect(await run({ ...row, year: 1 })).to.eql(['year']);
        expect(await run({ ...row, details: { id: 1 } })).to.eql(['details.id']);
        expect(await titles()).to.eql(['a', 'b']);
      });
    }

    it('updateMany() should still need the required properties', async () => {
      expect(await errorOf(Movie.query(knex).updateMany([{ id: 1 }]))).to.eql(['title']);
    });

    it('patchMany() should validate an id that the schema lists', async () => {
      const rows = [{ movieId: 'one', personId: 1, role: 'a2' }];
      expect(await errorOf(Credit.query(knex).patchMany(rows))).to.eql(['movieId']);
    });

    for (const update of [false, true]) {
      it(`upsertGraph() should take them in the rows that it updates, with update: ${update}`, async () => {
        await Movie.query(knex).upsertGraph(
          { id: 1, title: 'a2', reviews: [{ id: 100, score: 2 }, { score: 3 }] },
          { update },
        );

        expect(await titles()).to.eql(['a2', 'b']);
        expect(await knex('strict_reviews').orderBy('score').select('movieId', 'score')).to.eql([
          { movieId: 1, score: 2 },
          { movieId: 1, score: 3 },
        ]);
      });
    }

    it('upsertGraph() should still validate the rest of the rows', async () => {
      const graph = { id: 1, title: 'a2', reviews: [{ id: 100, score: 'x' }] };
      expect(await errorOf(Movie.query(knex).upsertGraph(graph))).to.eql(['reviews[0].score']);
    });

    // These write the id.
    it('insert(), insertGraph() and patch() should still reject them', async () => {
      const row = { id: 3, title: 'c' };

      expect(await errorOf(Movie.query(knex).insert(row))).to.eql(['id']);
      expect(await errorOf(Movie.query(knex).insertGraph(row))).to.eql(['id']);
      expect(await errorOf(Movie.query(knex).findById(1).patch(row))).to.eql(['id']);
      expect(await titles()).to.eql(['a', 'b']);
    });
  });
};
