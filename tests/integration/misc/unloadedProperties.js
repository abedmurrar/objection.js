const assert = require('node:assert/strict');
const { inspect } = require('node:util');
const expect = require('expect.js');
const { Model } = require('../../../');
const { resetWarnings } = require('../../../lib/utils/warning');

// `static warnAboutUnloadedProperties`: code that reads a column or a relation that its query
// didn't load gets `undefined` without an error. A process warning says where.
module.exports = (session) => {
  const { knex } = session;

  describe('warnAboutUnloadedProperties', () => {
    let warnings;
    let originalEmitWarning;

    class Base extends Model {
      static warnAboutUnloadedProperties = true;
    }

    class Studio extends Base {
      static tableName = 'ulp_studio';
      static jsonSchema = { type: 'object', properties: { name: { type: 'string' } } };
    }

    class Actor extends Base {
      static tableName = 'ulp_actor';
      static jsonSchema = {
        type: 'object',
        properties: { name: { type: 'string' }, role: { type: 'string' } },
      };
    }

    class Movie extends Base {
      static tableName = 'ulp_movie';
      static virtualAttributes = ['label'];
      static jsonSchema = {
        type: 'object',
        properties: {
          title: { type: 'string' },
          year: { type: ['integer', 'null'] },
          studioId: { type: ['integer', 'null'] },
          label: { type: 'string' },
        },
      };
      static relationMappings = () => ({
        studio: {
          relation: Model.BelongsToOneRelation,
          modelClass: Studio,
          join: { from: 'ulp_movie.studioId', to: 'ulp_studio.id' },
        },
        actors: {
          relation: Model.ManyToManyRelation,
          modelClass: Actor,
          join: {
            from: 'ulp_movie.id',
            through: {
              from: 'ulp_movie_actor.movieId',
              to: 'ulp_movie_actor.actorId',
              extra: ['role'],
            },
            to: 'ulp_actor.id',
          },
        },
      });

      get label() {
        return `${this.title} (${this.year})`;
      }
    }

    const tables = ['ulp_movie_actor', 'ulp_actor', 'ulp_movie', 'ulp_studio'];

    const dropTables = async () => {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async () => {
      await dropTables();
      await knex.schema.createTable('ulp_studio', (table) => {
        table.integer('id').primary();
        table.string('name');
      });
      await knex.schema.createTable('ulp_movie', (table) => {
        table.integer('id').primary();
        table.string('title');
        table.integer('year');
        table.integer('studioId');
        table.string('note');
      });
      await knex.schema.createTable('ulp_actor', (table) => {
        table.integer('id').primary();
        table.string('name');
      });
      await knex.schema.createTable('ulp_movie_actor', (table) => {
        table.integer('movieId');
        table.integer('actorId');
        table.string('role');
      });
      await knex('ulp_studio').insert({ id: 1, name: 'North' });
      await knex('ulp_movie').insert([
        { id: 1, title: 'One', year: 2001, studioId: 1 },
        { id: 2, title: 'Two', year: null, studioId: null },
      ]);
      await knex('ulp_actor').insert({ id: 1, name: 'Ada' });
      await knex('ulp_movie_actor').insert({ movieId: 1, actorId: 1, role: 'pilot' });
    });

    after(dropTables);

    beforeEach(() => {
      resetWarnings();
      warnings = [];
      originalEmitWarning = process.emitWarning;
      process.emitWarning = (message, options) => warnings.push({ message, ...options });
    });

    afterEach(() => {
      process.emitWarning = originalEmitWarning;
      resetWarnings();
    });

    // The names that the warnings are about.
    const names = () => warnings.map(({ message }) => /"(\w+)"/.exec(message)[1]);

    it('should warn about a column that the query did not select', async () => {
      const movie = await Movie.query(knex).findById(1).select('id', 'title');

      expect(movie.title).to.equal('One');
      expect(warnings).to.eql([]);
      expect(movie.year).to.equal(undefined);
      expect(warnings.length).to.equal(1);
      expect(warnings[0].type).to.equal('ObjectionWarning');
      expect(warnings[0].code).to.equal('OBJECTION_UNLOADED_PROPERTY');
      expect(warnings[0].message).to.match(
        /^The query didn't load "year" of this Movie, and \S*unloadedProperties\.js:\d+:\d+ reads it\. Add it to the select\(\) of the query\.$/,
      );
    });

    it('should warn about a relation that the query did not fetch', async () => {
      const movie = await Movie.query(knex).findById(1).withGraphFetched('studio');

      expect(movie.studio.name).to.equal('North');
      expect(movie.actors).to.equal(undefined);
      expect(warnings.length).to.equal(1);
      expect(warnings[0].message).to.contain(
        'The query didn\'t fetch the relation "actors" of this Movie, and ',
      );
      expect(warnings[0].message).to.contain("like withGraphFetched('actors')");
    });

    it('should warn once for each place that reads it', async () => {
      const movies = await Movie.query(knex).select('id');

      for (const movie of movies) {
        movie.title;
      }

      expect(names()).to.eql(['title']);
      movies[0].title;
      expect(names()).to.eql(['title', 'title']);
      expect(warnings[0].message).not.to.equal(warnings[1].message);
    });

    for (const method of ['withGraphFetched', 'withGraphJoined']) {
      it(`should warn about the models of ${method}()`, async () => {
        const movies = await Movie.query(knex)
          [method]('[studio(named), actors]')
          .modifiers({ named: (query) => query.select('ulp_studio.id') })
          .orderBy('ulp_movie.id');

        // Loaded, and empty.
        expect(movies[1].studio).to.be(null);
        expect(movies[1].actors).to.eql([]);
        expect(movies[1].year).to.be(null);
        expect(movies[0].actors[0].role).to.equal('pilot');
        expect(warnings).to.eql([]);

        movies[0].studio.name;
        expect(names()).to.eql(['name']);
        expect(warnings[0].message).to.contain('of this Studio');
      });
    }

    it('should know a relation by its alias', async () => {
      const movie = await Movie.query(knex).findById(1).withGraphFetched('actors as cast');

      expect(movie.cast[0].name).to.equal('Ada');
      expect(warnings).to.eql([]);
      movie.actors;
      expect(names()).to.eql(['actors']);
    });

    it('should warn about the models of page(), range(), cursorPage() and stream()', async () => {
      const query = () => Movie.query(knex).select('id').orderBy('id');
      const models = [
        (await query().page(0, 1)).results[0],
        (await query().range(0, 0)).results[0],
        (await query().cursorPage(1)).results[0],
      ];

      for await (const movie of query().stream()) {
        models.push(movie);
      }

      expect(models.length).to.equal(5);

      for (const [i, movie] of models.entries()) {
        resetWarnings();
        expect(movie.id).to.be.a('number');
        expect(warnings.length).to.equal(i);
        movie.title;
        expect(warnings.length).to.equal(i + 1);
      }
    });

    it('should warn about a virtual attribute that reads it', async () => {
      const movie = await Movie.query(knex).findById(1).select('title');

      expect(movie.toJSON()).to.eql({ title: 'One', label: 'One (undefined)' });
      expect(names()).to.eql(['year']);
    });

    it('should not warn about a virtual attribute that is undefined without it', async () => {
      class Guarded extends Movie {
        static virtualAttributes = ['age', 'label', 'studioName'];

        get age() {
          return this.year === undefined ? undefined : 2026 - this.year;
        }

        studioName() {
          return this.studio?.name;
        }
      }

      const movie = await Guarded.query(knex).findById(1).select('title');
      expect(movie.toJSON()).to.eql({ title: 'One', label: 'One (undefined)' });
      // Of `label`, which has a wrong text without it.
      expect(names()).to.eql(['year']);

      // Code that reads the getter itself still gets the warning.
      resetWarnings();
      expect(movie.age).to.equal(undefined);
      expect(names()).to.eql(['year', 'year']);
    });

    it('should warn when a virtual attribute throws without it', async () => {
      class Throwing extends Movie {
        static virtualAttributes = ['decade'];

        get decade() {
          return this.year.toString().slice(0, 3);
        }
      }

      const movie = await Throwing.query(knex).findById(1).select('title');
      expect(() => movie.toJSON()).to.throwException();
      expect(names()).to.eql(['year']);
    });

    it('should name the table of a class without a name', async () => {
      const [Nameless] = [
        class extends Movie {
          static jsonSchema = Movie.jsonSchema;
        },
      ];
      expect(Nameless.name).to.equal('');

      const movie = await Nameless.query(knex).findById(1).select('title');
      movie.year;
      movie.studio;
      expect(warnings[0].message).to.contain('"year" of this row of "ulp_movie", and');
      expect(warnings[1].message).to.contain('"studio" of this row of "ulp_movie", and');
    });

    it('should know the columns without a JSON schema after fetchTableMetadata()', async () => {
      class Plain extends Base {
        static tableName = 'ulp_movie';
      }

      (await Plain.query(knex).findById(1).select('id')).note;
      expect(warnings).to.eql([]);

      await Plain.fetchTableMetadata({ knex });
      (await Plain.query(knex).findById(1).select('id')).note;
      expect(names()).to.eql(['note']);
    });

    it('should not change the model', async () => {
      class Quiet extends Movie {
        static name = 'Movie';
        static warnAboutUnloadedProperties = false;
      }

      const find = (modelClass) =>
        modelClass.query(knex).findById(1).select('id', 'studioId').withGraphFetched('studio');
      const [movie, same, quiet] = [await find(Movie), await find(Movie), await find(Quiet)];

      expect(Object.keys(movie)).to.eql(Object.keys(quiet));
      expect(Object.getOwnPropertyNames(movie)).to.eql(Object.getOwnPropertyNames(quiet));
      expect({ ...movie }).to.eql({ ...quiet });
      expect(movie).to.eql(quiet);
      expect('title' in movie).to.equal(false);
      expect('id' in movie && 'label' in movie && '$query' in movie).to.equal(true);
      expect(movie.label).to.equal('undefined (undefined)');
      expect(names()).to.eql(['title', 'year']);
      warnings = [];
      expect(inspect(movie)).to.equal(inspect(quiet));
      expect(movie instanceof Movie).to.equal(true);
      expect(movie.constructor).to.equal(Movie);
      assert.deepEqual(movie, same);

      const keys = [];
      for (const key in movie) keys.push(key);
      expect(keys).to.eql(Object.keys(quiet));
      expect(warnings).to.eql([]);
    });

    it('should not warn when objection or another package reads it', async () => {
      class Label extends Movie {
        static virtualAttributes = [];
      }

      const movie = await Label.query(knex).findById(1).select('id', 'title');

      expect(JSON.parse(JSON.stringify(movie))).to.eql({ id: 1, title: 'One' });
      expect(movie.$clone().$toJson()).to.eql({ id: 1, title: 'One' });
      movie.$traverse(() => {});
      await movie.$query(knex).patch({ title: 'One' });
      await movie.$fetchGraph('actors', { transaction: knex });
      await Label.query(knex).upsertGraph(movie, { noDelete: true });
      // In node_modules.
      expect(movie).not.to.have.property('year');
      expect(movie).to.only.have.keys('id', 'title', 'actors');
      expect(warnings).to.eql([]);
      expect(movie.actors.length).to.equal(1);
      expect(warnings).to.eql([]);
    });

    it('should not warn about a property that was set', async () => {
      const movie = await Movie.query(knex).findById(1).select('id');

      movie.title = 'Mine';
      Object.assign(movie, { year: 5 });
      movie.$set({ studioId: 1 });
      movie.$setRelated('actors', []);

      expect([movie.title, movie.year, movie.studioId, movie.actors]).to.eql(['Mine', 5, 1, []]);
      expect(Object.keys(movie)).to.eql(['id', 'title', 'year', 'studioId', 'actors']);
      expect(warnings).to.eql([]);
    });

    it('should not warn about models that the app made', async () => {
      const made = Movie.fromJson({ title: 'Three' });
      made.year;
      await Movie.fetchGraph(made, 'studio', { transaction: knex });
      made.year;

      const trx = await knex.transaction();

      try {
        const inserted = await Movie.query(trx).insert({ id: 3, title: 'Three' });
        inserted.year;
      } finally {
        await trx.rollback();
      }

      expect(warnings).to.eql([]);
    });

    it('should not warn in a hook that runs before the query is done', async () => {
      class Hooked extends Movie {
        $afterFind() {
          this.hadYear = this.year !== undefined;
          Object.freeze(this);
        }
      }

      const movie = await Hooked.query(knex).findById(1).select('id');

      expect(movie.hadYear).to.equal(false);
      expect(warnings).to.eql([]);
    });

    it('should patch the extra of a join table only when it was loaded', async () => {
      const actor = await Actor.query(knex).findById(1);
      const movie = await Movie.query(knex).findById(1);

      await movie.$relatedQuery('actors', knex).patch(actor);
      expect((await knex('ulp_movie_actor').first()).role).to.equal('pilot');
      expect(warnings).to.eql([]);
    });

    it('should not fail a query whose class is not ready', async () => {
      let Related;

      class Loading extends Base {
        static tableName = 'ulp_movie';
        static relationMappings = () => ({
          studio: {
            relation: Model.BelongsToOneRelation,
            modelClass: Related.self,
            join: { from: 'ulp_movie.studioId', to: 'ulp_studio.id' },
          },
        });
      }

      class NoTable extends Base {}

      const find = () => Loading.query(knex).findById(1).select('id');

      expect((await find()).studio).to.equal(undefined);
      expect((await find().castTo(NoTable)).id).to.equal(1);
      expect(warnings).to.eql([]);

      Related = { self: Studio };
      (await find()).studio;
      expect(names()).to.eql(['studio']);
    });

    it('should be off by default', async () => {
      class Plain extends Model {
        static tableName = 'ulp_movie';
        static jsonSchema = Movie.jsonSchema;
      }

      const movie = await Plain.query(knex).findById(1).select('id');

      expect(movie.title).to.equal(undefined);
      expect(Object.getPrototypeOf(movie)).to.equal(Plain.prototype);
      expect(warnings).to.eql([]);
    });
  });
};
