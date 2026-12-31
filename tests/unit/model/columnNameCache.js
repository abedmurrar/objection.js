const expect = require('expect.js');
const { Model } = require('../../../');

// The keys of a patch from a request get to these methods, so they can't all be kept.
describe('the names that a model class converts', () => {
  class Person extends Model {
    static tableName = 'people';
    static columnNameMappers = {
      parse: (json) => Object.fromEntries(Object.entries(json).map(([k, v]) => [`p_${k}`, v])),
      format: (json) => Object.fromEntries(Object.entries(json).map(([k, v]) => [k.slice(2), v])),
    };
  }

  it('should be right after thousands of others, and not all be kept', () => {
    for (let i = 0; i < 12_000; ++i) {
      Person.columnNameToPropertyName(`c${i}`);
      Person.propertyNameToColumnName(`p_c${i}`);
    }

    expect(Person.columnNameToPropertyName('c1')).to.equal('p_c1');
    expect(Person.columnNameToPropertyName('c11999')).to.equal('p_c11999');
    expect(Person.propertyNameToColumnName('p_c11999')).to.equal('c11999');
    expect(Person.$$colToProp.size).to.equal(10_000);
    expect(Person.$$propToCol.size).to.equal(10_000);
  });
});
