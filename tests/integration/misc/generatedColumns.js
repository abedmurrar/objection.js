const expect = require('expect.js');
const { Model, snakeCaseMappers } = require('../../../');

// A column that the database computes, `GENERATED ALWAYS AS (...)`, is read as
// usual and left out of every write, where the database rejects any value for
// it, even the one it computed.
module.exports = (session) => {
  describe('generatedColumns', () => {
    const knex = session.knex;
    const isMySql = session.isMySql();

    // MySQL and MariaDB, PostgreSQL 12+ and SQLite 3.31+ all accept a stored
    // generated column in this form.
    function generated(expression) {
      return `generated always as (${expression}) stored`;
    }

    class Actor extends Model {
      static tableName = 'gc_actor';
      static generatedColumns = ['nameLower'];
    }

    class Movie extends Model {
      static tableName = 'gc_movie';
      static generatedColumns = ['titleLower'];

      static relationMappings = {
        actors: {
          relation: Model.HasManyRelation,
          modelClass: Actor,
          join: { from: 'gc_movie.id', to: 'gc_actor.movieId' },
        },
      };
    }

    class CachedMovie extends Movie {
      static useSqlCache = true;
    }

    // With snakeCaseMappers, the list names the columns, as `idColumn` does.
    class SnakeMovie extends Model {
      static tableName = 'gc_snake';
      static generatedColumns = ['title_lower'];
      static columnNameMappers = snakeCaseMappers();
    }

    const q = (name) => (isMySql ? `\`${name}\`` : `"${name}"`);
    const id = session.isPostgres()
      ? 'serial primary key'
      : isMySql
        ? 'int auto_increment primary key'
        : 'integer primary key';

    before(async () => {
      for (const table of ['gc_actor', 'gc_movie', 'gc_snake']) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.raw(
        `create table gc_movie (id ${id}, title varchar(255), ${q('titleLower')} varchar(255) ${generated(`lower(title)`)})`,
      );
      await knex.raw(
        `create table gc_actor (id ${id}, ${q('movieId')} int, name varchar(255), ${q('nameLower')} varchar(255) ${generated('lower(name)')})`,
      );
      await knex.raw(
        `create table gc_snake (id ${id}, title varchar(255), title_lower varchar(255) ${generated('lower(title)')})`,
      );
    });

    after(async () => {
      for (const table of ['gc_actor', 'gc_movie', 'gc_snake']) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    beforeEach(async () => {
      await knex('gc_actor').delete();
      await knex('gc_movie').delete();
      await knex('gc_snake').delete();
      await knex('gc_movie').insert({ id: 1, title: 'Alien' });
      await knex('gc_actor').insert({ id: 1, movieId: 1, name: 'Ripley' });
      await knex('gc_snake').insert({ id: 1, title: 'Alien' });
    });

    it('a fetched model is updated with update() and patch() of itself', async () => {
      const movie = await Movie.query(knex).findById(1);
      expect(movie.titleLower).to.equal('alien');

      movie.title = 'Aliens';
      await movie.$query(knex).update();
      expect((await Movie.query(knex).findById(1)).titleLower).to.equal('aliens');

      movie.title = 'ALIEN 3';
      await movie.$query(knex).patch();
      expect((await Movie.query(knex).findById(1)).titleLower).to.equal('alien 3');
    });

    it('an insert of a model that carries the generated value', async () => {
      const copy = (await Movie.query(knex).findById(1)).$clone();
      copy.id = 2;

      await Movie.query(knex).insert(copy);
      expect((await Movie.query(knex).findById(2)).titleLower).to.equal('alien');
    });

    it('patch() leaves out a generated column that it is given', async () => {
      await Movie.query(knex).findById(1).patch({ title: 'Prometheus', titleLower: 'x' });
      expect((await Movie.query(knex).findById(1)).titleLower).to.equal('prometheus');
    });

    it('upsertGraph() and insertGraph() of fetched graphs', async () => {
      const graph = await Movie.query(knex).findById(1).withGraphFetched('actors');
      graph.title = 'Aliens';
      graph.actors[0].name = 'Hicks';

      await Movie.query(knex).upsertGraph(graph);
      const upserted = await Movie.query(knex).findById(1).withGraphFetched('actors');

      expect(upserted.titleLower).to.equal('aliens');
      expect(upserted.actors[0].nameLower).to.equal('hicks');

      const copy = upserted.$clone({ shallow: false });
      copy.id = 3;
      copy.actors[0].id = 3;

      await Movie.query(knex).insertGraph(copy, { relate: false });
      const inserted = await Movie.query(knex).findById(3).withGraphFetched('actors');

      expect(inserted.actors[0].nameLower).to.equal('hicks');
    });

    it('with useSqlCache, twice', async () => {
      for (const title of ['One', 'Two']) {
        const movie = await CachedMovie.query(knex).findById(1);
        movie.title = title;
        await movie.$query(knex).patch();
        expect((await CachedMovie.query(knex).findById(1)).titleLower).to.equal(
          title.toLowerCase(),
        );
      }
    });

    it('with snakeCaseMappers, by the name of the column', async () => {
      const movie = await SnakeMovie.query(knex).findById(1);
      expect(movie.titleLower).to.equal('alien');

      movie.title = 'Aliens';
      await movie.$query(knex).update();
      expect((await SnakeMovie.query(knex).findById(1)).titleLower).to.equal('aliens');
    });

    it('the SQL of an update leaves the column out', () => {
      const movie = Movie.fromJson({ id: 1, title: 'A', titleLower: 'a' });
      const { sql } = movie.$query(knex).patch().toKnexQuery().toSQL();

      expect(sql).to.not.contain('titleLower');
    });
  });
};
