const expect = require('expect.js');
const { Model } = require('../../../');
const { resetWarnings } = require('../../../lib/utils/warning');

// Two to-many relations that `withGraphJoined()` joins side by side multiply the
// rows: an owner with 2 pets and 2 movies comes back as 4 rows. A process
// warning says so, once for each pair of relations.
module.exports = (session) => {
  describe('withGraphJoined() of to-many relations side by side', () => {
    const knex = session.knex;
    let warnings;
    let originalEmitWarning;

    class Toy extends Model {
      static tableName = 'jtm_toy';
    }

    class House extends Model {
      static tableName = 'jtm_house';
    }

    class Movie extends Model {
      static tableName = 'jtm_movie';
    }

    class Pet extends Model {
      static tableName = 'jtm_pet';

      static relationMappings = () => ({
        toys: {
          relation: Model.HasManyRelation,
          modelClass: Toy,
          join: { from: 'jtm_pet.id', to: 'jtm_toy.petId' },
        },
        owner: {
          relation: Model.BelongsToOneRelation,
          modelClass: Owner,
          join: { from: 'jtm_pet.ownerId', to: 'jtm_owner.id' },
        },
      });
    }

    class Owner extends Model {
      static tableName = 'jtm_owner';

      static relationMappings = () => ({
        pets: {
          relation: Model.HasManyRelation,
          modelClass: Pet,
          join: { from: 'jtm_owner.id', to: 'jtm_pet.ownerId' },
        },
        movies: {
          relation: Model.ManyToManyRelation,
          modelClass: Movie,
          join: {
            from: 'jtm_owner.id',
            through: { from: 'jtm_owner_movie.ownerId', to: 'jtm_owner_movie.movieId' },
            to: 'jtm_movie.id',
          },
        },
        house: {
          relation: Model.BelongsToOneRelation,
          modelClass: House,
          join: { from: 'jtm_owner.houseId', to: 'jtm_house.id' },
        },
        favoriteMovie: {
          relation: Model.HasOneThroughRelation,
          modelClass: Movie,
          join: {
            from: 'jtm_owner.id',
            through: { from: 'jtm_owner_favorite.ownerId', to: 'jtm_owner_favorite.movieId' },
            to: 'jtm_movie.id',
          },
        },
      });
    }

    const tables = [
      'jtm_owner_favorite',
      'jtm_owner_movie',
      'jtm_toy',
      'jtm_pet',
      'jtm_owner',
      'jtm_movie',
      'jtm_house',
    ];

    before(async () => {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('jtm_house', (table) => {
        table.integer('id').primary();
      });
      await knex.schema.createTable('jtm_movie', (table) => {
        table.integer('id').primary();
      });
      await knex.schema.createTable('jtm_owner', (table) => {
        table.integer('id').primary();
        table.integer('houseId');
      });
      await knex.schema.createTable('jtm_pet', (table) => {
        table.integer('id').primary();
        table.integer('ownerId');
      });
      await knex.schema.createTable('jtm_toy', (table) => {
        table.integer('id').primary();
        table.integer('petId');
      });
      for (const name of ['jtm_owner_movie', 'jtm_owner_favorite']) {
        await knex.schema.createTable(name, (table) => {
          table.integer('ownerId');
          table.integer('movieId');
        });
      }

      await knex('jtm_house').insert({ id: 1 });
      await knex('jtm_movie').insert([{ id: 1 }, { id: 2 }]);
      await knex('jtm_owner').insert({ id: 1, houseId: 1 });
      await knex('jtm_pet').insert([
        { id: 1, ownerId: 1 },
        { id: 2, ownerId: 1 },
      ]);
      await knex('jtm_toy').insert([
        { id: 1, petId: 1 },
        { id: 2, petId: 1 },
      ]);
      await knex('jtm_owner_movie').insert([
        { ownerId: 1, movieId: 1 },
        { ownerId: 1, movieId: 2 },
      ]);
      await knex('jtm_owner_favorite').insert({ ownerId: 1, movieId: 2 });
    });

    after(async () => {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }
    });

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

    function warning(a, b, model = 'Owner') {
      return {
        message:
          `withGraphJoined() of ${model} joins the to-many relations "${a}" and "${b}" side by ` +
          'side, so the database returns a row for each pair of their related rows: for one ' +
          `${model}, 10 of each come back as 100 rows. Use withGraphFetched() for the graph, ` +
          'or load one of them with fetchGraph() on the result, which reads each row once.',
        type: 'ObjectionWarning',
        code: 'OBJECTION_JOINED_TO_MANY',
      };
    }

    async function owner(expression) {
      const [found] = await Owner.query(knex).withGraphJoined(expression);
      return found;
    }

    it('should warn for two to-many relations of the root, and still read them right', async () => {
      const found = await owner('[pets, movies]');

      expect(found.pets.map((it) => it.id).sort()).to.eql([1, 2]);
      expect(found.movies.map((it) => it.id).sort()).to.eql([1, 2]);
      expect(warnings).to.eql([warning('pets', 'movies')]);
    });

    it('should warn once for the same relations', async () => {
      await owner('[pets, movies]');
      await owner('[movies, pets]');
      await owner('[pets, movies]');

      expect(warnings).to.eql([warning('pets', 'movies'), warning('movies', 'pets')]);
    });

    it('should warn for a to-many relation beside one below another', async () => {
      await owner('[pets.toys, movies]');
      expect(warnings).to.eql([warning('pets', 'movies')]);
    });

    it('should warn for to-many relations side by side below a to-one relation', async () => {
      const [pet] = await Pet.query(knex)
        .withGraphJoined('owner.[pets, movies]')
        .where('jtm_pet.id', 1);

      expect(pet.owner.pets).to.have.length(2);
      expect(warnings).to.eql([warning('owner.pets', 'owner.movies', 'Pet')]);
    });

    it('should warn with a to-one relation beside them', async () => {
      await owner('[house, pets.toys, movies]');
      expect(warnings).to.eql([warning('pets', 'movies')]);
    });

    it('should not warn for a chain of to-many relations', async () => {
      const found = await owner('pets.toys');

      expect(found.pets.find((it) => it.id === 1).toys).to.have.length(2);
      expect(warnings).to.eql([]);
    });

    it('should not warn for to-one relations beside a to-many relation', async () => {
      const found = await owner('[house, favoriteMovie, pets.toys]');

      expect(found.house.id).to.equal(1);
      expect(found.favoriteMovie.id).to.equal(2);
      expect(warnings).to.eql([]);
    });

    it('should not warn for withGraphFetched()', async () => {
      await Owner.query(knex).withGraphFetched('[pets, movies]');
      expect(warnings).to.eql([]);
    });

    it('should not warn for a query that is only built', () => {
      Owner.query(knex).withGraphJoined('[pets, movies]').toKnexQuery().toSQL();
      expect(warnings).to.eql([]);
    });

    it('should emit a process warning that a listener receives', async () => {
      process.emitWarning = originalEmitWarning;
      const received = new Promise((resolve) => process.once('warning', resolve));

      await owner('[pets, movies]');
      const emitted = await received;

      expect(emitted.name).to.equal('ObjectionWarning');
      expect(emitted.code).to.equal('OBJECTION_JOINED_TO_MANY');
      expect(emitted.message).to.equal(warning('pets', 'movies').message);
    });
  });
};
