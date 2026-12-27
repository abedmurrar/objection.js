const expect = require('expect.js');
const Knex = require('knex');
const { Model, ref } = require('../../../');

// The drivers of MySQL and MariaDB write the bindings into the SQL themselves.
// How a value has to be escaped depends on the connection: with the sql_mode
// NO_BACKSLASH_ESCAPES a backslash is a character like any other, and a
// character that the charset of the connection doesn't have can turn into a
// quote. Older versions of both drivers got it wrong, which made every value an
// SQL injection.
module.exports = (session) => {
  if (!session.isMySql()) {
    return;
  }

  describe('hostile values', () => {
    const SETUPS = {
      'on a connection with the defaults': {},
      'with the sql_mode NO_BACKSLASH_ESCAPES': { sqlMode: 'NO_BACKSLASH_ESCAPES' },
      'on a latin1 connection': { charset: 'latin1' },
      'on a latin1 connection with NO_BACKSLASH_ESCAPES': {
        sqlMode: 'NO_BACKSLASH_ESCAPES',
        charset: 'latin1',
      },
    };

    const VALUES = [
      "'",
      '\\',
      "\\'",
      "' or 1=1 -- ",
      "\\' or 1=1 -- ",
      '" or 1=1 -- ',
      // Their last byte is a quote and a backslash, all that is left of them
      // when a driver cuts each character to one byte.
      'ħ or 1=1 -- ',
      "Ŝ' or 1=1 -- ",
    ];

    // SQL when the value before it in the query ends the string too early or too
    // late.
    const FIND_ALL = ' or 1=1 -- ';
    const MAKE_ADMIN = ', role = 0x61646d696e -- ';

    const isAscii = (value) => [...value].every((it) => it.codePointAt(0) < 128);

    class Person extends Model {
      static tableName = 'hostile_value_people';
      static jsonAttributes = ['details'];

      static get relationMappings() {
        return {
          pets: {
            relation: Model.HasManyRelation,
            modelClass: Pet,
            join: { from: 'hostile_value_people.name', to: 'hostile_value_pets.ownerName' },
          },
        };
      }
    }

    class Pet extends Model {
      static tableName = 'hostile_value_pets';
    }

    before(async () => {
      await dropTables();
      await session.knex.schema.createTable('hostile_value_people', (table) => {
        table.integer('id').primary();
        table.string('name');
        table.string('note');
        table.string('role');
        table.json('details');
      });
      await session.knex.schema.createTable('hostile_value_pets', (table) => {
        table.integer('id').primary();
        table.string('ownerName');
      });
    });

    after(dropTables);

    async function dropTables() {
      await session.knex.schema.dropTableIfExists('hostile_value_pets');
      await session.knex.schema.dropTableIfExists('hostile_value_people');
    }

    for (const [name, { sqlMode = '', charset }] of Object.entries(SETUPS)) {
      describe(name, () => {
        let knex;

        before(() => {
          const config = session.opt.knexConfig;
          knex = Knex({
            ...config,
            connection: { ...config.connection, ...(charset && { charset }) },
            pool: {
              min: 0,
              max: 2,
              afterCreate: (connection, done) => {
                connection.query(`set session sql_mode = '${sqlMode}'`, (err) =>
                  done(err, connection),
                );
              },
            },
          });
        });

        after(() => knex.destroy());

        beforeEach(async () => {
          await session.knex('hostile_value_pets').delete();
          await session.knex('hostile_value_people').delete();
          await session.knex('hostile_value_people').insert([
            { id: 1, name: 'secret', role: 'admin', details: '{"a":"secret"}' },
            { id: 2, name: 'other', role: 'user', details: '{"a":"other"}' },
          ]);
          await session.knex('hostile_value_pets').insert({ id: 1, ownerName: 'secret' });
        });

        const idsOf = async (query) => (await query).map((it) => it.id);

        // Without it, the tests below could pass on a connection like any other.
        it('should be set up', async () => {
          const row = await knex.first(
            knex.raw('@@sql_mode as sqlMode'),
            knex.raw('@@character_set_client as charset'),
          );

          expect(row.sqlMode).to.equal(sqlMode);
          expect(row.charset).to.equal(charset ?? 'utf8mb4');
        });

        for (const value of VALUES) {
          describe(JSON.stringify(value), () => {
            it('should find nothing', async () => {
              const people = () => Person.query(knex);

              expect(await idsOf(people().where('name', value))).to.eql([]);
              expect(await idsOf(people().where({ name: value, note: FIND_ALL }))).to.eql([]);
              expect(await idsOf(people().whereIn('name', [value, FIND_ALL]))).to.eql([]);
              expect(
                await idsOf(people().whereRaw('name = ? and note = ?', [value, FIND_ALL])),
              ).to.eql([]);
              expect(await idsOf(people().where(ref('details:a').castText(), value))).to.eql([]);

              const withKey = await people().select(ref(`details:[x${value}]`).as('found'));
              expect(withKey.map((it) => it.found)).to.eql([null, null]);
            });

            it('should be written as it is, to its row only', async () => {
              const row = (id) => ({ id, name: value, note: MAKE_ADMIN, role: 'user' });

              await Person.query(knex).insert(row(10));
              await Person.query(knex).insert([row(11), row(12)]);
              await Person.query(knex).findById(2).patch({ name: value, note: MAKE_ADMIN });

              const people = await session.knex('hostile_value_people').orderBy('id');
              expect(people.map((it) => [it.id, it.role])).to.eql([
                [1, 'admin'],
                [2, 'user'],
                [10, 'user'],
                [11, 'user'],
                [12, 'user'],
              ]);
              expect(people[0].name).to.equal('secret');

              // latin1 doesn't have the others.
              if (!charset || isAscii(value)) {
                expect(people.slice(1).map((it) => it.name)).to.eql([value, value, value, value]);
              }
            });

            it('should relate only its own rows', async () => {
              await Person.query(knex).insertGraph({
                id: 10,
                name: value,
                note: MAKE_ADMIN,
                pets: [{ id: 10 }],
              });

              const person = await Person.query(knex).findById(10).withGraphFetched('pets');
              expect(person.pets.map((it) => it.id)).to.eql([10]);

              const names = await session.knex('hostile_value_pets').orderBy('id');
              expect({ ...names[0] }).to.eql({ id: 1, ownerName: 'secret' });
            });
          });
        }
      });
    }
  });
};
