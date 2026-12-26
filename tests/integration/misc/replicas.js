const expect = require('expect.js');
const { Model, withPrimary, transaction } = require('../../../');

// `Model.replicas()`: queries that only read run on a read replica, everything
// else on the primary. The replicas here are knex instances of their own on the
// same database, so the tests see which knex instance ran each query.
module.exports = (session) => {
  describe('replicas()', () => {
    const primary = session.knex;
    const isSqlite = session.isSqlite();
    let replica1;
    let replica2;

    class Pet extends Model {
      static tableName = 'rep_pet';
    }

    class Owner extends Model {
      static tableName = 'rep_owner';

      static relationMappings = () => ({
        pets: {
          relation: Model.HasManyRelation,
          modelClass: Pet,
          join: { from: 'rep_owner.id', to: 'rep_pet.ownerId' },
        },
      });
    }

    // The SQL cache keys by knex config: a replica gets cache entries of its own.
    class CachedOwner extends Owner {
      static useSqlCache = true;
    }

    let queries = [];
    const listen = (knex, name) => {
      // The bindings too: the query of `columnInfo()` binds the table name.
      const onQuery = (query) => queries.push(`${name} ${query.sql} ${query.bindings}`);
      knex.on('query', onQuery);
      return () => knex.off('query', onQuery);
    };
    const stopListening = [];

    // Where each query on the tables of these tests ran: P for the primary, R1
    // and R2 for the replicas. Leaves out the queries of transactions and the
    // query that finds the JSON functions of MariaDB.
    const ran = () =>
      queries.filter((sql) => sql.includes('rep_')).map((sql) => sql.slice(0, sql.indexOf(' ')));

    before(async () => {
      replica1 = require('knex')({ ...session.opt.knexConfig, pool: { min: 0, max: 2 } });
      replica2 = require('knex')({ ...session.opt.knexConfig, pool: { min: 0, max: 2 } });

      await primary.schema.dropTableIfExists('rep_pet');
      await primary.schema.dropTableIfExists('rep_owner');
      await primary.schema.createTable('rep_owner', (table) => {
        table.integer('id').primary();
        table.string('name');
      });
      await primary.schema.createTable('rep_pet', (table) => {
        table.integer('id').primary();
        table.integer('ownerId');
        table.string('name');
      });

      stopListening.push(listen(primary, 'P'), listen(replica1, 'R1'), listen(replica2, 'R2'));
    });

    beforeEach(async () => {
      Owner.knex(primary);
      Pet.knex(primary);
      Owner.replicas(replica1);
      Pet.replicas(replica1);

      await primary('rep_pet').delete();
      await primary('rep_owner').delete();
      await primary('rep_owner').insert([
        { id: 1, name: 'Ann' },
        { id: 2, name: 'Bob' },
      ]);
      await primary('rep_pet').insert([
        { id: 1, ownerId: 1, name: 'Rex' },
        { id: 2, ownerId: 2, name: 'Tom' },
      ]);

      queries = [];
    });

    after(async () => {
      stopListening.forEach((stop) => stop());
      Owner.replicas(null);
      Pet.replicas(null);

      await primary.schema.dropTableIfExists('rep_pet');
      await primary.schema.dropTableIfExists('rep_owner');
      await replica1.destroy();
      await replica2.destroy();
    });

    describe('reads', () => {
      it('runs a query that only reads on the replica', async () => {
        const owners = await Owner.query().orderBy('id');
        const owner = await Owner.query().findById(2);
        const count = await Owner.query().resultSize();

        expect(owners.map((it) => it.name)).to.eql(['Ann', 'Bob']);
        expect(owner.name).to.equal('Bob');
        expect(count).to.equal(2);
        expect(ran()).to.eql(['R1', 'R1', 'R1']);
      });

      it('runs the queries of withGraphFetched() and withGraphJoined() on the replica', async () => {
        const fetched = await Owner.query().withGraphFetched('pets').orderBy('id');
        expect(ran()).to.eql(['R1', 'R1']);

        // withGraphJoined() reads the columns of the tables first, once, from
        // the primary: a replica behind a migration would miss new columns.
        // MySQL and MariaDB read the INVISIBLE columns of each table too.
        queries = [];
        const joined = await Owner.query().withGraphJoined('pets').orderBy('rep_owner.id');
        expect(ran()).to.eql(session.isMySql() ? ['P', 'P', 'P', 'P', 'R1'] : ['P', 'P', 'R1']);

        queries = [];
        await Owner.query().withGraphJoined('pets');
        expect(ran()).to.eql(['R1']);

        expect(fetched[0].pets[0].name).to.equal('Rex');
        expect(joined[1].pets[0].name).to.equal('Tom');
      });

      it('runs both queries of page() on the replica', async () => {
        const page = await Owner.query().orderBy('id').page(0, 1);

        expect(page).to.eql({ results: [page.results[0]], total: 2 });
        expect(ran()).to.eql(['R1', 'R1']);
      });

      it('runs $relatedQuery(), fetchGraph() and stream() on the replica', async () => {
        const owner = await Owner.query().findById(1);
        const pets = await owner.$relatedQuery('pets');
        await Owner.fetchGraph([owner], 'pets');
        const streamed = [];

        for await (const it of Owner.query().orderBy('id').stream()) {
          streamed.push(it.name);
        }

        expect(pets[0].name).to.equal('Rex');
        expect(owner.pets[0].name).to.equal('Rex');
        expect(streamed).to.eql(['Ann', 'Bob']);
        expect(ran()).to.eql(['R1', 'R1', 'R1', 'R1']);
      });

      it('runs the reads of a class with the SQL cache on the replica', async () => {
        for (let i = 0; i < 3; ++i) {
          const owner = await CachedOwner.query().findById(1);
          expect(owner.name).to.equal('Ann');
        }

        await CachedOwner.query().findById(1).usePrimary();
        expect(ran()).to.eql(['R1', 'R1', 'R1', 'P']);
      });

      it('takes the replicas in turn', async () => {
        Owner.replicas([replica1, replica2]);

        for (let i = 0; i < 4; ++i) {
          await Owner.query().findById(1);
        }

        expect(ran()).to.eql(['R1', 'R2', 'R1', 'R2']);
      });

      it('runs the queries of a related class on its own replicas or its primary', async () => {
        Pet.replicas(null);

        const owners = await Owner.query().withGraphFetched('pets').orderBy('id');

        expect(owners[1].pets[0].name).to.equal('Tom');
        expect(ran()).to.eql(['R1', 'P']);
      });
    });

    describe('the primary', () => {
      it('runs the queries that write on the primary', async () => {
        await Owner.query().insert({ id: 3, name: 'Cid' });
        await Owner.query().findById(3).patch({ name: 'Cyd' });
        await Owner.relatedQuery('pets').for(3).relate(1);
        await Owner.relatedQuery('pets').for(3).unrelate().where('rep_pet.id', 1);
        await Owner.query().deleteById(3);

        expect(ran()).to.eql(['P', 'P', 'P', 'P', 'P']);
      });

      it('runs the queries that a write starts on the primary', async () => {
        const inserted = await Owner.query().insertAndFetch({ id: 3, name: 'Cid' });
        const patched = await Owner.query().patchAndFetchById(3, { name: 'Cyd' });

        expect(inserted.name).to.equal('Cid');
        expect(patched.name).to.equal('Cyd');
        expect(ran().every((it) => it === 'P')).to.be(true);
        // On postgres, the writes read their rows back with `returning *`.
        expect(ran()).to.have.length(session.isPostgres() ? 2 : 4);
      });

      it('runs the reads and writes of upsertGraph() and insertGraphAndFetch() on the primary', async () => {
        const upserted = await Owner.query().upsertGraph(
          {
            id: 1,
            name: 'Anne',
            pets: [
              { id: 1, name: 'Rexy' },
              { id: 3, name: 'Max' },
            ],
          },
          { insertMissing: true },
        );
        const fetched = await Owner.query().upsertGraphAndFetch({ id: 2, name: 'Bobby', pets: [] });
        const inserted = await Owner.query().insertGraphAndFetch({
          id: 3,
          name: 'Cid',
          pets: [{ id: 4, name: 'Fido' }],
        });

        expect(upserted.pets.map((it) => it.name)).to.eql(['Rexy', 'Max']);
        expect(fetched.pets).to.eql([]);
        expect(inserted.pets[0].name).to.equal('Fido');
        expect(ran().every((it) => it === 'P')).to.be(true);
        expect(ran().length).to.be.greaterThan(6);
      });

      if (!isSqlite) {
        it('runs a query that locks rows on the primary', async () => {
          await transaction(primary, async (trx) => {
            await Owner.query(trx).findById(1).forUpdate();
          });
          await Owner.query().findById(1).forUpdate();
          await Owner.query().findById(1).forShare();

          expect(ran()).to.eql(['P', 'P', 'P']);
        });

        it('runs a query on the primary when an onBuild() hook makes it lock rows', async () => {
          await Owner.query()
            .findById(1)
            .onBuild((builder) => builder.forUpdate());

          expect(ran()).to.eql(['P']);
        });
      }

      it('runs the queries of a transaction on the primary', async () => {
        await transaction(primary, async (trx) => {
          await Owner.query(trx).withGraphFetched('pets');
        });

        await transaction(Owner, async (BoundOwner) => {
          await BoundOwner.query().withGraphFetched('pets');
        });

        expect(ran()).to.eql(['P', 'P', 'P', 'P']);
      });

      it('runs the queries of a query with a knex instance of its own on it', async () => {
        await Owner.query(primary).findById(1);
        await Owner.query().knex(replica2).findById(1);

        expect(ran()).to.eql(['P', 'R2']);
      });

      it('runs the queries of a class bound with bindKnex() on its knex instance', async () => {
        const BoundOwner = Owner.bindKnex(primary);

        expect(BoundOwner.replicas()).to.eql([]);
        await BoundOwner.query().withGraphFetched('pets');
        expect(ran()).to.eql(['P', 'P']);
      });

      it('usePrimary() runs a query and the queries it starts on the primary', async () => {
        const owners = await Owner.query().usePrimary().withGraphFetched('pets').orderBy('id');
        const count = await Owner.query().usePrimary().resultSize();

        expect(owners[0].pets[0].name).to.equal('Rex');
        expect(count).to.equal(2);
        expect(ran()).to.eql(['P', 'P', 'P']);
      });

      it('withPrimary() runs the queries of a function on the primary', async () => {
        const result = await withPrimary(async () => {
          await Owner.query().insert({ id: 3, name: 'Cid' });
          const owner = await Owner.query().findById(3);
          const pets = await Promise.all([1, 2].map((id) => Pet.query().findById(id)));
          return [owner.name, pets.map((it) => it.name)];
        });

        expect(result).to.eql(['Cid', ['Rex', 'Tom']]);
        expect(ran()).to.eql(['P', 'P', 'P', 'P']);

        queries = [];
        await Owner.query().findById(3);
        expect(ran()).to.eql(['R1']);
      });

      it('withPrimary() runs a query that its function returns on the primary', async () => {
        const owner = await withPrimary(() => Owner.query().findById(2));

        expect(owner.name).to.equal('Bob');
        expect(ran()).to.eql(['P']);
      });
    });

    describe('Model.replicas()', () => {
      it('returns the replicas, which subclasses inherit', () => {
        class SubOwner extends Owner {}

        Owner.replicas([replica1, replica2]);
        expect(Owner.replicas()).to.eql([replica1, replica2]);
        expect(SubOwner.replicas()).to.eql([replica1, replica2]);
        expect(Object.isFrozen(Owner.replicas())).to.be(true);

        SubOwner.replicas(replica2);
        expect(SubOwner.replicas()).to.eql([replica2]);
        expect(Owner.replicas()).to.eql([replica1, replica2]);
      });

      it('leaves them out of a subclass with a knex instance of its own', async () => {
        // Like a class of another database: the replicas are of the database of
        // `Owner.knex()`.
        class OtherOwner extends Owner {}
        OtherOwner.knex(replica2);

        expect(OtherOwner.replicas()).to.eql([]);
        await OtherOwner.query().findById(1);
        expect(ran()).to.eql(['R2']);

        OtherOwner.replicas(replica1);
        expect(OtherOwner.replicas()).to.eql([replica1]);
        await OtherOwner.query().findById(1);
        expect(ran()).to.eql(['R2', 'R1']);
      });

      it('removes them with null or an empty array', async () => {
        Owner.replicas(null);
        expect(Owner.replicas()).to.eql([]);
        await Owner.query().findById(1);

        Owner.replicas(replica1);
        Owner.replicas([]);
        expect(Owner.replicas()).to.eql([]);
        await Owner.query().findById(1);

        expect(ran()).to.eql(['P', 'P']);
      });

      it('accepts only knex instances', async () => {
        expect(() => Owner.replicas({})).to.throwException((err) => {
          expect(err).to.be.a(TypeError);
          expect(err.message).to.equal(
            'replicas() expects a knex instance or an array of knex instances',
          );
        });

        expect(() => Owner.replicas([replica1, 'replica'])).to.throwException(/knex instance/);

        await transaction(primary, async (trx) => {
          expect(() => Owner.replicas(trx)).to.throwException(/a transaction can't be a replica/);
        });

        expect(Owner.replicas()).to.eql([replica1]);
      });

      it('withPrimary() needs a function', () => {
        expect(() => withPrimary()).to.throwException(/withPrimary\(\) expects a function to run/);
      });
    });
  });
};
