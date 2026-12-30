const fc = require('fast-check');
const expect = require('expect.js');
const { Model } = require('../../../');

// Relations by text keys that the database takes as equal although they aren't
// the same text. The default collations of MySQL and MariaDB ignore the case and
// accents, and some ignore spaces at the end, also in a foreign key. The related
// rows that `withGraphFetched()` assigns to each model must be those of the join
// of `withGraphJoined()`.
//
// TEXT_KEYS_FUZZ_RUNS sets the number of runs (40 by default), and
// TEXT_KEYS_FUZZ_SEED the seed.
const RUNS = Number(process.env.TEXT_KEYS_FUZZ_RUNS || 40);
const SEED = Number(process.env.TEXT_KEYS_FUZZ_SEED || 5151);

const key = fc.constantFrom(
  'a',
  'A',
  'á',
  'a ',
  'b',
  'B',
  'ss',
  'ß',
  '1',
  '01',
  'null',
  'NULL',
  'a,b',
  'A ,B',
  null,
);
const rows = (props) =>
  fc
    .array(fc.record(props), { maxLength: 6 })
    .map((rows) => rows.map((row, i) => ({ id: i + 1, ...row })));

const dataArb = fc.record({
  people: rows({ code: key, region: key, bossCode: key }),
  pets: rows({ ownerCode: key, ownerRegion: key }),
  movies: rows({ code: key }),
  casts: rows({ personCode: key, movieCode: key }),
});

module.exports = (session) => {
  describe('random text keys', function () {
    this.timeout(120000);

    const { knex } = session;
    const tables = { people: 'tkPeople', pets: 'tkPets', movies: 'tkMovies', casts: 'tkCasts' };

    class Pet extends Model {
      static tableName = tables.pets;
    }

    class Movie extends Model {
      static tableName = tables.movies;
    }

    class Person extends Model {
      static tableName = tables.people;

      static relationMappings = () => ({
        boss: {
          relation: Model.BelongsToOneRelation,
          modelClass: Person,
          join: { from: 'tkPeople.bossCode', to: 'tkPeople.code' },
        },
        pets: {
          relation: Model.HasManyRelation,
          modelClass: Pet,
          join: { from: 'tkPeople.code', to: 'tkPets.ownerCode' },
        },
        petsOfRegion: {
          relation: Model.HasManyRelation,
          modelClass: Pet,
          join: {
            from: ['tkPeople.code', 'tkPeople.region'],
            to: ['tkPets.ownerCode', 'tkPets.ownerRegion'],
          },
        },
        movies: {
          relation: Model.ManyToManyRelation,
          modelClass: Movie,
          join: {
            from: 'tkPeople.code',
            through: { from: 'tkCasts.personCode', to: 'tkCasts.movieCode' },
            to: 'tkMovies.code',
          },
        },
      });
    }

    const dropTables = async () => {
      for (const table of Object.values(tables)) {
        await knex.schema.dropTableIfExists(table);
      }
    };

    before(async () => {
      await dropTables();

      // PostgreSQL and SQLite compare text as it is unless they are told not to.
      if (session.isPostgres()) {
        await knex.raw('create extension if not exists citext');
      }

      const text = (table, name) => {
        if (session.isPostgres()) {
          table.specificType(name, 'citext');
        } else if (session.isSqlite()) {
          table.specificType(name, 'varchar(10) collate nocase');
        } else {
          table.string(name, 10);
        }
      };

      await knex.schema.createTable(tables.people, (table) => {
        table.integer('id').primary();
        text(table, 'code');
        text(table, 'region');
        text(table, 'bossCode');
      });
      await knex.schema.createTable(tables.pets, (table) => {
        table.integer('id').primary();
        text(table, 'ownerCode');
        text(table, 'ownerRegion');
      });
      await knex.schema.createTable(tables.movies, (table) => {
        table.integer('id').primary();
        text(table, 'code');
      });
      await knex.schema.createTable(tables.casts, (table) => {
        table.integer('id').primary();
        text(table, 'personCode');
        text(table, 'movieCode');
      });
    });

    after(dropTables);

    // The ids of the related rows of each person. A person can have several
    // bosses, of which a to-one relation has any one.
    const relatedIds = (people, relation) =>
      people.map((person) => ({
        id: person.id,
        related: [person[relation] ?? []]
          .flat()
          .map((it) => it.id)
          .sort((a, b) => a - b),
      }));

    for (const relation of ['boss', 'pets', 'petsOfRegion', 'movies']) {
      it(`withGraphFetched('${relation}') loads what a join finds`, () =>
        fc.assert(
          fc.asyncProperty(dataArb, async (data) => {
            for (const [name, table] of Object.entries(tables)) {
              await knex(table).delete();

              if (data[name].length !== 0) {
                await knex(table).insert(data[name]);
              }
            }

            const query = () => Person.query(knex).orderBy('tkPeople.id');
            const fetched = relatedIds(await query().withGraphFetched(relation), relation);
            const joined = await query()
              .joinRelated(relation, { alias: 'related' })
              .distinct('tkPeople.id', 'related.id as relatedId')
              .orderBy('related.id');

            for (const { id, related } of fetched) {
              const wanted = joined.filter((row) => row.id === id).map((row) => row.relatedId);

              if (relation === 'boss') {
                expect(related.length).to.equal(Math.min(wanted.length, 1));
                expect(related.every((id) => wanted.includes(id))).to.equal(true);
              } else {
                expect([...new Set(related)]).to.eql(wanted);
              }
            }
          }),
          { numRuns: RUNS, seed: SEED },
        ));
    }
  });
};
