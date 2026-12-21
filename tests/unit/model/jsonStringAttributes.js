const { execFileSync } = require('node:child_process');
const path = require('node:path');
const expect = require('expect.js');

// Whether a class reads strings of its JSON attributes as strings depends on
// whether one of them has a schema that allows strings. Queries skip the check
// until a class with such an attribute has computed its JSON attributes or its
// schema, which is noted once for the process. Each case runs in a new process,
// as an earlier test's classes would have noted it already.
describe('JSON attributes that allow strings', () => {
  const root = path.join(__dirname, '..', '..', '..');

  function run(body) {
    const script = `
      const { Model } = require(${JSON.stringify(root)});
      const { readsJsonStrings } = require(${JSON.stringify(path.join(root, 'lib/model/modelJsonAttributes.js'))});
      const knex = require('knex')({ client: 'pg' });
      const schema = (type) => ({ type: 'object', properties: { id: { type: 'integer' }, data: { type } } });
      ${body}
    `;

    return JSON.parse(execFileSync(process.execPath, ['-e', script], { cwd: root }).toString());
  }

  it('should read strings for derived JSON attributes', () => {
    const result = run(`
      class Doc extends Model {
        static tableName = 'doc';
        static jsonSchema = schema(['object', 'string']);
      }
      class Plain extends Model {
        static tableName = 'plain';
        static jsonSchema = schema('object');
      }
      console.log(JSON.stringify([readsJsonStrings(Plain), readsJsonStrings(Doc), readsJsonStrings(Plain)]));
    `);

    expect(result).to.eql([false, true, false]);
  });

  it('should read strings for listed JSON attributes, whichever is computed first', () => {
    const result = run(`
      class Doc extends Model {
        static tableName = 'doc';
        static jsonAttributes = ['data'];
        static jsonSchema = schema('string');
      }
      Doc.getJsonSchema();
      console.log(JSON.stringify([readsJsonStrings(Doc)]));
    `);

    expect(result).to.eql([true]);
  });

  it('should read strings for a bound class whose parent has computed only its schema', () => {
    const result = run(`
      class Doc extends Model {
        static tableName = 'doc';
        static jsonAttributes = ['data'];
        static jsonSchema = schema(['object', 'string']);
      }
      Doc.getJsonSchema();
      console.log(JSON.stringify([readsJsonStrings(Doc.bindKnex(knex))]));
    `);

    expect(result).to.eql([true]);
  });

  it('should read strings for a bound class whose parent has computed only its JSON attributes', () => {
    const result = run(`
      class Doc extends Model {
        static tableName = 'doc';
        static jsonAttributes = ['data'];
        static get jsonSchema() {
          return schema(['object', 'string']);
        }
      }
      Doc.getJsonAttributes();
      console.log(JSON.stringify([readsJsonStrings(Doc.bindKnex(knex))]));
    `);

    expect(result).to.eql([true]);
  });

  it('should not read strings while no class has such an attribute', () => {
    const result = run(`
      class Doc extends Model {
        static tableName = 'doc';
        static jsonSchema = schema('object');
      }
      class Bare extends Model {
        static tableName = 'bare';
      }
      console.log(JSON.stringify([readsJsonStrings(Doc), readsJsonStrings(Doc.bindKnex(knex)), readsJsonStrings(Bare)]));
    `);

    expect(result).to.eql([false, false, false]);
  });
});
