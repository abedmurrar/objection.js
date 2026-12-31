const expect = require('expect.js');
const { Model } = require('../../../');

const OWNERS = 'ms_owners';
const PETS = 'ms_pets';

// Hundreds of ways to write one id, which a request can send. The database is asked
// which of them are equal, once for each, and not for each two of them.
module.exports = (session) => {
  const { knex } = session;

  class Pet extends Model {
    static tableName = PETS;
  }

  class Owner extends Model {
    static tableName = OWNERS;

    static relationMappings = {
      pets: {
        relation: Model.HasManyRelation,
        modelClass: Pet,
        join: { from: `${OWNERS}.id`, to: `${PETS}.ownerId` },
      },
    };
  }

  // The upper and lower case letters of 'abcdefghi' are the bits of `i`.
  const spelling = (i) =>
    [...'abcdefghi']
      .map((letter, bit) => ((i >> bit) & 1 ? letter.toUpperCase() : letter))
      .join('');
  const spellings = Array.from({ length: 400 }, (_, i) => spelling(i));
  // Of the default collations, only those of MySQL and MariaDB ignore the case.
  const ignoresCase = session.isMySql();

  async function countQueries(run) {
    let count = 0;
    const onQuery = () => {
      count += 1;
    };

    knex.on('query', onQuery);

    try {
      await run();
    } finally {
      knex.removeListener('query', onQuery);
    }

    return count;
  }

  describe('many spellings of one id', () => {
    before(async () => {
      await knex.schema.dropTableIfExists(PETS);
      await knex.schema.dropTableIfExists(OWNERS);
      await knex.schema.createTable(OWNERS, (table) => {
        table.string('id', 20).primary();
        table.string('name', 20);
      });
      await knex.schema.createTable(PETS, (table) => {
        table.increments('id');
        table.string('ownerId', 20);
      });
      await knex(OWNERS).insert([
        { id: spelling(5), name: 'Ann' },
        { id: 'other', name: 'Bob' },
      ]);
      await knex(PETS).insert([...spellings, 'OTHER', 'other'].map((ownerId) => ({ ownerId })));
    });

    after(async () => {
      await knex.schema.dropTableIfExists(PETS);
      await knex.schema.dropTableIfExists(OWNERS);
    });

    it('patchMany() should ask for each of them once', async () => {
      let error = null;
      const count = await countQueries(async () => {
        error = await Owner.query(knex)
          .patchMany(spellings.map((id) => ({ id, name: 'New' })))
          .then(
            () => null,
            (err) => err,
          );
      });

      expect(count).to.be.below(10);

      if (ignoresCase) {
        expect(error.message).to.contain('the rows at index 0 and 1 have the same id');
      } else {
        expect(error).to.equal(null);
      }

      expect((await knex(OWNERS).where('id', 'other').first()).name).to.equal('Bob');
    });

    it('withGraphFetched() should ask for each of them once', async () => {
      let owners;
      const count = await countQueries(async () => {
        owners = await Owner.query(knex).withGraphFetched('pets').orderBy('name');
      });

      expect(count).to.be.below(10);
      expect(owners.map((owner) => owner.pets.length).sort((a, b) => a - b)).to.eql(
        ignoresCase ? [2, 400] : [1, 1],
      );
    });
  });
};
