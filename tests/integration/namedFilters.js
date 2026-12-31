const expect = require('expect.js');
const { Model, NotFoundError, fn } = require('../../');

// Named filters: `static filters` and `filters()`.
module.exports = (session) => {
  describe('named filters', () => {
    const knex = session.knex;

    const tenant = (query, tenantId) => query.where(`${query.tableRef()}.tenantId`, tenantId);

    class Person extends Model {
      static tableName = 'nf_people';
      static filters = { tenant };

      static relationMappings = () => ({
        pets: {
          relation: Model.HasManyRelation,
          modelClass: Pet,
          join: { from: 'nf_people.id', to: 'nf_pets.ownerId' },
        },
        parent: {
          relation: Model.BelongsToOneRelation,
          modelClass: Person,
          join: { from: 'nf_people.parentId', to: 'nf_people.id' },
        },
        children: {
          relation: Model.HasManyRelation,
          modelClass: Person,
          join: { from: 'nf_people.id', to: 'nf_people.parentId' },
        },
        movies: {
          relation: Model.ManyToManyRelation,
          modelClass: Movie,
          join: {
            from: 'nf_people.id',
            through: { from: 'nf_people_movies.personId', to: 'nf_people_movies.movieId' },
            to: 'nf_movies.id',
          },
        },
      });
    }

    class Pet extends Model {
      static tableName = 'nf_pets';
      static filters = {
        tenant,
        species: (query, species) => query.where(`${query.tableRef()}.species`, species),
      };

      static relationMappings = () => ({
        owner: {
          relation: Model.BelongsToOneRelation,
          modelClass: Person,
          join: { from: 'nf_pets.ownerId', to: 'nf_people.id' },
        },
      });
    }

    // No filters: unaffected by them.
    class Movie extends Model {
      static tableName = 'nf_movies';
    }

    const tables = ['nf_people_movies', 'nf_pets', 'nf_movies', 'nf_people'];

    before(async () => {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('nf_people', (table) => {
        table.integer('id').primary();
        table.string('tenantId');
        table.string('name');
        table.integer('parentId');
      });
      await knex.schema.createTable('nf_pets', (table) => {
        table.integer('id').primary();
        table.string('tenantId');
        table.integer('ownerId');
        table.string('name');
        table.string('species');
      });
      await knex.schema.createTable('nf_movies', (table) => {
        table.integer('id').primary();
        table.string('title');
      });
      await knex.schema.createTable('nf_people_movies', (table) => {
        table.integer('personId');
        table.integer('movieId');
        table.string('role');
      });

      Person.knex(knex);
      Pet.knex(knex);
      Movie.knex(knex);
    });

    beforeEach(async () => {
      for (const table of tables) {
        await knex(table).delete();
      }

      // Carol and the pet Spy belong to globex but are related to acme's
      // Alice, so that a filter that doesn't reach a query shows.
      await knex('nf_people').insert([
        { id: 1, tenantId: 'acme', name: 'Alice', parentId: null },
        { id: 2, tenantId: 'acme', name: 'Bob', parentId: 1 },
        { id: 3, tenantId: 'globex', name: 'Carol', parentId: 1 },
        { id: 4, tenantId: 'globex', name: 'Dave', parentId: null },
      ]);
      await knex('nf_pets').insert([
        { id: 11, tenantId: 'acme', ownerId: 1, name: 'Rex', species: 'dog' },
        { id: 12, tenantId: 'acme', ownerId: 1, name: 'Tom', species: 'cat' },
        { id: 13, tenantId: 'globex', ownerId: 1, name: 'Spy', species: 'dog' },
        { id: 14, tenantId: 'globex', ownerId: 4, name: 'Max', species: 'dog' },
      ]);
      await knex('nf_movies').insert([
        { id: 21, title: 'Heat' },
        { id: 22, title: 'Ronin' },
      ]);
      await knex('nf_people_movies').insert([
        { personId: 1, movieId: 21 },
        { personId: 1, movieId: 22 },
        { personId: 4, movieId: 21 },
      ]);
    });

    after(async () => {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    const ids = (rows) => rows.map((row) => row.id).sort((a, b) => a - b);
    const acme = { tenant: 'acme' };
    const petRow = (id) => knex('nf_pets').where('id', id).first();
    const personRow = (id) => knex('nf_people').where('id', id).first();

    describe('the query', () => {
      it('finds the rows of its filters only', async () => {
        expect(ids(await Person.query().filters(acme))).to.eql([1, 2]);
        expect(ids(await Person.query().filters({ tenant: 'globex' }))).to.eql([3, 4]);
        expect(ids(await Person.query())).to.eql([1, 2, 3, 4]);
        expect(await Person.query().filters(acme).findById(3)).to.equal(undefined);
      });

      it("an orWhere() of the query can't escape the filter", async () => {
        const people = await Person.query()
          .filters(acme)
          .where('name', 'Alice')
          .orWhere('name', 'Dave');

        expect(ids(people)).to.eql([1]);
      });

      it('binds the arguments', async () => {
        for (const tenantId of ["acme' or '1'='1", "acme'; drop table nf_people; --"]) {
          const query = Person.query().filters({ tenant: tenantId });
          const { sql, bindings } = query.toKnexQuery().toSQL();

          expect(sql).to.not.contain(tenantId);
          expect(bindings).to.contain(tenantId);
          expect(await query).to.eql([]);
        }

        expect(ids(await Person.query())).to.eql([1, 2, 3, 4]);
      });

      it('patch(), update() and delete() only change the rows of the filters', async () => {
        expect(await Person.query().filters(acme).patch({ name: 'x' })).to.equal(2);
        expect((await personRow(3)).name).to.equal('Carol');

        const dave = await Person.query().findById(4);
        dave.name = 'y';
        expect(await Person.query().filters(acme).findById(4).update(dave)).to.equal(0);
        expect(await Person.query().filters(acme).deleteById(4)).to.equal(0);
        expect(await dave.$query().filters(acme).patch({ name: 'z' })).to.equal(0);
        expect(await dave.$query().filters(acme).delete()).to.equal(0);
        expect((await personRow(4)).name).to.equal('Dave');

        expect(await Pet.query().filters(acme).delete()).to.equal(2);
        expect(ids(await Pet.query())).to.eql([13, 14]);
      });

      it('patchMany() and updateMany() only change the rows of the filters, in every batch', async () => {
        const rows = [
          { id: 1, name: 'a' },
          { id: 3, name: 'b' },
          { id: 2, name: 'c' },
          { id: 4, name: 'd' },
        ];

        expect(await Person.query().filters(acme).patchMany(rows, { batchSize: 1 })).to.equal(2);
        expect((await personRow(1)).name).to.equal('a');
        expect((await personRow(2)).name).to.equal('c');
        expect((await personRow(3)).name).to.equal('Carol');
        expect((await personRow(4)).name).to.equal('Dave');

        const full = (id, name) => ({ id, tenantId: 'globex', name, parentId: null });
        expect(
          await Person.query()
            .filters(acme)
            .updateMany([full(3, 'e'), full(4, 'f')]),
        ).to.equal(0);
        expect((await personRow(3)).name).to.equal('Carol');
        expect((await personRow(4)).name).to.equal('Dave');
      });

      it("inserts aren't filtered", async () => {
        await Person.query().filters(acme).insert({ id: 5, tenantId: 'globex', name: 'Eve' });

        expect((await personRow(5)).tenantId).to.equal('globex');
      });

      it('is built once, also by resultSize(), page() and a second build', async () => {
        const query = Person.query().filters(acme).orderBy('id');
        const count = (sql) => sql.split('tenantId').length - 1;

        expect(count(query.toKnexQuery().toQuery())).to.equal(1);
        expect(count(query.toKnexQuery().toQuery())).to.equal(1);
        expect(await query.resultSize()).to.equal(2);

        const page = await query.page(0, 1);
        expect(page.total).to.equal(2);
        expect(ids(page.results)).to.eql([1]);
      });

      it('the cached SQL of useSqlCache gets the arguments of each query', async () => {
        class CachedPet extends Pet {
          static useSqlCache = true;
        }

        for (let i = 0; i < 2; ++i) {
          expect(await CachedPet.query().filters(acme).findById(13)).to.equal(undefined);
          expect((await CachedPet.query().filters({ tenant: 'globex' }).findById(13)).id).to.equal(
            13,
          );
        }
      });
    });

    describe('reaches', () => {
      it('withGraphFetched()', async () => {
        const alice = await Person.query()
          .filters(acme)
          .findById(1)
          .withGraphFetched('[pets, children.pets, movies]');

        expect(ids(alice.pets)).to.eql([11, 12]);
        expect(ids(alice.children)).to.eql([2]);
        // Movie has no filters.
        expect(ids(alice.movies)).to.eql([21, 22]);

        const carol = await Person.query().filters(acme).findById(3).withGraphFetched('parent');
        expect(carol).to.equal(undefined);
      });

      it('withGraphJoined()', async () => {
        const [alice] = await Person.query()
          .filters(acme)
          .where('nf_people.id', 1)
          .withGraphJoined('[pets, children, movies]');

        expect(ids(alice.pets)).to.eql([11, 12]);
        expect(ids(alice.children)).to.eql([2]);
        expect(ids(alice.movies)).to.eql([21, 22]);

        const [aliased] = await Person.query()
          .alias('p')
          .filters(acme)
          .where('p.id', 1)
          .withGraphJoined('children');

        expect(ids(aliased.children)).to.eql([2]);
      });

      it('joinRelated()', async () => {
        const pets = await Person.query()
          .filters(acme)
          .joinRelated('pets')
          .select('pets.id as petId');

        expect(pets.map((row) => row.petId).sort()).to.eql([11, 12]);

        const children = await Person.query()
          .filters(acme)
          .joinRelated('children')
          .select('children.id as childId');

        expect(children.map((row) => row.childId)).to.eql([2]);
      });

      it('relatedQuery() and $relatedQuery()', async () => {
        expect(ids(await Person.relatedQuery('pets').for(1).filters(acme))).to.eql([11, 12]);

        const alice = await Person.query().findById(1);
        expect(ids(await alice.$relatedQuery('pets').filters(acme))).to.eql([11, 12]);
        expect(ids(await alice.$relatedQuery('children').filters(acme))).to.eql([2]);

        expect(await alice.$relatedQuery('pets').filters(acme).delete()).to.equal(2);
        expect(ids(await Pet.query())).to.eql([13, 14]);
      });

      it('subqueries, like relatedQuery() in a select', async () => {
        const alice = await Person.query()
          .filters(acme)
          .findById(1)
          .select(
            'nf_people.id',
            Person.relatedQuery('pets').count().as('petCount'),
            Person.relatedQuery('children').count().as('childCount'),
          );

        expect(Number(alice.petCount)).to.equal(2);
        expect(Number(alice.childCount)).to.equal(1);

        const owners = await Person.query()
          .filters(acme)
          .whereIn('id', Pet.query().select('ownerId').where('name', 'Spy'));
        expect(owners).to.eql([]);

        const withPets = await Person.query()
          .filters(acme)
          .whereExists(Person.relatedQuery('pets'));
        expect(ids(withPets)).to.eql([1]);
      });

      // Spy is a pet of Alice, and belongs to globex.
      it('subqueries in callbacks', async () => {
        const spies = () => Person.relatedQuery('pets').where('name', 'Spy');
        const spyOwners = () => Pet.query().select('ownerId').where('name', 'Spy');
        const conditions = {
          where: (query) => query.where((group) => group.whereExists(spies())),
          'a callback in a callback': (query) =>
            query.where((group) => group.where((inner) => inner.whereExists(spies()))),
          orWhere: (query) =>
            query.where((group) =>
              group.where('nf_people.id', 99).orWhere((inner) => inner.whereExists(spies())),
            ),
          whereIn: (query) => query.where((group) => group.whereIn('nf_people.id', spyOwners())),
          'a count': (query) => query.where((group) => group.where(spies().count(), '>', 0)),
          'an expression': (query) => query.where((group) => group.where(fn.exists(spies()))),
          'the callback of a join': (query) =>
            query.join('nf_movies', (join) => join.onExists(spies())),
          'a subquery in the subquery': (query) =>
            query.where((group) =>
              group.whereExists(
                Person.relatedQuery('pets').where((inner) => inner.whereIn('ownerId', spyOwners())),
              ),
            ),
        };

        // One movie, so that the join doesn't repeat rows.
        await knex('nf_movies').where('id', '<>', 21).delete();

        for (const [name, addCondition] of Object.entries(conditions)) {
          const query = () => addCondition(Person.query().select('nf_people.*'));

          expect([name, ids(await query())]).to.eql([name, [1]]);
          expect([name, ids(await query().filters(acme))]).to.eql([name, []]);
          expect([name, await query().filters(acme).resultSize()]).to.eql([name, 0]);
        }

        // The filters of the subquery itself win.
        const own = await Person.query()
          .filters(acme)
          .where((group) => group.whereExists(spies().filters({ tenant: 'globex' })));
        expect(ids(own)).to.eql([1]);

        const notSpied = await Person.query()
          .filters(acme)
          .whereNot((group) => group.whereExists(spies()))
          .orderBy('id');
        expect(ids(notSpied)).to.eql([1, 2]);
      });

      it('subqueries in callbacks of writes', async () => {
        const owned = (query) =>
          query
            .filters(acme)
            .where((group) =>
              group.whereExists(Person.relatedQuery('pets').where('name', 'Spy')).orWhere('id', 99),
            );

        expect(await owned(Person.query().patch({ name: 'New' }))).to.equal(0);
        expect(await owned(Person.query().delete())).to.equal(0);
        expect((await personRow(1)).name).to.equal('Alice');
      });

      it('upsertGraph(), its reads and its writes', async () => {
        await Person.query()
          .filters(acme)
          .upsertGraph({ id: 1, name: 'Alice', pets: [{ id: 11, name: 'Rex 2' }] });

        // Deleted Tom, but not globex's Spy, which it didn't see.
        expect(ids(await Pet.query())).to.eql([11, 13, 14]);
        expect((await petRow(11)).name).to.equal('Rex 2');
        expect((await petRow(13)).ownerId).to.equal(1);

        // Max of globex isn't related to Alice or changed.
        let error = null;

        try {
          await Person.query()
            .filters(acme)
            .upsertGraph(
              { id: 1, pets: [{ id: 11 }, { id: 14, name: 'Mine' }] },
              { relate: true, noDelete: true },
            );
        } catch (err) {
          error = err;
        }

        expect(error).to.be.a(NotFoundError);
        expect(await petRow(14)).to.eql({
          id: 14,
          tenantId: 'globex',
          ownerId: 4,
          name: 'Max',
          species: 'dog',
        });
      });

      it("upsertGraph() can't update a root of another tenant", async () => {
        let error = null;

        try {
          await Person.query().filters(acme).upsertGraph({ id: 4, name: 'Mine' });
        } catch (err) {
          error = err;
        }

        expect(error).to.be.an(Error);
        expect((await personRow(4)).name).to.equal('Dave');
      });

      it('insertGraphAndFetch(), its fetch', async () => {
        const eve = await Person.query()
          .filters(acme)
          .insertGraphAndFetch({
            id: 5,
            tenantId: 'acme',
            name: 'Eve',
            pets: [
              { id: 15, tenantId: 'acme', name: 'Ace', species: 'dog' },
              { id: 16, tenantId: 'globex', name: 'Bo', species: 'cat' },
            ],
          });

        // Inserts aren't filtered, the fetch is.
        expect(ids(eve.pets)).to.eql([15]);
        expect((await petRow(16)).ownerId).to.equal(5);
      });

      it('relate() and unrelate() change the related rows of the filters only', async () => {
        await Person.relatedQuery('pets').for(1).filters(acme).relate(14);
        expect((await petRow(14)).ownerId).to.equal(4);

        await Person.relatedQuery('pets').for(1).filters(acme).unrelate();
        expect((await petRow(11)).ownerId).to.equal(null);
        expect((await petRow(12)).ownerId).to.equal(null);
        expect((await petRow(13)).ownerId).to.equal(1);
      });

      it('relate() of a belongs-to-one relation', async () => {
        const relate = (id, filters = acme) =>
          Pet.relatedQuery('owner').for(11).filters(filters).relate(id);

        // Carol belongs to globex.
        expect(await relate(3)).to.equal(0);
        expect((await petRow(11)).ownerId).to.equal(1);
        expect(await relate(2)).to.equal(1);
        expect((await petRow(11)).ownerId).to.equal(2);

        // The pet belongs to acme.
        expect(await relate(3, { tenant: 'globex' })).to.equal(0);
        expect((await petRow(11)).ownerId).to.equal(2);
      });

      it('relate() of a belongs-to-one relation to its own table', async () => {
        const bob = await Person.query().findById(2);

        expect(await bob.$relatedQuery('parent').filters(acme).relate(4)).to.equal(0);
        expect(bob.parentId).to.equal(1);
        expect((await personRow(2)).parentId).to.equal(1);

        expect(await bob.$relatedQuery('parent').relate(4).where('name', 'Eve')).to.equal(0);
        expect(bob.parentId).to.equal(1);

        // The other one is there, but it isn't the one to relate.
        const either = bob.$relatedQuery('parent').relate(4).where('name', 'Eve');
        expect(await either.orWhere('name', 'Alice')).to.equal(0);
        expect(
          await bob
            .$relatedQuery('parent')
            .relate(4)
            .onBuild((query) => query.where('name', 'Eve')),
        ).to.equal(0);
        expect(bob.parentId).to.equal(1);

        expect(await bob.$relatedQuery('parent').relate(4).where('name', 'Dave')).to.equal(1);
        expect(bob.parentId).to.equal(4);
        expect((await personRow(2)).parentId).to.equal(4);
      });

      it('relate() of a many-to-many relation', async () => {
        class Tagged extends Movie {
          static filters = { title: (query, title) => query.where('title', title) };
        }

        class Actor extends Person {
          static relationMappings = () => ({
            movies: { ...Person.relationMappings().movies, modelClass: Tagged },
          });
        }

        const movieIds = async () =>
          (await knex('nf_people_movies').where('personId', 2).orderBy('movieId')).map(
            (row) => row.movieId,
          );
        const relate = (ids) => Actor.relatedQuery('movies').for(2).relate(ids);

        expect(await relate(21).filters({ title: 'Ronin' })).to.equal(0);
        expect(await relate([21, 22]).where('title', 'Up')).to.equal(0);
        expect(await relate([21, 22]).onBuild((query) => query.where('title', 'Up'))).to.equal(0);
        expect(await movieIds()).to.eql([]);

        expect(await relate([21, 22, 99]).filters({ title: 'Ronin' })).to.equal(1);
        expect(await movieIds()).to.eql([22]);
        expect(await relate([21, 22]).where('title', 'Heat').orWhere('title', 'Up')).to.equal(1);
        expect(await movieIds()).to.eql([21, 22]);
      });

      it('relate() with the conditions of a context hook', async () => {
        const context = {
          onBuild: (query) => {
            if (query.modelClass() === Person) {
              query.where('nf_people.tenantId', 'acme');
            }
          },
        };
        const relate = (id) => Pet.relatedQuery('owner').for(11).context(context).relate(id);

        expect(await relate(3)).to.equal(0);
        expect((await petRow(11)).ownerId).to.equal(1);
        expect(await relate(2)).to.equal(1);
        expect((await petRow(11)).ownerId).to.equal(2);
      });

      it('relate() with a hook that only joins', async () => {
        const context = {
          onBuild: (query) => {
            if (query.modelClass() === Person) {
              query.innerJoin('nf_pets as other', 'other.ownerId', 'nf_people.id');
            }
          },
        };
        const relate = (id) => Pet.relatedQuery('owner').for(11).context(context).relate(id);
        const petOwners = await knex('nf_pets').distinct('ownerId').pluck('ownerId');
        const [withoutPets] = await knex('nf_people').whereNotIn('id', petOwners).orderBy('id');

        expect(await relate(withoutPets.id)).to.equal(0);
        expect((await petRow(11)).ownerId).to.equal(1);
      });

      it('relate() should not look up the rows for a hook without conditions', async () => {
        const context = { onBuild: () => {} };
        const sql = [];
        const listener = (query) => sql.push(query.sql);
        knex.on('query', listener);

        try {
          expect(await Pet.relatedQuery('owner').for(11).context(context).relate(3)).to.equal(1);
          expect(
            await Pet.relatedQuery('owner')
              .for(11)
              .relate(2)
              .onBuild(() => {}),
          ).to.equal(1);
        } finally {
          knex.removeListener('query', listener);
        }

        expect(sql).to.have.length(2);
        expect((await petRow(11)).ownerId).to.equal(2);
      });

      it('merge() only updates the rows of the filters', async () => {
        const upsert = (id) =>
          Person.query()
            .filters(acme)
            .insert({ id, tenantId: 'acme', name: 'New' })
            .onConflict('id')
            .merge();

        await upsert(1);
        await upsert(3);
        expect((await personRow(1)).name).to.equal('New');
        expect(await personRow(3)).to.eql({
          id: 3,
          tenantId: 'globex',
          name: 'Carol',
          parentId: 1,
        });
      });

      it('unrelate() of a belongs-to-one relation', async () => {
        const unrelate = (id) => Person.relatedQuery('parent').for(id).filters(acme).unrelate();

        expect(await unrelate([2, 3])).to.equal(1);
        expect((await personRow(2)).parentId).to.equal(null);
        expect((await personRow(3)).parentId).to.equal(1);

        // The parent belongs to globex.
        await knex('nf_people').where('id', 2).update({ parentId: 3 });
        expect(await unrelate(2)).to.equal(0);
        expect((await personRow(2)).parentId).to.equal(3);

        // Of another table. The pet 13 belongs to globex, and its owner to acme.
        const pets = Pet.query().where('id', '>', 11);
        expect(await Pet.relatedQuery('owner').for(pets).filters(acme).unrelate()).to.equal(1);
        expect((await knex('nf_pets').orderBy('id')).map((row) => row.ownerId)).to.eql([
          1,
          null,
          1,
          4,
        ]);
      });

      // The subqueries are derived tables on MySQL, and on MariaDB with a limit.
      const people = () => Person.query().select('id').orderBy('id', 'desc');
      const names = async () => (await knex('nf_people').orderBy('id')).map((row) => row.name);

      it('a subquery of the table of a write', async () => {
        const others = () => people().where('id', '>', 1);
        const query = () => Person.query().filters(acme);

        expect(await query().patch({ name: 'New' }).whereIn('id', others())).to.equal(1);
        expect(await names()).to.eql(['Alice', 'New', 'Carol', 'Dave']);
        expect(await query().delete().whereIn('id', others())).to.equal(1);
        expect(await names()).to.eql(['Alice', 'Carol', 'Dave']);
      });

      it('a patch that joins its own table', async () => {
        const count = await Person.query()
          .filters(acme)
          .patch({ name: 'New' })
          .joinRelated('parent')
          .where('parent.name', 'Alice');

        expect(count).to.equal(1);
        expect(await names()).to.eql(['Alice', 'New', 'Carol', 'Dave']);
      });

      it('a patch of the join table with a limit', async () => {
        class TitledMovie extends Movie {
          static filters = {
            title: (query, title) => query.where(`${query.tableRef()}.title`, title),
          };
        }

        class Actor extends Person {
          static relationMappings = () => ({
            movies: {
              relation: Model.ManyToManyRelation,
              modelClass: TitledMovie,
              join: {
                from: 'nf_people.id',
                through: {
                  from: 'nf_people_movies.personId',
                  to: 'nf_people_movies.movieId',
                  extra: ['role'],
                },
                to: 'nf_movies.id',
              },
            },
          });
        }

        const count = await Actor.relatedQuery('movies', knex)
          .for(1)
          .filters({ title: 'Heat' })
          .patch({ title: 'New', role: 'lead' })
          .orderBy('nf_movies.id', 'desc')
          .limit(1);
        const leads = await knex('nf_people_movies').where('role', 'lead');

        expect(count).to.equal(1);
        expect(leads.map((row) => [row.personId, row.movieId])).to.eql([[1, 21]]);
        expect((await knex('nf_movies').orderBy('id')).map((row) => row.title)).to.eql([
          'New',
          'Ronin',
        ]);
      });

      it('a subquery with a limit', async () => {
        const query = () => Person.query().filters(acme);
        const last = () => people().limit(1);

        expect(ids(await query().whereIn('id', last()))).to.eql([2]);
        expect(await query().patch({ name: 'New' }).orderBy('id').limit(1)).to.equal(1);
        expect(await query().delete().whereIn('id', last())).to.equal(1);
        expect(await names()).to.eql(['New', 'Carol', 'Dave']);
      });
    });

    describe('asFindQuery() with hooks that join a table', () => {
      // The hooks run for the query of the joined pets too, which have no pets.
      const ownsDog = (query) => {
        if (query.modelClass().getTableName() === 'nf_people') {
          query.joinRelated('pets').where('pets.species', 'dog');
        }
      };
      const hooks = {
        'in writes only': (query) => {
          if (!query.isFind()) {
            ownsDog(query);
          }
        },
        'in every query': ownsDog,
      };

      for (const [name, hook] of Object.entries(hooks)) {
        const run = async (modelClass, prepare) => {
          const found = [];

          class HookedPerson extends modelClass {
            static async beforeUpdate({ asFindQuery }) {
              // A row for each dog, when the find has the join too.
              found.push(...new Set(ids(await asFindQuery().select('nf_people.id'))));
            }
          }

          await prepare(HookedPerson.query(knex)).patch({ name: 'New' });
          expect(ids(await knex('nf_people').where('name', 'New'))).to.eql([1, 4]);
          expect(found).to.eql([1, 4]);
        };

        it(`${name}: context hook`, () => run(Person, (query) => query.context({ onBuild: hook })));

        it(`${name}: query builder hook`, () => {
          class HookedQueryBuilder extends Model.QueryBuilder {
            constructor(...args) {
              super(...args);
              this.onBuild(hook);
            }
          }

          class PluginPerson extends Person {
            static QueryBuilder = HookedQueryBuilder;
          }

          return run(PluginPerson, (query) => query);
        });
      }

      it('in writes only: the caller can select the id without the table', async () => {
        let found;

        class HookedPerson extends Person {
          static async beforeUpdate({ asFindQuery }) {
            found = ids(await asFindQuery().select('id'));
          }
        }

        await HookedPerson.query(knex)
          .patch({ name: 'New' })
          .context({ onBuild: hooks['in writes only'] });
        expect(found).to.eql([1, 4]);
      });
    });

    // Like "anyone can read, only the owner can write". A limit or a join moves
    // the conditions of a write to a subquery, which is a find.
    describe('conditions that only apply to writes', () => {
      const writes = (query, tenantId) => query.isFind() || tenant(query, tenantId);

      class WritablePerson extends Person {
        static filters = { writes };
      }

      // Like a plugin.
      class HookedQueryBuilder extends Model.QueryBuilder {
        constructor(...args) {
          super(...args);
          this.onBuild((query) => void writes(query, 'acme'));
        }
      }

      class PluginPerson extends Person {
        static QueryBuilder = HookedQueryBuilder;
      }

      const people = {
        filter: [WritablePerson, (query) => query.filters({ writes: 'acme' })],
        'context hook': [
          Person,
          (query) => query.context({ onBuild: (query) => void writes(query, 'acme') }),
        ],
        'query builder hook': [PluginPerson, (query) => query],
      };

      for (const [name, [modelClass, prepare]] of Object.entries(people)) {
        const query = () => prepare(modelClass.query(knex));
        const patched = async () => ids(await knex('nf_people').where('name', 'New'));

        it(`${name}: a write with a limit`, async () => {
          expect(await query().patch({ name: 'New' }).orderBy('id', 'desc').limit(3)).to.equal(2);
          expect(await patched()).to.eql([1, 2]);
          expect(await query().delete().orderBy('id', 'desc').limit(1)).to.equal(1);
          expect(ids(await knex('nf_people'))).to.eql([1, 3, 4]);
        });

        it(`${name}: a write with a join`, async () => {
          const count = await query()
            .patch({ name: 'New' })
            .joinRelated('pets')
            .where('pets.species', 'dog');

          expect(count).to.equal(1);
          expect(await patched()).to.eql([1]);
        });

        it(`${name}: asFindQuery() finds the rows that the write changes`, async () => {
          const found = [];
          const find = async ({ asFindQuery }) => {
            found.push(ids(await asFindQuery().select('id')));
          };

          class HookedPerson extends modelClass {
            static beforeUpdate = find;
            static afterUpdate = find;
            static beforeDelete = find;
          }

          await prepare(HookedPerson.query(knex)).patch({ name: 'New' });
          expect(await patched()).to.eql([1, 2]);
          await prepare(HookedPerson.query(knex)).delete().where('id', '>', 1);
          expect(ids(await knex('nf_people'))).to.eql([1, 3, 4]);

          // After the patch, the find has the conditions of the query only.
          expect(found).to.eql([[1, 2], [1, 2, 3, 4], [2]]);
        });

        it(`${name}: asFindQuery() of a write with an orWhere() keeps the condition`, async () => {
          const found = [];

          class HookedPerson extends modelClass {
            static async beforeUpdate({ asFindQuery }) {
              found.push(ids(await asFindQuery().select('id')));
            }
          }

          await prepare(HookedPerson.query(knex))
            .patch({ name: 'New' })
            .where('id', 1)
            .orWhere('id', 3);
          expect(await patched()).to.eql([1]);
          expect(found).to.eql([[1]]);
        });

        it(`${name}: patchAndFetchById() returns a row that a patch takes out of the condition`, async () => {
          const person = await query().patchAndFetchById(2, { tenantId: 'globex' });

          expect(person.tenantId).to.equal('globex');
          expect(person.name).to.equal('Bob');
        });
      }

      // The graph finds the rows of all tenants, and may only change the join
      // rows of the people of acme.
      describe('join rows of upsertGraph()', () => {
        const kinds = {
          filter: [WritablePerson, (query) => query.filters({ writes: 'acme' })],
          'context hook': [
            Person,
            (query) =>
              query.context({
                onBuild: (query) => {
                  if (query.modelClass().getTableName() === 'nf_people') {
                    writes(query, 'acme');
                  }
                },
              }),
          ],
          'query builder hook': [PluginPerson, (query) => query],
        };

        for (const [name, [modelClass, prepare]] of Object.entries(kinds)) {
          class CastMovie extends Movie {
            static relationMappings = {
              cast: {
                relation: Model.ManyToManyRelation,
                modelClass,
                join: {
                  from: 'nf_movies.id',
                  through: {
                    from: 'nf_people_movies.movieId',
                    to: 'nf_people_movies.personId',
                    extra: ['role'],
                  },
                  to: 'nf_people.id',
                },
              },
            };
          }

          const upsert = (graph, options) =>
            prepare(CastMovie.query(knex)).upsertGraph(graph, options);
          const roles = async () =>
            (await knex('nf_people_movies').orderBy(['movieId', 'personId'])).map(
              ({ movieId, personId, role }) => [movieId, personId, role],
            );

          it(`${name}: changes of join rows only`, async () => {
            await upsert({
              id: 21,
              cast: [
                { id: 1, role: 'New' },
                { id: 4, role: 'New' },
              ],
            });

            expect(await roles()).to.eql([
              [21, 1, 'New'],
              [21, 4, null],
              [22, 1, null],
            ]);
          });

          it(`${name}: changes of join rows and related rows`, async () => {
            await upsert({
              id: 21,
              cast: [
                // The patch takes the row out of the condition.
                { id: 1, tenantId: 'globex', role: 'New' },
                { id: 4, name: 'New', role: 'New' },
              ],
            });

            expect(await roles()).to.eql([
              [21, 1, 'New'],
              [21, 4, null],
              [22, 1, null],
            ]);
            expect((await personRow(1)).tenantId).to.equal('globex');
            expect((await personRow(4)).name).to.equal('Dave');
          });

          it(`${name}: unrelates from one and from two movies`, async () => {
            await knex('nf_people_movies').insert({ personId: 4, movieId: 22 });
            await upsert({ id: 21, cast: [] }, { unrelate: true });
            expect(await roles()).to.eql([
              [21, 4, null],
              [22, 1, null],
              [22, 4, null],
            ]);

            await knex('nf_people_movies').insert({ personId: 1, movieId: 21 });
            await upsert(
              [
                { id: 21, cast: [] },
                { id: 22, cast: [] },
              ],
              { unrelate: true },
            );
            expect(await roles()).to.eql([
              [21, 4, null],
              [22, 4, null],
            ]);
          });
        }
      });

      it('a context hook: a write through a relation', async () => {
        const count = await Person.relatedQuery('children')
          .for(1)
          .context({ onBuild: (query) => void writes(query, 'acme') })
          .patch({ name: 'New' })
          .orderBy('id', 'desc')
          .limit(2);

        expect(count).to.equal(1);
        expect(ids(await knex('nf_people').where('name', 'New'))).to.eql([2]);
      });

      it('a context hook: joins, orders and limits of writes', async () => {
        const count = await Person.query()
          .context({
            onBuild: (query) => {
              if (!query.isFind()) {
                query.joinRelated('pets').orderBy('nf_people.id', 'desc').limit(1);
              }
            },
          })
          .patch({ name: 'New' });

        expect(count).to.equal(1);
        expect(ids(await knex('nf_people').where('name', 'New'))).to.eql([4]);
      });
    });

    describe('a filter that only a related model declares', () => {
      const dogs = { species: 'dog' };

      it('applies to the related queries only', async () => {
        expect(ids(await Person.query().filters(dogs))).to.eql([1, 2, 3, 4]);

        const fetched = await Person.query().filters(dogs).findById(1).withGraphFetched('pets');
        expect(ids(fetched.pets)).to.eql([11, 13]);

        const [joined] = await Person.query()
          .filters(dogs)
          .where('nf_people.id', 1)
          .withGraphJoined('pets');
        expect(ids(joined.pets)).to.eql([11, 13]);

        const rows = await Person.query()
          .filters(dogs)
          .joinRelated('pets')
          .select('pets.id as petId');
        expect(rows.map((row) => row.petId).sort()).to.eql([11, 13, 14]);
      });

      it('applies to the reads and writes of upsertGraph()', async () => {
        await Person.query().filters({ species: 'cat' }).upsertGraph({ id: 1, pets: [] });

        // Only the cat was in the graph, so only it was deleted.
        expect(ids(await Pet.query())).to.eql([11, 13, 14]);
      });

      it('combines with the filters of the query', async () => {
        const alice = await Person.query()
          .filters({ tenant: 'acme', species: 'dog' })
          .findById(1)
          .withGraphFetched('pets');

        expect(ids(alice.pets)).to.eql([11]);
      });
    });

    describe('filters()', () => {
      it('in a modifier applies to that relation and below', async () => {
        const alice = await Person.query()
          .findById(1)
          .withGraphFetched('[pets(dogs), children]')
          .modifiers({ dogs: (query) => query.filters({ species: 'dog' }) });

        expect(ids(alice.pets)).to.eql([11, 13]);
        expect(ids(alice.children)).to.eql([2, 3]);
      });

      it('merges, and returns the filters without arguments', () => {
        const query = Person.query().filters(acme).filters({ species: 'dog' });

        expect(query.filters()).to.eql({ tenant: 'acme', species: 'dog' });
        expect(Person.query().filters()).to.eql({});
        expect(query.clone().filters()).to.eql({ tenant: 'acme', species: 'dog' });
      });

      it('throws for a filter that no model of the query declares', () => {
        expect(() => Person.query().filters({ tenat: 'acme' })).to.throwException((err) => {
          expect(err.message).to.equal(
            'no model class that Person reaches through its relations declares the filter "tenat" in its static filters',
          );
        });

        // Movie reaches no model with the filter.
        expect(() => Movie.query().filters(acme)).to.throwException(/"tenant"/);
        // A name of the Object prototype isn't a filter either.
        expect(() => Person.query().filters({ hasOwnProperty: 1 })).to.throwException(
          /"hasOwnProperty"/,
        );
      });

      it('throws for an undefined argument and for a value that is not an object', () => {
        expect(() => Person.query().filters({ tenant: undefined })).to.throwException(
          'undefined passed as the argument of the filter "tenant"',
        );
        expect(() => Person.query().filters('tenant')).to.throwException(
          'filters() takes an object of filter names and their arguments',
        );
      });
    });
  });
};
