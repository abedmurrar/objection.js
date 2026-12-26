// Models and query builders are recognized by a property that marks them, and
// not with `instanceof`, so that those of another copy of objection count too.
//
// The marker alone isn't enough. A JSON value of a request or of a JSON column
// can have a property with its name, like `{ "$isObjectionModel": true }`, and
// was taken for a model whose methods are missing: once a row held one,
// `toJSON()` threw for every result with that row. JSON can't hold a function,
// so a method of the class is checked with the marker.

interface Marked {
  $isObjectionModel?: boolean;
  $toJson?: unknown;
  isObjectionQueryBuilderBase?: boolean;
  toKnexQuery?: unknown;
}

function hasModelMarker(value: object): boolean {
  return !!(value as Marked).$isObjectionModel && typeof (value as Marked).$toJson === 'function';
}

function hasQueryBuilderMarker(value: object): boolean {
  return (
    !!(value as Marked).isObjectionQueryBuilderBase &&
    typeof (value as Marked).toKnexQuery === 'function'
  );
}

export { hasModelMarker, hasQueryBuilderMarker };
