// The parts of a model instance that are used here.
interface AssertableModel {
  $hasId(): boolean;
  constructor: {
    name: string;
    getIdColumnArray(): string[];
  };
}

function assertHasId(model: AssertableModel): void {
  if (!model.$hasId()) {
    const modelClass = model.constructor;
    const ids = modelClass.getIdColumnArray().join(', ');

    throw new Error(
      `one of the identifier columns [${ids}] is null or undefined. Have you specified the correct identifier column for the model '${modelClass.name}' using the 'idColumn' property?`,
    );
  }
}

// The id of `findById()` and the methods built on it is their only condition.
// Without it, the query would find, change or delete every row, and `null`
// would match no row, so an id that a request left out went unnoticed.
function assertIdGiven(id: unknown, method: string): void {
  const missing = missingIdValue(id);

  if (missing !== null) {
    throw Error(`${missing} was passed to ${method}`);
  }
}

// `'undefined'` or `'null'` when the id, or a value of a composite id, is
// undefined or null, `undefined` first. `null` otherwise.
function missingIdValue(id: unknown): 'undefined' | 'null' | null {
  if (!Array.isArray(id)) {
    return id === undefined ? 'undefined' : id === null ? 'null' : null;
  }

  let missing: 'undefined' | 'null' | null = null;

  for (const value of id) {
    if (value === undefined) {
      return 'undefined';
    }

    if (value === null) {
      missing = 'null';
    }
  }

  return missing;
}

export { assertHasId, assertIdGiven, missingIdValue };
