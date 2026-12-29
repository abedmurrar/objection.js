const Knex = require('knex');
const expect = require('expect.js');
const { Model, knexSnakeCaseMappers, ref } = require('../../../');

// With knexSnakeCaseMappers(), knex converts the names of tables and columns.
// The keys inside a JSON column aren't names, so they stay as they are written.
// Each row has both spellings of its keys, with different values.
module.exports = (session) => {
  describe('JSON fields with knexSnakeCaseMappers()', () => {
    const table = 'mapped_json_person';
    let knex;

    class Person extends Model {
      static tableName = 'mappedJsonPerson';
      static jsonAttributes = ['contactInfo'];
    }

    const contactOf = (name) => ({
      phoneNumber: `${name} camel`,
      phone_number: `${name} snake`,
      homeAddress: { streetName: `${name} street`, street_name: `${name} other street` },
    });

    before(async () => {
      knex = Knex({ ...session.opt.knexConfig, ...knexSnakeCaseMappers() });

      await session.knex.schema.dropTableIfExists(table);
      await session.knex.schema.createTable(table, (builder) => {
        builder.increments('id').primary();
        builder.string('first_name');
        builder.jsonb('contact_info');
      });
    });

    after(async () => {
      await session.knex.schema.dropTableIfExists(table);
      await knex.destroy();
    });

    beforeEach(async () => {
      await session.knex(table).delete();
      await Person.query(knex).insert({ id: 1, firstName: 'Ada', contactInfo: contactOf('a') });
      await Person.query(knex).insert({ id: 2, firstName: 'Lia', contactInfo: contactOf('b') });
    });

    // The column as the database has it, without the mappers.
    const storedContact = async (id) => {
      const { contact_info: value } = await session.knex(table).where({ id }).first();
      return typeof value === 'string' ? JSON.parse(value) : value;
    };

    it('should keep the keys of an inserted value', async () => {
      expect(await storedContact(1)).to.eql(contactOf('a'));
      expect((await Person.query(knex).findById(1)).contactInfo).to.eql(contactOf('a'));
    });

    it('should read the key that ref() names', async () => {
      const rows = await Person.query(knex)
        .select(
          'firstName',
          ref('contactInfo:phoneNumber').castText().as('camelKey'),
          ref('contactInfo:phone_number').castText().as('snakeKey'),
          ref('mappedJsonPerson.contactInfo:homeAddress.streetName').castText().as('streetName'),
        )
        .where(ref('contactInfo:phoneNumber').castText(), 'b camel')
        .orderBy(ref('contactInfo:homeAddress.streetName').castText());

      expect(rows.map((row) => row.toJSON())).to.eql([
        { firstName: 'Lia', camelKey: 'b camel', snakeKey: 'b snake', streetName: 'b street' },
      ]);
    });

    it('should patch the key that a field expression names', async () => {
      await Person.query(knex)
        .patch({ 'contactInfo:phoneNumber': 'new', 'contactInfo:homeAddress.streetName': 'road' })
        .where('firstName', 'Ada');

      const { homeAddress, ...rest } = contactOf('a');
      expect(await storedContact(1)).to.eql({
        ...rest,
        phoneNumber: 'new',
        homeAddress: { ...homeAddress, streetName: 'road' },
      });
      expect(await storedContact(2)).to.eql(contactOf('b'));
    });

    it('should look for the keys that the whereJson* methods name', async () => {
      const idsOf = async (query) => (await query.orderBy('id')).map((row) => row.id);
      await Person.query(knex).insert({ id: 3, contactInfo: { phone_number: 'b camel' } });

      expect(
        await idsOf(
          Person.query(knex).whereJsonSupersetOf('contactInfo', { phoneNumber: 'b camel' }),
        ),
      ).to.eql([2]);
      expect(await idsOf(Person.query(knex).whereJsonHasAny('contactInfo', 'phoneNumber'))).to.eql([
        1, 2,
      ]);
      expect(
        await idsOf(
          Person.query(knex).whereJsonHasAll('mappedJsonPerson.contactInfo:homeAddress', [
            'streetName',
            'street_name',
          ]),
        ),
      ).to.eql([1, 2]);
      expect(await idsOf(Person.query(knex).whereJsonNotObject('contactInfo:phoneNumber'))).to.eql([
        1, 2, 3,
      ]);

      // SQLite takes no column on the right.
      if (!session.isSqlite()) {
        expect(
          await idsOf(
            Person.query(knex)
              .whereJsonSubsetOf('contactInfo:homeAddress', 'contactInfo:homeAddress')
              .orWhereJsonSupersetOf('contactInfo', { phone_number: 'b camel' }),
          ),
        ).to.eql([1, 2, 3]);
      }
    });
  });
};
