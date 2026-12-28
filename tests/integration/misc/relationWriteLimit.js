const expect = require('expect.js');
const { Model } = require('../../../');

// `unrelate()` left the order, the limit and the offset of the query out, and
// unrelated every row. `patch()` and `delete()` of a many-to-many relation
// failed with a limit on MariaDB. For a belongs-to-one relation, `unrelate()`
// left the joins out too, when the query had no where clause.
module.exports = (session) => {
  describe('writes through relations with a limit or joins', () => {
    const knex = session.knex;
    let Person;
    let Movie;

    before(async () => {
      await dropTables();

      await knex.schema.createTable('ulPeople', (table) => {
        table.integer('id').primary();
        table.string('name');
      });
      await knex.schema.createTable('ulMovies', (table) => {
        table.integer('id').primary();
        table.string('title');
        table.integer('directorId');
      });
      await knex.schema.createTable('ulActors', (table) => {
        table.integer('personId').notNullable();
        table.integer('movieId').notNullable();
        table.integer('billing');
      });

      class BasePerson extends Model {
        static tableName = 'ulPeople';
        static relationMappings = () => ({
          directed: {
            relation: Model.HasManyRelation,
            modelClass: BaseMovie,
            join: { from: 'ulPeople.id', to: 'ulMovies.directorId' },
          },
          actedIn: {
            relation: Model.ManyToManyRelation,
            modelClass: BaseMovie,
            join: {
              from: 'ulPeople.id',
              through: { from: 'ulActors.personId', to: 'ulActors.movieId', extra: ['billing'] },
              to: 'ulMovies.id',
            },
          },
        });
      }

      class BaseMovie extends Model {
        static tableName = 'ulMovies';
        static relationMappings = () => ({
          director: {
            relation: Model.BelongsToOneRelation,
            modelClass: BasePerson,
            join: { from: 'ulMovies.directorId', to: 'ulPeople.id' },
          },
        });
      }

      Person = BasePerson.bindKnex(knex);
      Movie = BaseMovie.bindKnex(knex);
    });

    after(dropTables);

    async function dropTables() {
      for (const table of ['ulActors', 'ulMovies', 'ulPeople']) {
        await knex.schema.dropTableIfExists(table);
      }
    }

    beforeEach(async () => {
      for (const table of ['ulActors', 'ulMovies', 'ulPeople']) {
        await knex(table).delete();
      }

      await knex('ulPeople').insert([
        { id: 1, name: 'Ann' },
        { id: 2, name: 'Bo' },
        { id: 3, name: 'Cy' },
      ]);
      await knex('ulMovies').insert([
        { id: 1, title: 'D', directorId: 1 },
        { id: 2, title: 'C', directorId: 1 },
        { id: 3, title: 'B', directorId: 1 },
        { id: 4, title: 'A', directorId: 2 },
      ]);
      await knex('ulActors').insert([
        { personId: 1, movieId: 1, billing: 3 },
        { personId: 1, movieId: 2, billing: 1 },
        { personId: 1, movieId: 3, billing: 2 },
        { personId: 2, movieId: 1, billing: 1 },
      ]);
    });

    const directors = async () => (await knex('ulMovies').orderBy('id')).map((it) => it.directorId);
    const actors = async () =>
      (await knex('ulActors').orderBy(['personId', 'movieId'])).map(
        (it) => `${it.personId}-${it.movieId}`,
      );

    describe('has many', () => {
      it('should only unrelate the rows that the order and the limit pick', async () => {
        const person = await Person.query().findById(1);
        const count = await person.$relatedQuery('directed').unrelate().orderBy('title').limit(1);

        expect(count).to.equal(1);
        expect(await directors()).to.eql([1, 1, null, 2]);
      });

      it('should skip the rows of the offset', async () => {
        const count = await Person.relatedQuery('directed')
          .for([1, 2])
          .unrelate()
          .orderBy('title')
          .limit(2)
          .offset(1);

        expect(count).to.equal(2);
        expect(await directors()).to.eql([1, null, null, 2]);
      });

      it('should order by a column of a joined table', async () => {
        const count = await Person.relatedQuery('directed')
          .for([1, 2])
          .unrelate()
          .innerJoin('ulPeople as d', 'd.id', 'ulMovies.directorId')
          .orderBy([{ column: 'd.name', order: 'desc' }, 'ulMovies.id'])
          .limit(2);

        expect(count).to.equal(2);
        expect(await directors()).to.eql([null, 1, 1, null]);
      });
    });

    describe('many to many', () => {
      it('should only unrelate the rows that the order and the limit pick', async () => {
        const person = await Person.query().findById(1);
        const count = await person.$relatedQuery('actedIn').unrelate().orderBy('title').limit(1);

        expect(count).to.equal(1);
        expect(await actors()).to.eql(['1-1', '1-2', '2-1']);
      });

      it('should order by a column of the join table', async () => {
        const count = await Person.relatedQuery('actedIn')
          .for([1, 2])
          .unrelate()
          .orderBy(['ulActors.billing', 'ulActors.personId'])
          .offset(1)
          .limit(2);

        expect(count).to.equal(2);
        expect(await actors()).to.eql(['1-1', '1-2']);
      });

      it('should filter the rows before the limit', async () => {
        const count = await Person.relatedQuery('actedIn')
          .for(Person.query().where('name', 'Ann'))
          .unrelate()
          .where('ulActors.billing', '>', 1)
          .orderBy('ulMovies.id', 'desc')
          .limit(1);

        expect(count).to.equal(1);
        expect(await actors()).to.eql(['1-1', '1-2', '2-1']);
      });
    });

    describe('patch() and delete() of a many-to-many relation', () => {
      // MariaDB has no limit in an `in` subquery.
      it('should only patch the rows that the order and the limit pick', async () => {
        const person = await Person.query().findById(1);
        const count = await person
          .$relatedQuery('actedIn')
          .patch({ title: 'New' })
          .orderBy('ulActors.billing')
          .limit(1);

        expect(count).to.equal(1);
        expect((await Movie.query().where('title', 'New')).map((it) => it.id)).to.eql([2]);
      });

      it('should only delete the rows that the order and the limit pick', async () => {
        const person = await Person.query().findById(1);
        const count = await person
          .$relatedQuery('actedIn')
          .delete()
          .orderBy('ulActors.billing')
          .limit(1)
          .offset(1);

        expect(count).to.equal(1);
        expect((await Movie.query().orderBy('id')).map((it) => it.id)).to.eql([1, 2, 4]);
      });
    });

    describe('patch() and delete() of a table that their filter reads too', () => {
      const directedByAnn = () => Movie.query().select('ulMovies.id').where('directorId', 1);

      it('should only patch the rows that the order and the limit pick', async () => {
        const count = await Movie.query()
          .patch({ title: 'New' })
          .whereIn('id', directedByAnn())
          .orderBy('title')
          .limit(1)
          .offset(1);

        expect(count).to.equal(1);
        expect((await Movie.query().where('title', 'New')).map((it) => it.id)).to.eql([2]);
      });

      it('should only delete the rows that the order and the limit pick', async () => {
        const count = await Movie.query()
          .delete()
          .whereNotIn('id', directedByAnn().where('title', 'B'))
          .whereIn('id', directedByAnn())
          .orderBy('title')
          .limit(1);

        expect(count).to.equal(1);
        expect((await Movie.query().orderBy('id')).map((it) => it.id)).to.eql([1, 3, 4]);
      });

      it('should leave the subquery as it is, to use it again', async () => {
        const subquery = directedByAnn().where('title', '<', 'D');

        expect(await Movie.query().patch({ title: 'New' }).whereIn('id', subquery)).to.equal(2);
        expect(await Movie.query().whereIn('id', subquery)).to.eql([]);
        await Movie.query().findByIds([2, 3]).patch({ title: 'A' });
        expect(await Movie.query().whereIn('id', subquery)).to.have.length(2);
      });
    });

    describe('belongs to one', () => {
      it('should only unrelate the rows that the order and the limit pick', async () => {
        const movies = await Movie.query().orderBy('id');
        const count = await Movie.relatedQuery('director')
          .for(movies)
          .unrelate()
          .orderBy('name', 'desc')
          .limit(1);

        expect(count).to.equal(1);
        expect(await directors()).to.eql([1, 1, 1, null]);
        expect(movies.map((it) => it.directorId)).to.eql([1, 1, 1, null]);
      });

      it('should unrelate the rows of owners given by their ids or a query', async () => {
        const unrelate = (owners) =>
          Movie.relatedQuery('director').for(owners).unrelate().orderBy('name').limit(1);

        expect(await unrelate([1, 2, 4])).to.equal(2);
        expect(await directors()).to.eql([null, null, 1, 2]);
        expect(await unrelate(Movie.query().where('title', '<', 'C'))).to.equal(1);
        expect(await directors()).to.eql([null, null, null, 2]);
      });

      it('should resolve to a count for an owner without a key', async () => {
        const movie = await Movie.query().insertAndFetch({ id: 5, title: 'E', directorId: null });

        expect(await movie.$relatedQuery('director').patch({ name: 'New' })).to.equal(0);
        expect(await movie.$relatedQuery('director').delete()).to.equal(0);
        expect(await movie.$relatedQuery('director')).to.equal(undefined);
        expect(await Person.query().where('name', 'New')).to.eql([]);
      });

      it('should filter by the name of the relation, with and without a limit', async () => {
        const build = () =>
          Movie.relatedQuery('director')
            .for([1, 2, 4])
            .unrelate()
            .where('director.name', '>', 'Ann');

        expect(await build().orderBy('director.name').limit(1).offset(1)).to.equal(0);
        expect(await build().orderBy('director.name').limit(1)).to.equal(1);
        expect(await directors()).to.eql([1, 1, 1, null]);

        await knex('ulMovies').where('id', 4).update({ directorId: 2 });
        expect(await build()).to.equal(1);
        expect(await directors()).to.eql([1, 1, 1, null]);
      });

      it('should only unrelate the rows that a join matches', async () => {
        const movies = await Movie.query().orderBy('id');
        const count = await Movie.relatedQuery('director')
          .for(movies)
          .unrelate()
          .innerJoin('ulActors', (join) => {
            join.on('ulActors.personId', 'director.id').onVal('ulActors.billing', 3);
          });

        expect(count).to.equal(3);
        expect(await directors()).to.eql([null, null, null, 2]);
        expect(movies.map((it) => it.directorId)).to.eql([null, null, null, 2]);
      });
    });
  });
};
