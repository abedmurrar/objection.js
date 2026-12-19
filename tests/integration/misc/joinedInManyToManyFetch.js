const expect = require('expect.js');
const { Model } = require('../../../');

// `withGraphJoined()` in the query of a ManyToManyRelation that
// `withGraphFetched()` runs. That query has a row for each owner of a related
// model, with the owner's key in temporary columns. The joined rows were
// grouped into models by the related id alone, so a model of two owners was
// only given to the first.
module.exports = (session) => {
  describe('withGraphJoined() in the query of a many-to-many withGraphFetched()', () => {
    let knex = null;

    class Actor extends Model {
      static tableName = 'jmActor';
    }

    class Movie extends Model {
      static tableName = 'jmMovie';

      static get relationMappings() {
        return {
          lead: {
            relation: Model.BelongsToOneRelation,
            modelClass: Actor,
            join: { from: 'jmMovie.leadId', to: 'jmActor.id' },
          },
        };
      }
    }

    class Person extends Model {
      static tableName = 'jmPerson';

      static get relationMappings() {
        return {
          movies: {
            relation: Model.ManyToManyRelation,
            modelClass: Movie,
            join: {
              from: 'jmPerson.id',
              through: { from: 'jmPersonMovie.personId', to: 'jmPersonMovie.movieId' },
              to: 'jmMovie.id',
            },
          },
        };
      }
    }

    // A team's id has two columns, so its rows have two owner columns.
    class Team extends Model {
      static tableName = 'jmTeam';
      static idColumn = ['orgId', 'code'];

      static get relationMappings() {
        return {
          movies: {
            relation: Model.ManyToManyRelation,
            modelClass: Movie,
            join: {
              from: ['jmTeam.orgId', 'jmTeam.code'],
              through: {
                from: ['jmTeamMovie.teamOrgId', 'jmTeamMovie.teamCode'],
                to: 'jmTeamMovie.movieId',
              },
              to: 'jmMovie.id',
            },
          },
        };
      }
    }

    const tables = ['jmTeamMovie', 'jmTeam', 'jmPersonMovie', 'jmPerson', 'jmMovie', 'jmActor'];

    async function dropTables() {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }
    }

    before(async () => {
      knex = session.knex;
      await dropTables();

      await knex.schema
        .createTable('jmActor', (table) => {
          table.integer('id').primary();
          table.string('name');
        })
        .createTable('jmMovie', (table) => {
          table.integer('id').primary();
          table.string('name');
          table.integer('leadId');
        })
        .createTable('jmPerson', (table) => {
          table.integer('id').primary();
        })
        .createTable('jmPersonMovie', (table) => {
          table.integer('personId');
          table.integer('movieId');
        })
        .createTable('jmTeam', (table) => {
          table.integer('orgId');
          table.string('code');
          table.primary(['orgId', 'code']);
        })
        .createTable('jmTeamMovie', (table) => {
          table.integer('teamOrgId');
          table.string('teamCode');
          table.integer('movieId');
        });

      await knex('jmActor').insert([{ id: 1, name: 'x' }]);
      await knex('jmMovie').insert([
        { id: 1, name: 'm1', leadId: 1 },
        { id: 2, name: 'm2', leadId: null },
      ]);
      await knex('jmPerson').insert([{ id: 1 }, { id: 2 }, { id: 3 }]);
      // Movie 1 belongs to people 1 and 2, and person 3 has no movies.
      await knex('jmPersonMovie').insert([
        { personId: 1, movieId: 1 },
        { personId: 1, movieId: 2 },
        { personId: 2, movieId: 1 },
      ]);
      // The two teams share a code, and movie 1.
      await knex('jmTeam').insert([
        { orgId: 1, code: 'a' },
        { orgId: 2, code: 'a' },
      ]);
      await knex('jmTeamMovie').insert([
        { teamOrgId: 1, teamCode: 'a', movieId: 1 },
        { teamOrgId: 2, teamCode: 'a', movieId: 1 },
        { teamOrgId: 2, teamCode: 'a', movieId: 2 },
      ]);

      for (const modelClass of [Actor, Movie, Person, Team]) {
        modelClass.knex(knex);
      }
    });

    after(dropTables);

    const m1 = { id: 1, name: 'm1', leadId: 1, lead: { id: 1, name: 'x' } };
    const m2 = { id: 2, name: 'm2', leadId: null, lead: null };

    function moviesOf(owners) {
      return owners.map((owner) => owner.movies.map((movie) => movie.toJSON()));
    }

    function joinLead(builder) {
      builder.withGraphJoined('lead').orderBy('jmMovie.id');
    }

    it('should give a related model to each of its owners', async () => {
      const people = await Person.query()
        .orderBy('id')
        .withGraphFetched('movies')
        .modifyGraph('movies', joinLead);

      expect(moviesOf(people)).to.eql([[m1, m2], [m1], []]);
      // Each owner has a model of its own, as without the join.
      expect(people[0].movies[0]).not.to.be(people[1].movies[0]);
    });

    it('should give it to each owner with fetchGraph()', async () => {
      const people = await Person.query().orderBy('id');
      await Person.fetchGraph(people, 'movies').modifyGraph('movies', joinLead);

      expect(moviesOf(people)).to.eql([[m1, m2], [m1], []]);
    });

    it('should give it to each owner of an id of two columns', async () => {
      const teams = await Team.query()
        .orderBy('orgId')
        .withGraphFetched('movies')
        .modifyGraph('movies', joinLead);

      expect(moviesOf(teams)).to.eql([[m1], [m1, m2]]);
    });
  });
};
