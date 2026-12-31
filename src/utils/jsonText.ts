let writing = false;

// The JSON text of a value for the database. `raw()`, `ref()` and queries inside it can't
// run as SQL: their own properties were stored, `{"at":{"_sql":"now()",...}}`. Their
// `toJSON()` throws here, which costs nothing for the values that have none.
function toJsonText(value: unknown): string {
  const wasWriting = writing;
  writing = true;

  try {
    return JSON.stringify(value);
  } finally {
    writing = wasWriting;
  }
}

// The `toJSON()` of the builders. Everywhere else, like in a log, they stay as they are.
function builderToJson<T>(builder: T): T {
  if (writing) {
    throw new Error(
      'raw(), ref(), fn() and queries are not run as SQL inside a JSON value. ' +
        "Set the field alone, like patch({ 'data:at': fn.now() }), or build the JSON with fn.jsonObject({ at: fn.now() }).",
    );
  }

  return builder;
}

export { toJsonText, builderToJson };
