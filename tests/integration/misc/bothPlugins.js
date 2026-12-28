const expect = require('expect.js');
const { Model } = require('../../../');
const softDelete = require('../../../packages/objection-soft-delete');
const optimisticLock = require('../../../packages/objection-optimistic-lock');

const { OptimisticLockError } = optimisticLock;

// A model with the soft delete plugin and the optimistic locking plugin. A soft
// delete is an update, so it checks and raises the version.
module.exports = (session) => {
  const orders = {
    'softDelete()(optimisticLock()(Model))': () => softDelete()(optimisticLock()(Model)),
    'optimisticLock()(softDelete()(Model))': () => optimisticLock()(softDelete()(Model)),
  };

  for (const [name, createBase] of Object.entries(orders)) {
    describe(`the soft delete and optimistic locking plugins: ${name}`, () => {
      const knex = session.knex;
      let Movie;

      const row = (id) => knex('bp_movies').where('id', id).first();
      const isConflict = (promise) =>
        promise.then(
          () => false,
          (err) => err instanceof OptimisticLockError || Promise.reject(err),
        );

      before(async () => {
        Movie = class Movie extends createBase() {
          static tableName = 'bp_movies';
        };
        Movie.knex(knex);

        await knex.schema.dropTableIfExists('bp_movies');
        await knex.schema.createTable('bp_movies', (table) => {
          table.integer('id').primary();
          table.string('title');
          table.integer('version').notNullable();
          table.timestamp('deletedAt').nullable();
        });
      });

      after(() => knex.schema.dropTableIfExists('bp_movies'));

      beforeEach(async () => {
        await knex('bp_movies').delete();
        await Movie.query().insert({ id: 1, title: 'The Long Night' });
        await Movie.query().insert({ id: 2, title: 'Northern Lights' });
      });

      it('$query().delete() raises the version', async () => {
        const movie = await Movie.query().findById(1);
        expect(await movie.$query().delete()).to.equal(1);

        const { version, deletedAt } = await row(1);
        expect(version).to.equal(2);
        expect(deletedAt).to.be.ok();
        expect((await row(2)).deletedAt).to.equal(null);
      });

      it('$query().delete() of a changed row rejects and keeps the row', async () => {
        const movie = await Movie.query().findById(1);
        await Movie.query().findById(1).patch({ title: 'New' });

        expect(await isConflict(movie.$query().delete())).to.equal(true);
        expect((await row(1)).deletedAt).to.equal(null);
        expect((await row(1)).version).to.equal(2);
      });

      it('$query().hardDelete() checks the version', async () => {
        const movie = await Movie.query().findById(1);
        await Movie.query().findById(1).patch({ title: 'New' });

        expect(await isConflict(movie.$query().hardDelete())).to.equal(true);
        expect(await row(1)).to.be.ok();

        const current = await Movie.query().findById(1);
        expect(await current.$query().hardDelete()).to.equal(1);
        expect(await row(1)).to.equal(undefined);
      });

      it('writes without a version raise it', async () => {
        expect(await Movie.query().deleteById(1)).to.equal(1);
        expect((await row(1)).version).to.equal(2);
        expect(await Movie.query().deleteById(1)).to.equal(0);
        expect((await row(1)).version).to.equal(2);
        expect(await Movie.query().findById(1).restore()).to.equal(1);
        expect((await row(1)).version).to.equal(3);
        expect((await row(1)).deletedAt).to.equal(null);
      });

      it('$query().restore() checks the version', async () => {
        await Movie.query().deleteById(1);
        const movie = await Movie.query().withDeleted().findById(1);
        await Movie.query().onlyDeleted().patch({ title: 'New' });

        expect(await isConflict(movie.$query().restore())).to.equal(true);
        expect((await row(1)).deletedAt).to.be.ok();

        const current = await Movie.query().withDeleted().findById(1);
        expect(await current.$query().restore()).to.equal(1);
        expect((await row(1)).deletedAt).to.equal(null);
        expect((await row(1)).version).to.equal(4);
      });

      it('a model can be deleted and then restored', async () => {
        const movie = await Movie.query().findById(1);
        await movie.$query().delete();
        expect(await movie.$query().restore()).to.equal(1);
        expect((await row(1)).deletedAt).to.equal(null);
      });

      it('a patch of a deleted row checks the version', async () => {
        const movie = await Movie.query().findById(1);
        await Movie.query().deleteById(1);
        expect(await isConflict(movie.$query().patch({ title: 'New' }))).to.equal(true);
        expect((await row(1)).title).to.equal('The Long Night');
      });
    });
  }
};
