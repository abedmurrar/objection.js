const expect = require('expect.js');
const { Model } = require('../../../');
const { getMariaDbVersion } = require('../../../lib/utils/knexUtils');

// `patch().returning()` with a subquery in its conditions. MariaDB 13 ran such an
// update as a join, changed the rows, and sent none of them.
module.exports = (session) => {
  const knex = session.knex;

  const returnsRows = () =>
    session.isSqlite() ||
    session.isPostgres() ||
    (knex.client.driverName === 'mariadb' && getMariaDbVersion(knex)[0] >= 13);

  describe('patch().returning() with a subquery', () => {
    class Person extends Model {
      static tableName = 'ur_person';
      static relationMappings = () => ({
        pets: {
          relation: Model.HasManyRelation,
          modelClass: Pet,
          join: { from: 'ur_person.id', to: 'ur_pet.ownerId' },
        },
        movies: {
          relation: Model.ManyToManyRelation,
          modelClass: Movie,
          join: {
            from: 'ur_person.id',
            through: { from: 'ur_cast.personId', to: 'ur_cast.movieId' },
            to: 'ur_movie.id',
          },
        },
      });
    }

    class Pet extends Model {
      static tableName = 'ur_pet';
      static relationMappings = {
        owner: {
          relation: Model.BelongsToOneRelation,
          modelClass: Person,
          join: { from: 'ur_pet.ownerId', to: 'ur_person.id' },
        },
      };
    }

    class Movie extends Model {
      static tableName = 'ur_movie';
    }

    const TABLES = ['ur_cast', 'ur_movie', 'ur_pet', 'ur_person'];
    const names = (rows) => rows.map((row) => [row.id, row.name]).sort();

    const drop = async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async function () {
      // knex asks the server for its version with the first query.
      await knex.raw('select 1');

      if (!returnsRows()) {
        this.skip();
      }

      await drop();

      for (const table of ['ur_person', 'ur_movie', 'ur_pet']) {
        await knex.schema.createTable(table, (t) => {
          t.integer('id').notNullable().primary();
          t.string('name');
          if (table === 'ur_pet') t.integer('ownerId');
        });
      }

      await knex.schema.createTable('ur_cast', (t) => {
        t.integer('personId').notNullable();
        t.integer('movieId').notNullable();
        t.primary(['personId', 'movieId']);
      });
    });

    after(async () => {
      if (returnsRows()) {
        await drop();
      }
    });

    beforeEach(async () => {
      for (const table of TABLES) {
        await knex(table).delete();
      }

      await knex('ur_person').insert([
        { id: 1, name: 'Ada' },
        { id: 2, name: 'Sam' },
        { id: 3, name: 'Nina' },
      ]);
      await knex('ur_pet').insert([
        { id: 1, name: 'Rex', ownerId: 1 },
        { id: 2, name: 'Tom', ownerId: 2 },
      ]);
      await knex('ur_movie').insert([
        { id: 1, name: 'a' },
        { id: 2, name: 'b' },
      ]);
      await knex('ur_cast').insert([{ personId: 1, movieId: 1 }]);
    });

    it('returns the rows of a subquery', async () => {
      const people = await Person.query(knex)
        .patch({ name: 'x' })
        .whereIn('id', Pet.query().select('ownerId'))
        .returning('*');

      expect(names(people)).to.eql([
        [1, 'x'],
        [2, 'x'],
      ]);
      expect(people[0]).to.be.a(Person);
      expect(names(await knex('ur_person'))).to.eql([
        [1, 'x'],
        [2, 'x'],
        [3, 'Nina'],
      ]);
    });

    it('returns the rows of a subquery that finds one row, and none', async () => {
      const patch = (petId) =>
        Person.query(knex)
          .patch({ name: 'x' })
          .whereIn('id', Pet.query().select('ownerId').where('id', petId))
          .returning('*');

      expect(names(await patch(1))).to.eql([[1, 'x']]);
      expect(await patch(9)).to.eql([]);
    });

    it('returns the related rows', async () => {
      const [ada] = await Person.query(knex).where('id', 1);
      const movies = await ada.$relatedQuery('movies', knex).patch({ name: 'x' }).returning('*');
      const owners = await Pet.relatedQuery('owner', knex)
        .for([1, 2])
        .patch({ name: 'y' })
        .returning('*');

      expect(names(movies)).to.eql([[1, 'x']]);
      expect(names(owners)).to.eql([
        [1, 'y'],
        [2, 'y'],
      ]);
    });

    const rawPatch = (name = 'x') =>
      Person.query(knex)
        .patch({ name })
        .whereRaw('id in (select ?? from ??)', ['ownerId', 'ur_pet'])
        .returning('id');

    it('returns the rows of a raw subquery', async () => {
      const ids = (rows) => rows.map((person) => person.id).sort();

      expect(ids(await rawPatch())).to.eql([1, 2]);
      // The setting is only for the statement.
      expect(ids(await rawPatch('y').comment('job'))).to.eql([1, 2]);
    });

    it('the SQL turns the join off on MariaDB only, and explain() works', async () => {
      const { sql } = rawPatch().toKnexQuery().toSQL();
      const isMariaDb = knex.client.driverName === 'mariadb';

      expect(sql.startsWith("set statement optimizer_switch='semijoin=off' for update")).to.equal(
        isMariaDb,
      );
      expect(
        Person.query(knex).patch({ name: 'x' }).where('id', 1).returning('*').toKnexQuery().toSQL()
          .sql,
      ).to.match(/^update /);

      expect((await rawPatch().explain()).length).to.be.greaterThan(0);
      expect(names(await knex('ur_person'))).to.eql([
        [1, 'Ada'],
        [2, 'Sam'],
        [3, 'Nina'],
      ]);
    });

    it('works as a prepared statement and in a transaction', async () => {
      class PreparedPerson extends Person {
        static useSqlCache = true;
        static usePreparedStatements = true;
      }

      for (const name of ['x', 'y']) {
        const people = await PreparedPerson.transaction(knex, (trx) =>
          PreparedPerson.query(trx)
            .patch({ name })
            .whereIn('id', Pet.query(trx).select('ownerId'))
            .returning('*'),
        );

        expect(names(people)).to.eql([
          [1, name],
          [2, name],
        ]);
      }
    });
  });
};
