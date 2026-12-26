const expect = require('expect.js');
const { Model, raw } = require('../../../');

// `upsertGraph(graph, { updateBatchSize })` updates the rows of a table that get
// values for the same columns in one statement, and leaves every row that has
// more to do than that to an update of its own.
module.exports = (session) => {
  const knex = session.knex;

  describe('upsertGraph() with updateBatchSize', () => {
    let updates;

    class BaseModel extends Model {
      static jsonAttributes = ['meta'];
    }

    const defineModels = (
      MovieBase = BaseModel,
      { ShownMoviesRelation = Model.ManyToManyRelation, StudioBase = BaseModel } = {},
    ) => {
      class Movie extends MovieBase {
        static tableName = 'update_batches_movie';
      }

      class Studio extends StudioBase {
        static tableName = 'update_batches_studio';

        static get relationMappings() {
          return {
            movies: {
              relation: Model.HasManyRelation,
              modelClass: Movie,
              join: { from: 'update_batches_studio.id', to: 'update_batches_movie.studioId' },
            },

            // The movies that the studio shows, of any studio.
            shownMovies: {
              relation: ShownMoviesRelation,
              modelClass: Movie,
              modify: (query) => query.where('update_batches_movie.position', '<', 100),
              join: {
                from: 'update_batches_studio.id',
                through: {
                  from: 'update_batches_showing.studioId',
                  to: 'update_batches_showing.movieId',
                  extra: ['screen'],
                },
                to: 'update_batches_movie.id',
              },
            },
          };
        }
      }

      return { Movie, Studio };
    };

    const onQuery = ({ sql }) => {
      if (/^update/i.test(sql)) {
        updates.push(sql);
      }
    };

    const movies = () =>
      defineModels()
        .Movie.query(knex)
        .orderBy('id')
        .then((rows) => rows.map((row) => row.toJSON()));

    before(async () => {
      await knex.schema
        .dropTableIfExists('update_batches_showing')
        .dropTableIfExists('update_batches_movie')
        .dropTableIfExists('update_batches_studio')
        .createTable('update_batches_showing', (table) => {
          table.integer('studioId').notNullable();
          table.integer('movieId').notNullable();
          table.integer('screen');
          table.primary(['studioId', 'movieId']);
        })
        .createTable('update_batches_studio', (table) => {
          table.increments('id').primary();
          table.string('name');
        })
        .createTable('update_batches_movie', (table) => {
          table.increments('id').primary();
          table.integer('studioId');
          table.string('title');
          table.integer('position');
          table.double('rating');
          table.json('meta');
        });

      knex.on('query', onQuery);
    });

    after(async () => {
      knex.removeListener('query', onQuery);
      await knex.schema
        .dropTableIfExists('update_batches_showing')
        .dropTableIfExists('update_batches_movie')
        .dropTableIfExists('update_batches_studio');
    });

    const reset = async () => {
      await knex('update_batches_showing').delete();
      await knex('update_batches_movie').delete();
      await knex('update_batches_studio').delete();
      await knex('update_batches_studio').insert([
        { id: 1, name: 'North' },
        { id: 2, name: 'South' },
      ]);
      await knex('update_batches_movie').insert(
        [1, 2, 3, 4, 5].map((id) => ({
          id,
          studioId: id === 5 ? 2 : 1,
          title: `Movie ${id}`,
          position: id,
          rating: 0.1234567891,
          meta: JSON.stringify({ tags: [id] }),
        })),
      );
      // Studio 1 shows the movies 1 to 4, and studio 2 the movies 4 and 5.
      await knex('update_batches_showing').insert(
        [1, 2, 3, 4, 5].map((movieId) => ({
          studioId: movieId === 5 ? 2 : 1,
          movieId,
          screen: movieId,
        })),
      );
      await knex('update_batches_showing').insert({ studioId: 2, movieId: 4, screen: 9 });
      updates = [];
    };

    beforeEach(reset);

    const row = (id, changes) => ({
      id,
      studioId: 1,
      title: `Movie ${id}`,
      position: id,
      rating: 0.1234567891,
      meta: { tags: [id] },
      ...changes,
    });
    const fifth = row(5, { studioId: 2 });

    // Changes the title and the json of the movies 1 to 4, and the studio.
    const graph = () => ({
      id: 1,
      name: 'North Pictures',
      movies: [1, 2, 3, 4].map((id) => ({
        id,
        title: `New ${id}`,
        meta: { tags: [id, "it's"], note: null },
      })),
    });
    const changedMovies = () => [
      ...[1, 2, 3, 4].map((id) =>
        row(id, { title: `New ${id}`, meta: { tags: [id, "it's"], note: null } }),
      ),
      fifth,
    ];

    it('should update the rows of a table in one statement', async () => {
      const { Studio } = defineModels();
      await Studio.query(knex).upsertGraph(graph(), { updateBatchSize: 100 });

      expect(updates).to.have.length(2);
      expect(await movies()).to.eql(changedMovies());
      expect((await knex('update_batches_studio').where('id', 1).first()).name).to.equal(
        'North Pictures',
      );
    });

    it('should return the same graph and write the same rows as without the option', async () => {
      const { Studio } = defineModels();
      const batched = await Studio.query(knex).upsertGraph(graph(), { updateBatchSize: 100 });

      await reset();
      const single = await Studio.query(knex).upsertGraph(graph());

      expect(updates).to.have.length(5);
      expect(await movies()).to.eql(changedMovies());
      expect(batched.toJSON()).to.eql(single.toJSON());
      expect(batched.movies.map((it) => it.title)).to.eql(['New 1', 'New 2', 'New 3', 'New 4']);
    });

    it('should write at most updateBatchSize rows in a statement', async () => {
      const { Studio } = defineModels();
      await Studio.query(knex).upsertGraph(graph(), { updateBatchSize: 3 });

      // The studio, and three movies and one.
      expect(updates).to.have.length(3);
      expect(await movies()).to.eql(changedMovies());
    });

    it('should work with updates, in a transaction', async () => {
      const { Studio } = defineModels();

      await Studio.transaction(knex, (trx) =>
        Studio.query(trx).upsertGraph(graph(), { updateBatchSize: 100, update: true }),
      );

      expect(updates).to.have.length(2);
      expect(await movies()).to.eql(changedMovies());
    });

    it('should not write the columns that a row leaves unchanged', async () => {
      const { Studio } = defineModels();

      await Studio.query(knex).upsertGraph(
        {
          id: 1,
          movies: [
            { id: 1, title: 'New 1' },
            { id: 2, title: 'New 2', position: 2 },
            { id: 3, position: 30, rating: 0.5 },
            { id: 4, title: 'Movie 4' },
          ],
        },
        { updateBatchSize: 100 },
      );

      // The titles of 1 and 2, and the row 3. Nothing changes in 4.
      expect(updates).to.have.length(2);
      expect(updates.filter((sql) => /title/.test(sql) && /rating|position/.test(sql))).to.eql([]);
      expect(await movies()).to.eql([
        row(1, { title: 'New 1' }),
        row(2, { title: 'New 2' }),
        row(3, { position: 30, rating: 0.5 }),
        row(4),
        fifth,
      ]);
    });

    it('should relate rows in one statement', async () => {
      const { Studio } = defineModels();

      await Studio.query(knex).upsertGraph(
        { id: 2, movies: [{ id: 5 }, { id: 1 }, { id: 2 }] },
        { updateBatchSize: 100, relate: true },
      );

      expect(updates).to.have.length(1);
      expect((await movies()).map((it) => it.studioId)).to.eql([2, 2, 1, 1, 2]);
    });

    describe('the rows of a many-to-many relation', () => {
      const showings = () =>
        knex('update_batches_showing').orderBy(['studioId', 'movieId']).select('*');
      const shownGraph = () => ({
        id: 1,
        shownMovies: [1, 2, 3, 4].map((id) => ({ id, title: `New ${id}` })),
      });
      const shownMovies = () => [
        ...[1, 2, 3, 4].map((id) => row(id, { title: `New ${id}` })),
        fifth,
      ];

      it('should update the rows in one statement, and leave the join rows', async () => {
        const { Studio } = defineModels();
        const showingsBefore = await showings();
        const batched = await Studio.query(knex).upsertGraph(shownGraph(), {
          updateBatchSize: 100,
        });

        expect(updates).to.have.length(1);
        expect(await movies()).to.eql(shownMovies());
        expect(await showings()).to.eql(showingsBefore);

        await reset();
        const single = await Studio.query(knex).upsertGraph(shownGraph());

        expect(updates).to.have.length(4);
        expect(await movies()).to.eql(shownMovies());
        expect(batched.toJSON()).to.eql(single.toJSON());
      });

      it('should update them with the rows of the same table in other relations', async () => {
        const { Studio } = defineModels();

        await Studio.query(knex).upsertGraph(
          {
            id: 2,
            movies: [{ id: 5, title: 'New 5' }],
            shownMovies: [{ id: 4, title: 'New 4' }],
          },
          { updateBatchSize: 100, noDelete: true },
        );

        expect(updates).to.have.length(1);
        expect(await movies()).to.eql([
          row(1),
          row(2),
          row(3),
          row(4, { title: 'New 4' }),
          { ...fifth, title: 'New 5' },
        ]);
      });

      it('should relate rows and update them in one statement', async () => {
        const { Studio } = defineModels();

        await Studio.query(knex).upsertGraph(
          { id: 2, shownMovies: [1, 2, 4, 5].map((id) => ({ id, title: `New ${id}` })) },
          { updateBatchSize: 100, relate: true },
        );

        expect(updates).to.have.length(1);
        expect((await movies()).map((it) => it.title)).to.eql([
          'New 1',
          'New 2',
          'Movie 3',
          'New 4',
          'New 5',
        ]);
        expect((await showings()).filter((it) => it.studioId === 2).map((it) => it.movieId)).to.eql(
          [1, 2, 4, 5],
        );
      });

      it('should update a row with join table extras by itself', async () => {
        const { Studio } = defineModels();

        await Studio.query(knex).upsertGraph(
          {
            id: 1,
            shownMovies: [
              { id: 1, title: 'New 1', screen: 11 },
              { id: 2, title: 'New 2' },
              { id: 3, title: 'New 3' },
              { id: 4, title: 'New 4' },
            ],
          },
          { updateBatchSize: 100 },
        );

        // The movie 1 and its join row, and the movies 2 to 4.
        expect(updates).to.have.length(3);
        expect(await movies()).to.eql(shownMovies());
        expect((await showings()).map((it) => it.screen)).to.eql([11, 2, 3, 4, 9, 5]);
      });

      it('should update a row in two places of the graph by itself', async () => {
        const { Studio } = defineModels();

        await Studio.query(knex).upsertGraph(
          [
            { id: 1, shownMovies: [1, 2, 3, 4].map((id) => ({ id, title: `New ${id}` })) },
            { id: 2, shownMovies: [{ id: 4, position: 40 }, { id: 5 }] },
          ],
          { updateBatchSize: 100 },
        );

        expect(await movies()).to.eql([
          ...[1, 2, 3].map((id) => row(id, { title: `New ${id}` })),
          row(4, { title: 'New 4', position: 40 }),
          fifth,
        ]);
        // The movies 1 to 3, and one for each place of the movie 4.
        expect(updates).to.have.length(3);
      });

      it('should update each row by itself when its update query is overridden', async () => {
        const calls = [];

        class CustomRelation extends Model.ManyToManyRelation {
          patch(...args) {
            calls.push('patch');
            return super.patch(...args);
          }
        }

        class CustomStudio extends BaseModel {
          $relatedQuery(...args) {
            calls.push('$relatedQuery');
            return super.$relatedQuery(...args);
          }
        }

        for (const [name, options] of Object.entries({
          patch: { ShownMoviesRelation: CustomRelation },
          $relatedQuery: { StudioBase: CustomStudio },
        })) {
          await reset();
          calls.length = 0;

          await defineModels(BaseModel, options)
            .Studio.query(knex)
            .upsertGraph(shownGraph(), { updateBatchSize: 100 });

          expect(updates).to.have.length(4);
          expect(calls).to.eql([name, name, name, name]);
          expect(await movies()).to.eql(shownMovies());
        }
      });
    });

    it('should update a row with a SQL value by itself', async () => {
      const { Studio } = defineModels();

      await Studio.query(knex).upsertGraph(
        {
          id: 1,
          movies: [
            { id: 1, position: raw('?? + 10', 'position') },
            { id: 2, position: 20 },
            { id: 3, position: 30 },
            { id: 4 },
          ],
        },
        { updateBatchSize: 100 },
      );

      expect(updates).to.have.length(2);
      expect((await movies()).map((it) => it.position)).to.eql([11, 20, 30, 4, 5]);
    });

    it('should update each row by itself when the model has update hooks', async () => {
      const calls = [];
      const hooks = {
        $beforeUpdate: class extends BaseModel {
          async $beforeUpdate(opt, context) {
            await super.$beforeUpdate(opt, context);
            calls.push([opt.old.title, this.title]);
          }
        },
        $afterUpdate: class extends BaseModel {
          async $afterUpdate(opt, context) {
            await super.$afterUpdate(opt, context);
            calls.push([opt.old.title, this.title]);
          }
        },
        beforeUpdate: class extends BaseModel {
          static async beforeUpdate({ inputItems }) {
            calls.push(['', inputItems[0].title]);
          }
        },
        afterUpdate: class extends BaseModel {
          static async afterUpdate({ inputItems }) {
            calls.push(['', inputItems[0].title]);
          }
        },
      };

      for (const [name, MovieBase] of Object.entries(hooks)) {
        const { Studio } = defineModels(MovieBase);
        calls.length = 0;
        updates = [];

        await Studio.query(knex).upsertGraph(
          { id: 1, movies: [1, 2, 3, 4].map((id) => ({ id, title: `${name} ${id}` })) },
          { updateBatchSize: 100 },
        );

        expect(updates).to.have.length(4);
        expect(calls.map((it) => it[1]).sort()).to.eql([1, 2, 3, 4].map((id) => `${name} ${id}`));
      }
    });

    // Plugins override these, like the optimistic lock, whose patch() checks
    // the version of the row.
    it('should update each row by itself when the model overrides its update queries', async () => {
      const calls = [];

      const withBuilder = (method) =>
        class extends BaseModel {
          static QueryBuilder = class extends Model.QueryBuilder {
            [method](...args) {
              calls.push(method);
              return super[method](...args);
            }
          };
        };
      const cases = {
        patch: withBuilder('patch'),
        findById: withBuilder('findById'),
        $query: class extends BaseModel {
          $query(trx) {
            calls.push('$query');
            return super.$query(trx);
          }
        },
      };

      for (const [name, MovieBase] of Object.entries(cases)) {
        const { Studio } = defineModels(MovieBase);
        calls.length = 0;
        updates = [];

        await Studio.query(knex).upsertGraph(
          { id: 1, movies: [1, 2, 3, 4].map((id) => ({ id, title: `${name} ${id}` })) },
          { updateBatchSize: 100 },
        );

        expect(updates).to.have.length(4);
        expect(calls).to.eql([name, name, name, name]);
      }
    });

    it('should validate each row, and write nothing when one is invalid', async () => {
      const { Studio } = defineModels(
        class extends BaseModel {
          static jsonSchema = {
            type: 'object',
            properties: { title: { type: 'string', maxLength: 8 } },
          };
        },
      );

      const error = await Studio.query(knex)
        .upsertGraph(
          {
            id: 1,
            movies: [
              { id: 1, title: 'New 1' },
              { id: 2, title: 'Far too long' },
              { id: 3 },
              { id: 4 },
            ],
          },
          { updateBatchSize: 100 },
        )
        .then(
          () => null,
          (err) => err,
        );

      expect(error.name).to.equal('ValidationError');
      expect(updates).to.eql([]);
    });

    it('should reject a value that is no positive integer, and insertGraph() the option', async () => {
      const { Studio } = defineModels();
      const messageOf = (query) =>
        query.then(
          () => null,
          (err) => err.message,
        );

      for (const value of [0, -1, 1.5, '10', null]) {
        expect(
          await messageOf(Studio.query(knex).upsertGraph({ id: 1 }, { updateBatchSize: value })),
        ).to.equal(`expected updateBatchSize option value "${value}" to be a positive integer`);
      }

      expect(
        await messageOf(Studio.query(knex).insertGraph({ name: 'x' }, { updateBatchSize: 10 })),
      ).to.contain('"updateBatchSize" is not an option of insertGraph()');
    });
  });
};
