const expect = require('expect.js');
const fc = require('fast-check');
const { Model, ref, val } = require('../../../');

// A patch of JSON fields, like `patch({ 'data:a.b': value })`, must store what
// the same writes give in JavaScript, for random JSON, fields and values, also
// for the values of another column.
//
// JSON_PATCH_FUZZ_RUNS sets the number of random patches (300 by default), and
// JSON_PATCH_FUZZ_SEED the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.JSON_PATCH_FUZZ_SEED || 2525);
const RUNS = Number(process.env.JSON_PATCH_FUZZ_RUNS || 300);

const KEYS = [
  'a',
  'b',
  'A',
  'a.b',
  'a"b',
  "it's",
  'a\\b',
  'a[0]',
  ' ',
  'é',
  '😀',
  '$',
  '?',
  ':x',
  '0',
];
const STRINGS = [
  '',
  'a',
  'A',
  'a ',
  '1',
  'true',
  'null',
  '{}',
  '"',
  'a"b',
  'a\\b',
  "it's",
  'é',
  '😀',
  '\n',
  '?',
];

const isArray = Array.isArray;
const isObject = (value) => typeof value === 'object' && value !== null && !isArray(value);
const copy = (value) => JSON.parse(JSON.stringify(value));

// The paths of the values in a JSON value, itself included.
function pathsOf(value, path = []) {
  const entries =
    typeof value === 'object' && value !== null
      ? isArray(value)
        ? value.map((item, index) => [index, item])
        : Object.entries(value)
      : [];
  return [[], ...entries.flatMap(([key, item]) => pathsOf(item).map((it) => [key, ...it]))].map(
    (it) => [...path, ...it],
  );
}

const valueAt = (value, path) => path.reduce((it, key) => it[key], value);

// The field expression of a path, like `doc:["a.b"][0]`.
function fieldOf(column, path) {
  const steps = path.map((key) =>
    typeof key === 'number' ? `[${key}]` : key.includes('"') ? `['${key}']` : `["${key}"]`,
  );
  return path.length === 0 ? column : `${column}:${steps.join('')}`;
}

module.exports = (session) => {
  describe('patches of random JSON fields', function () {
    this.timeout(300000);

    const { knex } = session;

    class Doc extends Model {
      static tableName = 'jfp_docs';
    }

    const BoundDoc = Doc.bindKnex(knex);

    before(async () => {
      await knex.schema.dropTableIfExists('jfp_docs');
      await knex.schema.createTable('jfp_docs', (table) => {
        table.integer('id').primary();
        table.jsonb('doc');
        table.jsonb('other');
      });
      await knex('jfp_docs').insert({ id: 1 });
    });

    after(() => knex.schema.dropTableIfExists('jfp_docs'));

    const scalar = fc.oneof(
      fc.constantFrom(null, true, false, 0, 1, -1, 1.5, 0.1, 1e21, 123456789012),
      fc.constantFrom(...STRINGS),
    );
    const { json } = fc.letrec((tie) => ({
      json: fc.oneof(
        { maxDepth: 3, depthSize: 'small' },
        scalar,
        fc.array(tie('json'), { maxLength: 3 }),
        fc.dictionary(fc.constantFrom(...KEYS), tie('json'), {
          maxKeys: 3,
          noNullPrototype: true,
        }),
      ),
    }));

    // Where a written value comes from.
    const SOURCES = ['value', 'val', 'column', 'column as JSON', 'field', 'field as JSON'];

    const patch = fc.record({
      doc: fc.option(
        json.filter((it) => isArray(it) || isObject(it)),
        { nil: null },
      ),
      other: json,
      method: fc.constantFrom('patch', '$query', 'merge'),
      writes: fc.array(
        fc.record({
          source: fc.constantFrom('value', ...SOURCES),
          value: json,
          container: fc.nat(20),
          key: fc.nat(20),
          from: fc.nat(20),
        }),
        { minLength: 1, maxLength: 3 },
      ),
    });

    // The values to patch, and the JSON that they give. The objects and arrays
    // on the way to a field exist, and an index is at most the array's length.
    const plan = ({ doc, other, method, writes }) => {
      // Alone, a column is ambiguous in a merge on postgres.
      const otherColumn = method === 'merge' ? 'jfp_docs.other' : 'other';
      const values = {};
      const paths = [];
      let result = doc === null ? null : copy(doc);

      for (const { source, value, container, key, from } of writes) {
        const start = doc ?? (paths.length > 0 ? copy(result) : key % 2 ? {} : []);
        const containers = pathsOf(start).filter((it) => {
          const found = valueAt(start, it);
          return isArray(found) || isObject(found);
        });
        const parentPath = doc === null ? [] : containers[container % containers.length];
        const parent = valueAt(start, parentPath);
        const last = isArray(parent) ? key % (parent.length + 1) : KEYS[key % KEYS.length];
        const path = [...parentPath, last];
        const isPart = (it) => path.every((step, i) => i >= it.length || step === it[i]);

        // Two writes to one value, or into a written value, depend on their order.
        if (paths.some(isPart)) {
          continue;
        }

        const otherPaths = pathsOf(other);
        const fromPath = otherPaths[from % otherPaths.length];
        const isField = source.startsWith('field') && fromPath.length > 0;
        const reference = ref(isField ? fieldOf(otherColumn, fromPath) : otherColumn);
        const written = source.startsWith('val')
          ? value
          : isField
            ? valueAt(other, fromPath)
            : other;

        paths.push(path);
        values[fieldOf('doc', path)] =
          source === 'value'
            ? value
            : source === 'val'
              ? val(value).castJson()
              : session.isSqlite() && !isField
                ? // The JSON of a whole column is a text on SQLite.
                  reference.castTo('json')
                : source.endsWith('as JSON')
                  ? reference.castJson()
                  : reference;
        result ??= typeof last === 'number' ? [] : {};
        valueAt(result, parentPath)[last] = copy(written);
      }

      return { values, result };
    };

    const run = async (it) => {
      const { values, result } = plan(it);
      await knex('jfp_docs')
        .where('id', 1)
        .update({
          doc: it.doc === null ? null : JSON.stringify(it.doc),
          other: JSON.stringify(it.other),
        });

      if (it.method === 'patch') {
        await BoundDoc.query().where('id', 1).patch(values);
      } else if (it.method === '$query') {
        await BoundDoc.fromJson({ id: 1 }).$query().patch(values);
      } else {
        await BoundDoc.query().insert({ id: 1 }).onConflict('id').merge(values);
      }

      const [{ doc }] = await knex('jfp_docs').select('doc');
      return { stored: typeof doc === 'string' ? JSON.parse(doc) : doc, result, values };
    };

    it('should store what the writes give in JavaScript', async () => {
      await fc.assert(
        fc.asyncProperty(patch, async (it) => {
          const { stored, result } = await run(it);
          expect(stored).to.eql(result);
        }),
        { seed: SEED, numRuns: RUNS },
      );
    });
  });
};
