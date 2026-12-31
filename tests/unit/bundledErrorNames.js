const { execFileSync } = require('node:child_process');
const path = require('node:path');
const expect = require('expect.js');

// Loads objection as a bundler writes it into a file that already has classes with the
// names of the errors: `class ValidationError` becomes
// `const ValidationError = class ValidationError2`.
const LOAD_RENAMED = `
  const Module = require('node:module');
  const load = Module._extensions['.js'];
  let renamed = 0;

  Module._extensions['.js'] = (module, file) => {
    const compile = module._compile;

    module._compile = function (code, ...args) {
      const bundled = code.replace(/^class (\\w+Error) /gm, (_, name) => {
        ++renamed;
        return \`const \${name} = class \${name}2 \`;
      });

      return compile.call(this, bundled, ...args);
    };

    load(module, file);
  };

  const objection = require(${JSON.stringify(path.join(__dirname, '..', '..'))});
`;

function run(code) {
  return JSON.parse(
    execFileSync(process.execPath, ['-e', LOAD_RENAMED + code], { encoding: 'utf8' }),
  );
}

describe('the names of the errors in a bundle', () => {
  it('should be the names of the exported classes', () => {
    const names = run(`
      const { ValidationError, NotFoundError, Model } = objection;
      const nativeError = new Error('native');
      const errors = [new ValidationError({ message: 'a' }), new NotFoundError()];

      for (const [name, value] of Object.entries(objection)) {
        if (value.prototype instanceof objection.DBError || value === objection.DBError) {
          errors.push(new value({ nativeError }));
        }
      }

      class Person extends Model {
        static tableName = 'people';
        static jsonSchema = { type: 'object', required: ['name'] };
      }

      try {
        Person.fromJson({});
      } catch (err) {
        errors.push(err);
      }

      console.log(JSON.stringify({ renamed, names: errors.map((err) => err.name) }));
    `);

    // The classes of objection and of db-errors.
    expect(names.renamed).to.be.greaterThan(9);
    expect(names.names.sort()).to.eql([
      'CheckViolationError',
      'ConstraintViolationError',
      'DBError',
      'DataError',
      'ForeignKeyViolationError',
      'NotFoundError',
      'NotNullViolationError',
      'UniqueViolationError',
      'ValidationError',
      'ValidationError',
    ]);
  });

  it("should be the names of the app's own classes for errors that extend them", () => {
    const names = run(`
      class SeatTakenError extends objection.ValidationError {}
      console.log(JSON.stringify([new SeatTakenError({ message: 'a' }).name]));
    `);

    expect(names).to.eql(['SeatTakenError']);
  });
});
