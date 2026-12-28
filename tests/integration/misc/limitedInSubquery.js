const expect = require('expect.js');
const { Model, ref } = require('../../../');

// A subquery with a limit in an `in`, like `whereIn('id', query.limit(2))` and
// the owners of `relatedQuery('movies').for(query.limit(1))`. MySQL and MariaDB
// have no limit there, so it's a derived table on them.
module.exports = (session) => {
  describe('a subquery with a limit in an in', () => {
    const { knex } = session;

    class Person extends Model {
      static tableName = 'lisPeople';
      static relationMappings = () => ({
        directed: {
          relation: Model.HasManyRelation,
          modelClass: Movie,
          join: { from: 'lisPeople.id', to: 'lisMovies.directorId' },
        },
        actedIn: {
          relation: Model.ManyToManyRelation,
          modelClass: Movie,
          join: {
            from: 'lisPeople.id',
            through: { from: 'lisRoles.personId', to: 'lisRoles.movieId' },
            to: 'lisMovies.id',
          },
        },
      });
    }

    class Movie extends Model {
      static tableName = 'lisMovies';
      static relationMappings = () => ({
        director: {
          relation: Model.BelongsToOneRelation,
          modelClass: Person,
          join: { from: 'lisMovies.directorId', to: 'lisPeople.id' },
        },
      });
    }

    class Role extends Model {
      static tableName = 'lisRoles';
      static idColumn = ['personId', 'movieId'];
    }

    const BoundPerson = Person.bindKnex(knex);
    const BoundMovie = Movie.bindKnex(knex);
    const BoundRole = Role.bindKnex(knex);

    const drop = async () => {
      for (const table of ['lisRoles', 'lisMovies', 'lisPeople']) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async () => {
      await drop();
      await knex.schema.createTable('lisPeople', (table) => {
        table.integer('id').primary();
        table.string('name', 20);
      });
      await knex.schema.createTable('lisMovies', (table) => {
        table.integer('id').primary();
        table.string('title', 20);
        table.integer('directorId');
      });
      await knex.schema.createTable('lisRoles', (table) => {
        table.integer('personId');
        table.integer('movieId');
        table.primary(['personId', 'movieId']);
      });
    });

    after(drop);

    beforeEach(async () => {
      await knex('lisRoles').delete();
      await knex('lisMovies').delete();
      await knex('lisPeople').delete();
      await knex('lisPeople').insert([1, 2, 3].map((id) => ({ id, name: `p${id}` })));
      await knex('lisMovies').insert(
        [1, 2, 3, 4].map((id) => ({ id, title: `m${id}`, directorId: id === 4 ? 1 : id })),
      );
      await knex('lisRoles').insert(
        [1, 2, 3].flatMap((personId) =>
          [personId, personId + 1].map((movieId) => ({ personId, movieId })),
        ),
      );
    });

    const ids = (rows) => rows.map((row) => row.id);
    // The last two people, and the last one.
    const people = () => BoundPerson.query().select('lisPeople.id').orderBy('id', 'desc').limit(2);
    const lastPerson = () => BoundPerson.query().orderBy('id', 'desc').limit(1);
    const directors = async () =>
      (await knex('lisMovies').orderBy('id')).map((row) => row.directorId);

    it('in the where clauses of a find', async () => {
      const movies = () => BoundMovie.query().orderBy('id');

      expect(ids(await movies().whereIn('directorId', people()))).to.eql([2, 3]);
      expect(ids(await movies().whereNotIn('directorId', people()))).to.eql([1, 4]);
      expect(ids(await movies().where('id', 1).orWhereIn('directorId', people()))).to.eql([
        1, 2, 3,
      ]);
      expect(
        ids(
          await movies().where((group) => group.whereIn('directorId', people()).orWhere('id', 4)),
        ),
      ).to.eql([2, 3, 4]);
      expect(ids(await movies().whereIn('directorId', people().offset(1)))).to.eql([1, 2, 4]);
    });

    it('in an expression', async () => {
      const movies = () => BoundMovie.query().orderBy('id');
      const directorId = ref('directorId');

      expect(ids(await movies().where(directorId.in(people())))).to.eql([2, 3]);
      expect(ids(await movies().where(directorId.notIn(people())))).to.eql([1, 4]);
      expect(ids(await movies().where(ref('id').eq(1).or(directorId.in(people()))))).to.eql([
        1, 2, 3,
      ]);

      const isLast = directorId.in(lastPerson().select('id')).as('isLast');
      const query = () => movies().select('id', isLast);
      expect((await query()).map((it) => Number(it.isLast))).to.eql([0, 0, 1, 0]);
      expect((await query()).map((it) => Number(it.isLast))).to.eql([0, 0, 1, 0]);
    });

    it('with a composite key', async () => {
      const roles = BoundRole.query()
        .select('personId', 'movieId')
        .orderBy(['personId', 'movieId'])
        .limit(3);
      const found = await BoundRole.query()
        .whereInComposite(['personId', 'movieId'], roles)
        .orderBy(['personId', 'movieId']);

      expect(found.map((it) => [it.personId, it.movieId])).to.eql([
        [1, 1],
        [1, 2],
        [2, 2],
      ]);
    });

    it('in a condition of a join', async () => {
      const found = await BoundMovie.query()
        .select('lisMovies.id')
        .join('lisPeople', (join) =>
          join.on('lisPeople.id', 'lisMovies.directorId').onIn('lisPeople.id', people()),
        )
        .orderBy('lisMovies.id');

      expect(ids(found)).to.eql([2, 3]);
    });

    it('in writes, also of the table of the subquery', async () => {
      const movies = () => BoundMovie.query().select('id').orderBy('id').limit(2);

      expect(await BoundMovie.query().patch({ directorId: 9 }).whereIn('id', movies())).to.equal(2);
      expect(await directors()).to.eql([9, 9, 3, 1]);
      expect(await BoundMovie.query().delete().whereIn('id', movies())).to.equal(2);
      expect(await directors()).to.eql([3, 1]);
    });

    it('as the owners of a relation', async () => {
      expect(
        ids(await BoundPerson.relatedQuery('directed').for(people()).orderBy('lisMovies.id')),
      ).to.eql([2, 3]);
      expect(ids(await BoundPerson.relatedQuery('actedIn').for(lastPerson()).orderBy('id'))).to.eql(
        [3, 4],
      );
      expect(await BoundPerson.relatedQuery('directed').for(lastPerson()).resultSize()).to.equal(1);
      expect(
        await BoundPerson.relatedQuery('directed').for(lastPerson()).patch({ title: 'last' }),
      ).to.equal(1);
      expect(await BoundPerson.relatedQuery('directed').for(lastPerson()).unrelate()).to.equal(1);
      expect(await directors()).to.eql([1, 2, null, 1]);
      expect(await BoundPerson.relatedQuery('actedIn').for(lastPerson()).unrelate()).to.equal(2);

      const lastMovie = BoundMovie.query().orderBy('id', 'desc').limit(1);
      expect(await BoundMovie.relatedQuery('director').for(lastMovie).relate(2)).to.equal(1);
      expect(await directors()).to.eql([1, 2, null, 2]);
    });

    it('leaves the query as it is for the next use', async () => {
      const query = people();
      await BoundMovie.query().whereIn('directorId', query);
      expect(ids(await BoundMovie.query().whereIn('directorId', query).orderBy('id'))).to.eql([
        2, 3,
      ]);
      expect(ids(await query)).to.eql([3, 2]);
    });
  });
};
