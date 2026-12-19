const expect = require('expect.js');
const { Model, ValidationError } = require('../../../');

// A `#ref` puts its model in the relation it's in, and a root of a graph isn't
// in one. It failed with a TypeError. From ditojs/objection 6fac6dda.
module.exports = (session) => {
  describe('#ref at the root of a graph', () => {
    const knex = session.knex;
    let Person;

    before(async () => {
      await knex.schema.dropTableIfExists('root_ref_person');
      await knex.schema.createTable('root_ref_person', (table) => {
        table.increments('id').primary();
        table.string('name');
      });

      Person = class Person extends Model {
        static tableName = 'root_ref_person';
      };

      Person.knex(knex);
    });

    after(() => knex.schema.dropTableIfExists('root_ref_person'));

    for (const [method, options] of [
      ['insertGraph', { allowRefs: true }],
      ['upsertGraph', { allowRefs: true, insertMissing: true }],
    ]) {
      it(`${method}() should throw an InvalidGraph error`, async () => {
        const err = await Person.query()
          [method]([{ '#id': 'jennifer', name: 'Jennifer' }, { '#ref': 'jennifer' }], options)
          .catch((err) => err);

        expect(err).to.be.a(ValidationError);
        expect(err.type).to.equal('InvalidGraph');
        expect(err.message).to.equal(
          'the reference to "jennifer" at the root of the graph has no relation to place its model in',
        );
        expect(await knex('root_ref_person')).to.eql([]);
      });
    }
  });
};
