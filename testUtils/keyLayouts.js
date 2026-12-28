const { snakeCaseMappers } = require('../');

// How the rows of the random tests are stored: with keys of one column, or with
// keys of two columns that have other names than the properties. The tests work
// with rows whose keys are numbers from 1, like `{ id: 3, ownerId: 1 }`, and
// convert them to the columns of the tables or the properties of the models.

const PAIRS = {
  id: { columns: ['key_a', 'key_b'], props: ['keyA', 'keyB'] },
  code: { columns: ['code_a', 'code_b'], props: ['codeA', 'codeB'] },
  ownerId: { columns: ['owner_a', 'owner_b'], props: ['ownerA', 'ownerB'] },
  parentId: { columns: ['parent_a', 'parent_b'], props: ['parentA', 'parentB'] },
  vetCode: { columns: ['vet_a', 'vet_b'], props: ['vetA', 'vetB'] },
  personId: { columns: ['person_a', 'person_b'], props: ['personA', 'personB'] },
  movieId: { columns: ['movie_a', 'movie_b'], props: ['movieA', 'movieB'] },
};

class KeyLayout {
  constructor({ isComposite }) {
    this.isComposite = isComposite;
    this.columnNameMappers = isComposite ? snakeCaseMappers() : null;
  }

  columnsOf(key) {
    return this.isComposite ? PAIRS[key].columns : [key];
  }

  propsOf(key) {
    return this.isComposite ? PAIRS[key].props : [key];
  }

  // What the API takes for one key: the value, or an array of the two values. The
  // pairs have the order of the keys, and many of them have a `0`.
  valueOf(key) {
    return this.isComposite ? [Math.floor((key - 1) / 2), (key - 1) % 2] : key;
  }

  // The names of the columns of a key of a table, for `idColumn` and `join`.
  refs(key, table) {
    const refs = this.columnsOf(key).map((column) => (table ? `${table}.${column}` : column));
    return this.isComposite ? refs : refs[0];
  }

  toColumns(row) {
    return this._split(row, (key) => this.columnsOf(key));
  }

  toProps(row) {
    return this._split(row, (key) => this.propsOf(key));
  }

  fromColumns(row) {
    return this._join(row, (key) => this.columnsOf(key));
  }

  // Leaves out the keys that a model doesn't have.
  fromProps(model) {
    return this._join(model, (key) => this.propsOf(key));
  }

  // Also converts the related models.
  fromGraph(value) {
    if (Array.isArray(value)) {
      return value.map((it) => this.fromGraph(it));
    }

    if (value === null || typeof value !== 'object') {
      return value;
    }

    return Object.fromEntries(
      Object.entries(this.fromProps(value)).map(([name, it]) => [name, this.fromGraph(it)]),
    );
  }

  _split(row, namesOf) {
    const result = {};

    for (const [name, value] of Object.entries(row)) {
      if (!(name in PAIRS) || !this.isComposite) {
        result[name] = value;
        continue;
      }

      const [a, b] = namesOf(name);
      // Some rows without a key have a half of one, which is of no row.
      [result[a], result[b]] =
        value === null ? [null, row.n % 2 === 1 ? 0 : null] : this.valueOf(value);
    }

    return result;
  }

  _join(row, namesOf) {
    if (!this.isComposite) {
      return { ...row };
    }

    const result = { ...row };

    for (const key of Object.keys(PAIRS)) {
      const [a, b] = namesOf(key);

      if (a in row || b in row) {
        delete result[a];
        delete result[b];
        result[key] =
          (row[a] ?? null) === null || (row[b] ?? null) === null ? null : row[a] * 2 + row[b] + 1;
      }
    }

    return result;
  }
}

// The tables of the random tests of relations. objection remembers the columns of
// a table by its name, so each layout has its own.
function tablesOf(prefix, { isComposite }) {
  const start = isComposite ? `${prefix}c` : prefix;
  return {
    people: `${start}People`,
    pets: `${start}Pets`,
    movies: `${start}Movies`,
    casts: `${start}Casts`,
  };
}

module.exports = {
  tablesOf,
  KEY_LAYOUTS: {
    'an id': new KeyLayout({ isComposite: false }),
    'mapped composite keys': new KeyLayout({ isComposite: true }),
  },
};
