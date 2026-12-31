const expect = require('expect.js');
const { Model } = require('../../../');

// The JSON of a request can have a `toJSON` key. `JSON.stringify()` calls that method of
// a model, which calls `$formatJson()`, where columns are hidden.
describe('a toJSON key in the JSON of a model', () => {
  class Person extends Model {
    static tableName = 'people';

    $formatJson(json) {
      json = super.$formatJson(json);
      delete json.passwordHash;
      return json;
    }
  }

  const body = () => JSON.parse('{ "name": "Ada", "toJSON": 1 }');

  for (const [name, create] of Object.entries({
    'fromJson()': (json) => Person.fromJson(json),
    'fromJson() without validation': (json) => Person.fromJson(json, { skipValidation: true }),
    'fromJson() with patch': (json) => Person.fromJson(json, { patch: true }),
    '$setJson()': (json) => new Person().$setJson(json),
    '$set()': (json) => new Person().$set(json),
  })) {
    it(`${name} should leave it out`, () => {
      const person = create(body());
      person.passwordHash = 'hash';

      expect(JSON.parse(JSON.stringify({ person }))).to.eql({ person: { name: 'Ada' } });
      expect(person.$toDatabaseJson()).to.eql({ name: 'Ada', passwordHash: 'hash' });
    });
  }
});
