const expect = require('expect.js');
const fc = require('fast-check');
const { Model } = require('../../../');

// Random `whereJson*` filters must find the rows that a model of them in
// JavaScript finds: the rules of postgres' `@>`, `<@`, `?|` and `?&`, and on
// MySQL and MariaDB the rules of `JSON_CONTAINS()` below the top level, and of
// their JSON paths.
//
// JSON_FUZZ_RUNS sets the number of random filters (400 by default), and
// JSON_FUZZ_SEED the seed. A failure prints the seed and the smallest case.
const SEED = Number(process.env.JSON_FUZZ_SEED || 2323);
const RUNS = Number(process.env.JSON_FUZZ_RUNS || 400);

const KEYS = ['a', 'b', 'c', 'A', 'a.b', 'a"b', "it's", 'a\\b', '', ' ', 'é'];
const STRINGS = [
  '',
  'a',
  'b',
  'A',
  'a ',
  '1',
  'true',
  'null',
  'a"b',
  'a\\b',
  "it's",
  'é',
  '😀',
  '\n',
];

// The path of each field expression.
const FIELDS = {
  '': [],
  ':a': ['a'],
  ':b': ['b'],
  ':a.b': ['a', 'b'],
  ':[a.b]': ['a.b'],
  ':[0]': [0],
  ':[1]': [1],
  ':a[1]': ['a', 1],
  ':b[1].a': ['b', 1, 'a'],
};

const isArray = Array.isArray;
const isObject = (value) => typeof value === 'object' && value !== null && !isArray(value);
const isScalar = (value) => typeof value !== 'object' || value === null;
const has = (object, key) => Object.hasOwn(object, key);

// The value of a field, undefined when it's missing. In the paths of MySQL and
// MariaDB, a value that is not an array is its own item 0.
function fieldOf(doc, path, wrapsItems) {
  return path.reduce((value, step) => {
    if (wrapsItems && step === 0 && !isArray(value)) {
      return value;
    }

    const isContainer = typeof step === 'number' ? isArray(value) : isObject(value);
    return isContainer && has(value, step) ? value[step] : undefined;
  }, doc);
}

// postgres' `target @> candidate`.
function contains(target, candidate, isTop = true) {
  if (isObject(candidate)) {
    return (
      isObject(target) &&
      Object.keys(candidate).every(
        (key) => has(target, key) && contains(target[key], candidate[key], false),
      )
    );
  } else if (isArray(candidate)) {
    return (
      isArray(target) && candidate.every((item) => target.some((it) => contains(it, item, false)))
    );
  }

  // Only at the top, an array contains a scalar that it has.
  return target === candidate || (isTop && isArray(target) && target.includes(candidate));
}

// `JSON_CONTAINS(target, candidate)`: a value that is not an array is contained
// in an array when an item contains it, at any level.
function mysqlContains(target, candidate) {
  if (isArray(target)) {
    return (isArray(candidate) ? candidate : [candidate]).every((item) =>
      target.some((it) => (!isArray(item) || isArray(it)) && mysqlContains(it, item)),
    );
  } else if (isObject(target)) {
    return (
      isObject(candidate) &&
      Object.keys(candidate).every(
        (key) => has(target, key) && mysqlContains(target[key], candidate[key]),
      )
    );
  }

  return target === candidate;
}

// MariaDB looks for each item of an array in the whole target, so `[[1]]` is
// contained in `[1]`.
function mariaDbContains(target, candidate) {
  if (isArray(target)) {
    return isArray(candidate)
      ? candidate.every((item) => mariaDbContains(target, item))
      : target.some((it) => mariaDbContains(it, candidate));
  } else if (isObject(target)) {
    return (
      isObject(candidate) &&
      Object.keys(candidate).every(
        (key) => has(target, key) && mariaDbContains(target[key], candidate[key]),
      )
    );
  }

  return target === candidate;
}

// Whether `value` has the key: of an object, a string of an array, or itself.
function hasKey(value, key) {
  if (isObject(value)) {
    return has(value, key);
  }

  return isArray(value) ? value.includes(key) : value === key;
}

// On MariaDB, also a string of an array in the array.
function mariaDbHasKey(value, key) {
  return isArray(value) ? mariaDbContains(value, key) : hasKey(value, key);
}

module.exports = (session) => {
  describe('whereJson* methods with random JSON', function () {
    this.timeout(300000);

    const { knex } = session;
    const isSqlite = session.isSqlite();

    class Doc extends Model {
      static tableName = 'jff_docs';
    }

    const BoundDoc = Doc.bindKnex(knex);

    // With mysql2, a MariaDB server is only known after the first query.
    const containsFor = (target, candidate) => {
      if (!session.isMySql()) {
        return contains(target, candidate);
      }

      const jsonContains = session.isMariaDb() ? mariaDbContains : mysqlContains;
      return jsonContains(target, candidate) && (!isObject(candidate) || isObject(target));
    };
    const hasKeyFor = (value, key) =>
      session.isMariaDb() ? mariaDbHasKey(value, key) : hasKey(value, key);

    // SQL's three values: null when a side is missing.
    const compare = (target, candidate) =>
      target === undefined || candidate === undefined ? null : containsFor(target, candidate);
    const not = (value) => (value === null ? null : !value);

    // What each method finds, of the values of the field and of the argument.
    const METHODS = {
      whereJsonSupersetOf: compare,
      whereJsonNotSupersetOf: (left, right) => not(compare(left, right)),
      whereJsonSubsetOf: (left, right) => compare(right, left),
      whereJsonNotSubsetOf: (left, right) => not(compare(right, left)),
    };
    const KEY_METHODS = {
      whereJsonHasAny: (left, keys) => keys.some((key) => hasKeyFor(left, key)),
      whereJsonHasAll: (left, keys) =>
        left !== undefined && keys.every((key) => hasKeyFor(left, key)),
    };
    const TYPE_METHODS = {
      whereJsonIsArray: isArray,
      whereJsonNotArray: (left) => !isArray(left),
      whereJsonIsObject: isObject,
      whereJsonNotObject: (left) => !isObject(left),
    };

    const scalar = fc.oneof(
      fc.constantFrom(null, true, false, 0, 1, 2, -1, 1.5, 0.1, 1e21),
      fc.constantFrom(...STRINGS),
    );
    const { json } = fc.letrec((tie) => ({
      json: fc.oneof(
        { maxDepth: 3, depthSize: 'small' },
        scalar,
        fc.array(tie('json'), { maxLength: 3 }),
        fc.dictionary(fc.constantFrom('a', 'b', ...KEYS), tie('json'), {
          maxKeys: 3,
          noNullPrototype: true,
        }),
      ),
    }));

    // The first two rows have no JSON in one of the columns.
    const docs = fc
      .sample(fc.tuple(json, json), { numRuns: 200, seed: SEED })
      .map(([doc, other], index) => ({
        id: index + 1,
        doc: index === 0 ? undefined : doc,
        other: index === 1 ? undefined : other,
      }));

    // The arrays and objects in the rows, and parts of them, so that the
    // filters find some rows.
    const containers = [];
    const collect = (value) => {
      if (!isScalar(value)) {
        containers.push(value);
        Object.values(value).forEach(collect);
      }
    };
    docs.forEach(({ doc }) => collect(doc ?? null));

    const part = (value, bits) => {
      if (isScalar(value)) {
        return value;
      }

      const entries = Object.entries(value)
        .filter((_, index) => (bits >> index) & 1)
        .map(([key, item]) => [key, part(item, bits >> 2)]);
      return isArray(value)
        ? entries.map(([, item]) => item).reverse()
        : Object.fromEntries(entries);
    };

    const field = fc.constantFrom(...Object.keys(FIELDS));
    const value = fc.oneof(
      json.filter((it) => !isScalar(it)),
      fc.constantFrom(...containers),
      fc.tuple(fc.constantFrom(...containers), fc.nat(255)).map(([it, bits]) => part(it, bits)),
    );
    const filters = [
      fc.record({ method: fc.constantFrom(...Object.keys(METHODS)), field, value }),
      fc.record({
        method: fc.constantFrom(...Object.keys(KEY_METHODS)),
        field,
        keys: fc.array(fc.constantFrom(...KEYS, ...STRINGS), { maxLength: 3 }),
      }),
      fc.record({ method: fc.constantFrom(...Object.keys(TYPE_METHODS)), field }),
    ];

    // SQLite takes a JSON value on the right only.
    if (!isSqlite) {
      filters.push(
        fc.record({ method: fc.constantFrom(...Object.keys(METHODS)), field, other: field }),
      );
    }

    const findWith = async ({ method, field, value, keys, other }) => {
      const args = [value, keys, other === undefined ? undefined : `other${other}`];
      const found = await BoundDoc.query()
        [method](`doc${field}`, ...args.filter((arg) => arg !== undefined))
        .select('id')
        .orderBy('id');
      return found.map(({ id }) => id);
    };

    const expected = ({ method, field, value, keys, other }) =>
      docs
        .filter((row) => {
          const left = fieldOf(row.doc, FIELDS[field], session.isMySql());

          if (method in KEY_METHODS) {
            return KEY_METHODS[method](left, keys);
          } else if (method in TYPE_METHODS) {
            return TYPE_METHODS[method](left);
          }

          const right =
            other === undefined ? value : fieldOf(row.other, FIELDS[other], session.isMySql());
          return METHODS[method](left, right) === true;
        })
        .map(({ id }) => id);

    before(async () => {
      await knex.schema.dropTableIfExists('jff_docs');
      await knex.schema.createTable('jff_docs', (table) => {
        table.integer('id').primary();
        table.jsonb('doc');
        table.jsonb('other');
      });
      await knex('jff_docs').insert(
        docs.map(({ id, doc, other }) => ({
          id,
          doc: doc === undefined ? null : JSON.stringify(doc),
          other: other === undefined ? null : JSON.stringify(other),
        })),
      );
    });

    after(() => knex.schema.dropTableIfExists('jff_docs'));

    it('should find the rows of the model', async () => {
      await fc.assert(
        fc.asyncProperty(fc.oneof(...filters), async (filter) => {
          const found = await findWith(filter);
          const ids = expected(filter);
          const wrong = docs.filter(({ id }) => found.includes(id) !== ids.includes(id));

          expect(
            wrong.slice(0, 3).map((row) => ({ ...row, isFound: found.includes(row.id) })),
          ).to.eql([]);
        }),
        { numRuns: RUNS, seed: SEED },
      );
    });
  });
};
