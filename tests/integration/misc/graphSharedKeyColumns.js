const expect = require('expect.js');
const { Model } = require('../../../');

// The keys of the relations of a multi-tenant schema all share the `tenantId` column.
// upsertGraph() took such a key for filled when a relation of the model filled only that
// column, also when it's part of the id, which a graph doesn't write. The graphs must be
// written the same as without tenants.
const SCHEMAS = [
  { name: 'without tenants', hasTenants: false, idColumn: 'id' },
  { name: 'with the tenant in the ids', hasTenants: true, idColumn: ['tenantId', 'id'] },
  { name: 'with the tenant in the foreign keys only', hasTenants: true, idColumn: 'id' },
];

module.exports = (session) => {
  const { knex } = session;

  describe('upsertGraph() of relations whose keys share a column', () => {
    SCHEMAS.forEach(({ name, hasTenants, idColumn }) => {
      describe(name, () => {
        const keyOf = (column) => (hasTenants ? ['tenantId', column] : [column]);
        const row = (values) => (hasTenants ? { tenantId: 7, ...values } : values);

        class Studio extends Model {
          static tableName = 'sharedKeyStudios';
          static idColumn = idColumn;
        }

        class Movie extends Model {
          static tableName = 'sharedKeyMovies';
          static idColumn = idColumn;
          static relationMappings = () => {
            const movies = (column) => keyOf(column).map((it) => `sharedKeyMovies.${it}`);
            const studios = keyOf('id').map((it) => `sharedKeyStudios.${it}`);

            return {
              studio: {
                relation: Model.BelongsToOneRelation,
                modelClass: Studio,
                join: { from: movies('studioId'), to: studios },
              },
              // The movies of the same studio.
              siblings: {
                relation: Model.HasManyRelation,
                modelClass: Movie,
                join: { from: movies('studioId'), to: movies('studioId') },
              },
              prequel: {
                relation: Model.BelongsToOneRelation,
                modelClass: Movie,
                join: { from: movies('prequelId'), to: movies('id') },
              },
              sequels: {
                relation: Model.HasManyRelation,
                modelClass: Movie,
                join: { from: movies('id'), to: movies('prequelId') },
              },
            };
          };
        }

        async function dropTables() {
          await knex.schema.dropTableIfExists('sharedKeyMovies');
          await knex.schema.dropTableIfExists('sharedKeyStudios');
        }

        before(async () => {
          await dropTables();
          await knex.schema.createTable('sharedKeyStudios', (table) => {
            table.integer('tenantId');
            table.integer('id').primary();
            table.string('name');
          });
          await knex.schema.createTable('sharedKeyMovies', (table) => {
            table.integer('tenantId');
            table.integer('id').primary();
            table.integer('studioId');
            table.integer('prequelId');
          });
        });

        after(dropTables);

        beforeEach(async () => {
          await knex('sharedKeyMovies').delete();
          await knex('sharedKeyStudios').delete();
          await knex('sharedKeyStudios').insert({ tenantId: 7, id: 1, name: 'old' });
          await knex('sharedKeyMovies').insert([
            { tenantId: 7, id: 10, studioId: 1, prequelId: 12 },
            { tenantId: 7, id: 11, studioId: 1, prequelId: null },
            { tenantId: 7, id: 12, studioId: null, prequelId: null },
          ]);
        });

        const rows = async () =>
          (await knex('sharedKeyMovies').orderBy('id')).map((it) => [
            it.id,
            it.studioId,
            it.prequelId,
          ]);

        it('should give each place of a row the key of its new related row', async () => {
          const [, movie] = await Movie.query(knex).upsertGraph(
            [
              row({ id: 10, studio: row({ id: 3, name: 'new' }) }),
              row({ id: 12, sequels: [row({ id: 10, siblings: [row({ id: 11 })] })] }),
            ],
            { relate: true, insertMissing: true, noDelete: true },
          );

          expect(movie.sequels[0].studioId).to.equal(3);
          expect(movie.sequels[0].prequelId).to.equal(12);
          // Movie 11 stays among the siblings of movie 10, which has another studio now.
          expect(await rows()).to.eql([
            [10, 3, 12],
            [11, 3, null],
            [12, null, null],
          ]);
        });

        // When only the foreign keys have the tenant, movie 10 can get it from movie 12,
        // and that one from the studio, which waits for movie 10.
        if (!hasTenants || Array.isArray(idColumn)) {
          it('should insert a row that copies the key of a row above its owner', async () => {
            await Movie.query(knex).upsertGraph(
              row({
                '#id': 'a',
                id: 10,
                prequel: row({ id: 12, studio: row({ id: 3, name: '#ref{a.prequelId}' }) }),
              }),
              { relate: true, insertMissing: true, noDelete: true, allowRefs: true },
            );

            // The number of a text column: better-sqlite3 writes '12.0'.
            const { name } = await knex('sharedKeyStudios').where({ id: 3 }).first();
            expect(Number(name)).to.equal(12);
            expect(await rows()).to.eql([
              [10, 1, 12],
              [11, 1, null],
              [12, 3, null],
            ]);
          });
        }
      });
    });
  });
};
