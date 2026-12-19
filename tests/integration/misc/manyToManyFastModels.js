const v8 = require('node:v8');
const expect = require('expect.js');
const { Model, snakeCaseMappers } = require('../../../');

// Whether V8 keeps `obj` in fast mode, not as a dictionary, whose properties
// are read several times slower. A `delete` turns an object into a dictionary.
v8.setFlagsFromString('--allow-natives-syntax');
const hasFastProperties = new Function('obj', 'return %HasFastProperties(obj)');
v8.setFlagsFromString('--no-allow-natives-syntax');

// The query of a ManyToManyRelation selects the join columns of the owners
// under temporary aliases, to know which owner each row belongs to. The
// models are created without them, instead of having them deleted, so that
// they keep their fast properties.
module.exports = (session) => {
  describe('the models of a ManyToManyRelation without the join columns', () => {
    let knex = null;

    function defineMovie(statics) {
      return Object.assign(
        class Movie extends Model {
          static tableName = 'fmMovie';
        },
        statics,
      );
    }

    class Movie extends Model {
      static tableName = 'fmMovie';

      // The movie itself, for a nested relation that needs no other table.
      static get relationMappings() {
        return {
          self: {
            relation: Model.BelongsToOneRelation,
            modelClass: Movie,
            join: { from: 'fmMovie.id', to: 'fmMovie.id' },
          },
        };
      }
    }

    // Reads the rows itself, so it has no row writer and keeps the old path.
    class ParsedMovie extends Model {
      static tableName = 'fmMovie';

      $parseDatabaseJson(json) {
        return { ...super.$parseDatabaseJson(json), parsed: true };
      }
    }

    class SnakeMovie extends Model {
      static tableName = 'fm_snake_movie';
      static columnNameMappers = snakeCaseMappers();
    }

    class Person extends Model {
      static tableName = 'fmPerson';

      static get relationMappings() {
        const through = {
          from: 'fmPersonMovie.personId',
          to: 'fmPersonMovie.movieId',
          extra: ['role'],
        };

        return {
          movies: {
            relation: Model.ManyToManyRelation,
            modelClass: Movie,
            join: { from: 'fmPerson.id', through, to: 'fmMovie.id' },
          },
          parsedMovies: {
            relation: Model.ManyToManyRelation,
            modelClass: ParsedMovie,
            join: { from: 'fmPerson.id', through, to: 'fmMovie.id' },
          },
          snakeMovies: {
            relation: Model.ManyToManyRelation,
            modelClass: SnakeMovie,
            join: {
              from: 'fmPerson.id',
              through: {
                from: 'fm_person_snake_movie.person_id',
                to: 'fm_person_snake_movie.movie_id',
              },
              to: 'fm_snake_movie.id',
            },
          },
        };
      }
    }

    // A team's id has two columns, so its join rows have two owner columns.
    class Team extends Model {
      static tableName = 'fmTeam';
      static idColumn = ['orgId', 'code'];

      static get relationMappings() {
        return {
          members: {
            relation: Model.ManyToManyRelation,
            modelClass: Person,
            join: {
              from: ['fmTeam.orgId', 'fmTeam.code'],
              through: {
                from: ['fmTeamMember.teamOrgId', 'fmTeamMember.teamCode'],
                to: 'fmTeamMember.personId',
              },
              to: 'fmPerson.id',
            },
          },
        };
      }
    }

    const tables = [
      'fmTeamMember',
      'fmTeam',
      'fmPersonMovie',
      'fm_person_snake_movie',
      'fmMovie',
      'fm_snake_movie',
      'fmPerson',
    ];

    async function dropTables() {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }
    }

    before(async () => {
      knex = session.knex;
      await dropTables();

      await knex.schema
        .createTable('fmPerson', (table) => {
          table.integer('id').primary();
          table.string('name');
        })
        .createTable('fmMovie', (table) => {
          table.integer('id').primary();
          table.string('name');
        })
        .createTable('fm_snake_movie', (table) => {
          table.integer('id').primary();
          table.string('movie_name');
        })
        .createTable('fmPersonMovie', (table) => {
          table.integer('personId');
          table.integer('movieId');
          table.string('role');
        })
        .createTable('fm_person_snake_movie', (table) => {
          table.integer('person_id');
          table.integer('movie_id');
        })
        .createTable('fmTeam', (table) => {
          table.integer('orgId');
          table.string('code');
          table.primary(['orgId', 'code']);
        })
        .createTable('fmTeamMember', (table) => {
          table.integer('teamOrgId');
          table.string('teamCode');
          table.integer('personId');
        });

      await knex('fmPerson').insert([
        { id: 1, name: 'a' },
        { id: 2, name: 'b' },
        { id: 3, name: 'c' },
      ]);
      await knex('fmMovie').insert([
        { id: 1, name: 'm1' },
        { id: 2, name: 'm2' },
        { id: 3, name: 'm3' },
      ]);
      await knex('fm_snake_movie').insert([
        { id: 1, movie_name: 's1' },
        { id: 2, movie_name: 's2' },
      ]);
      // Movie 2 has two people, and person 3 has no movies.
      await knex('fmPersonMovie').insert([
        { personId: 1, movieId: 1, role: 'lead' },
        { personId: 1, movieId: 2, role: 'extra' },
        { personId: 2, movieId: 2, role: 'lead' },
      ]);
      await knex('fm_person_snake_movie').insert([
        { person_id: 1, movie_id: 2 },
        { person_id: 2, movie_id: 1 },
      ]);
      await knex('fmTeam').insert([
        { orgId: 1, code: 'x' },
        { orgId: 2, code: 'x' },
      ]);
      await knex('fmTeamMember').insert([
        { teamOrgId: 1, teamCode: 'x', personId: 1 },
        { teamOrgId: 1, teamCode: 'x', personId: 2 },
        { teamOrgId: 2, teamCode: 'x', personId: 3 },
      ]);

      for (const modelClass of [Person, Movie, ParsedMovie, SnakeMovie, Team]) {
        modelClass.knex(knex);
      }
    });

    after(dropTables);

    function byId(models) {
      return [...models].sort((a, b) => a.id - b.id);
    }

    function moviesOf(people, relation = 'movies') {
      return byId(people).map((person) => byId(person[relation]).map((movie) => ({ ...movie })));
    }

    const expectedMovies = [
      [
        { id: 1, name: 'm1', role: 'lead' },
        { id: 2, name: 'm2', role: 'extra' },
      ],
      [{ id: 2, name: 'm2', role: 'lead' }],
      [],
    ];

    it('should load the related models without the join columns, with fast properties', async () => {
      const people = await Person.query().withGraphFetched('movies');

      expect(moviesOf(people)).to.eql(expectedMovies);

      for (const person of people) {
        for (const movie of person.movies) {
          expect(hasFastProperties(movie)).to.be(true);
        }
      }
    });

    it('should load them for the models of fetchGraph()', async () => {
      const people = await Person.query();
      await Person.fetchGraph(people, 'movies');

      expect(moviesOf(people)).to.eql(expectedMovies);
      expect(people.every((person) => person.movies.every(hasFastProperties))).to.be(true);
    });

    it('should load them with column name mappers', async () => {
      const people = await Person.query().withGraphFetched('snakeMovies');

      expect(moviesOf(people, 'snakeMovies')).to.eql([
        [{ id: 2, movieName: 's2' }],
        [{ id: 1, movieName: 's1' }],
        [],
      ]);
      expect(people.every((person) => person.snakeMovies.every(hasFastProperties))).to.be(true);
    });

    it('should load them by owner ids of two columns', async () => {
      const teams = await Team.query().withGraphFetched('members').orderBy('orgId');

      expect(teams.map((team) => byId(team.members).map((member) => ({ ...member })))).to.eql([
        [
          { id: 1, name: 'a' },
          { id: 2, name: 'b' },
        ],
        [{ id: 3, name: 'c' }],
      ]);
      expect(teams.every((team) => team.members.every(hasFastProperties))).to.be(true);
    });

    it('should load them for a model class that reads its rows itself', async () => {
      const people = await Person.query().withGraphFetched('parsedMovies');

      expect(moviesOf(people, 'parsedMovies')).to.eql(
        expectedMovies.map((movies) => movies.map((movie) => ({ ...movie, parsed: true }))),
      );
    });

    // The rows of a query with `withGraphJoined()` are flat rows of several
    // tables, which its own operation reads, so the models are created by the
    // query as before.
    it('should load them with a withGraphJoined() in the query of the relation', async () => {
      const people = await Person.query()
        .findByIds([1])
        .withGraphFetched('movies')
        .modifyGraph('movies', (builder) => builder.withGraphJoined('self'));

      expect(moviesOf(people)).to.eql([
        [
          { id: 1, name: 'm1', role: 'lead', self: { id: 1, name: 'm1' } },
          { id: 2, name: 'm2', role: 'extra', self: { id: 2, name: 'm2' } },
        ],
      ]);
    });

    it('should assign the models that afterFind() keeps with useAfterFindInGraphs', async () => {
      const FilteredMovie = defineMovie({
        useAfterFindInGraphs: true,
        afterFind({ result }) {
          return result.filter((movie) => movie.id !== 1);
        },
      });

      class FilteredPerson extends Person {
        static get relationMappings() {
          return {
            movies: { ...super.relationMappings.movies, modelClass: FilteredMovie },
          };
        }
      }

      FilteredMovie.knex(knex);
      FilteredPerson.knex(knex);

      const people = await FilteredPerson.query().withGraphFetched('movies');

      expect(moviesOf(people)).to.eql([
        [{ id: 2, name: 'm2', role: 'extra' }],
        [{ id: 2, name: 'm2', role: 'lead' }],
        [],
      ]);
      expect(people.every((person) => person.movies.every(hasFastProperties))).to.be(true);
    });
  });
};
