import { asArray, flatten, isString } from '../utils/objectUtils';
import { driverParsesJson } from '../utils/knexUtils';
import { isQueryProp } from './modelQueryProps';
import { defineNonEnumerableProperty } from './modelUtils';
import type { JsonSchema, ModelClass, ModelJson } from './Model';
import { toJsonText } from '../utils/jsonText';

// Whether the rows being read come from a driver that returns JSON columns
// parsed, see `driverParsesJson()`. A string from such a column is the string
// the column holds, so it isn't parsed again: `'123'` stays a string. The query
// builder sets it while it creates the models of its rows, which runs
// synchronously. Elsewhere, like in `Model.fromDatabaseJson()` called by
// hand, strings are parsed.
let readingParsedJson = false;

// Calls `read(a, b)` while reading the rows of a query of `knex`. The arguments
// are passed on so that no closure is created for each query.
function readDatabaseRows<A, B, T>(knex: unknown, read: (a: A, b: B) => T, a: A, b: B): T {
  const previous = readingParsedJson;
  readingParsedJson = driverParsesJson(knex);

  try {
    return read(a, b);
  } finally {
    readingParsedJson = previous;
  }
}

// Whether the rows being read come from a driver that returns JSON columns
// parsed. The callers that read many rows of a class ask once, and parse the
// JSON attributes their class gives for that driver.
function readsParsedJson(): boolean {
  return readingParsedJson;
}

// Whether reading the rows of `modelClass` depends on the driver: only if one
// of its JSON attributes allows strings. Otherwise every string of a JSON
// attribute is parsed, with any driver, and the queries of the class don't
// call `readDatabaseRows()`, which costs about 1.5% of a query of one row.
// The rows of a query cast to a class that isn't a model, like
// `castTo(Object)`, stay as the driver returns them.
function readsJsonStrings(modelClass: ModelClass): boolean {
  if (!modelClass.isObjectionModelClass) {
    return false;
  }

  // Computes the JSON attributes and the schema of the class, if they aren't
  // yet, which notes whether they allow strings.
  modelClass.getJsonAttributes();
  return jsonStringAttributesSeen && hasJsonStringAttributes(modelClass);
}

// Whether a class has had JSON attributes and a schema of which one allows
// strings, see `noteJsonStringAttributes()`. Until one has, no class reads
// JSON strings, and the queries skip `hasJsonStringAttributes()`.
let jsonStringAttributesSeen = false;

// Notes whether one of `jsonAttributes` has a schema in `schema` that allows
// strings. Called whenever a class computes its JSON attributes, which reads
// its schema first: so a class that has its JSON attributes has its schema
// too, and a class bound to a knex copies both from the class it's bound from
// or neither (see `copyHiddenProperties()`).
function noteJsonStringAttributes(jsonAttributes: unknown, schema: JsonSchema | null): void {
  const props = schema?.properties;

  if (jsonStringAttributesSeen || !props || !Array.isArray(jsonAttributes)) {
    return;
  }

  jsonStringAttributesSeen = jsonAttributes.some(
    (attr: string) => props[attr] !== undefined && allowsString(props[attr]),
  );
}

function parseJsonAttributes(json: ModelJson, modelClass: ModelClass): ModelJson {
  const jsonAttr = readingParsedJson
    ? getParsedJsonAttributes(modelClass)
    : modelClass.getJsonAttributes();

  if (jsonAttr.length) {
    // JSON attributes may be returned as strings depending on the database and
    // the database client. Convert them to objects here.
    for (let i = 0, l = jsonAttr.length; i < l; ++i) {
      const attr = jsonAttr[i];
      const value = json[attr];

      if (isString(value)) {
        const parsed = tryParseJson(value as string);

        // tryParseJson returns undefined if parsing failed.
        if (parsed !== undefined) {
          json[attr] = parsed;
        }
      }
    }
  }

  return json;
}

function formatJsonAttributes(json: ModelJson, modelClass: ModelClass): ModelJson {
  const jsonAttr = modelClass.getJsonAttributes();

  if (jsonAttr.length) {
    // All database clients want JSON columns as strings. Do the conversion here.
    // Leave query properties set in hooks like `$beforeUpdate()` as they are.
    for (let i = 0, l = jsonAttr.length; i < l; ++i) {
      const attr = jsonAttr[i];
      const value = json[attr];

      if (value != null && !isQueryProp(value)) {
        json[attr] = toJsonText(value);
      }
    }
  }

  return json;
}

function getJsonAttributes(modelClass: ModelClass): string[] {
  let jsonAttributes = modelClass.jsonAttributes;
  const schema = modelClass.getJsonSchema();

  if (Array.isArray(jsonAttributes)) {
    noteJsonStringAttributes(jsonAttributes, schema);
    return jsonAttributes;
  }

  jsonAttributes = [];

  if (schema) {
    const props: Record<string, JsonSchema> = schema.properties || {};

    for (const propName of Object.keys(props)) {
      const types = schemaTypes(props[propName]);

      if (types.indexOf('object') !== -1 || types.indexOf('array') !== -1) {
        jsonAttributes.push(propName);
      }
    }
  }

  noteJsonStringAttributes(jsonAttributes, schema);
  return jsonAttributes;
}

// Whether a JSON attribute of `modelClass` has a schema that allows strings.
// Asked by the queries and inserts once a class with such an attribute exists
// (see `jsonStringAttributesSeen`), and computed each time instead of cached:
// every transaction binds new classes (see `bindKnex()`), which copy the
// caches of the class they're bound from only if it has them, and a class
// queried only through bound classes never does. Caching the value in a hidden
// property of each bound class cost 9% of a validated insert in a transaction.
function hasJsonStringAttributes(modelClass: ModelClass): boolean {
  const props = modelClass.getJsonSchema()?.properties;

  if (!props) {
    return false;
  }

  const jsonAttributes = modelClass.getJsonAttributes();

  for (let i = 0, l = jsonAttributes.length; i < l; ++i) {
    const prop = props[jsonAttributes[i]];

    if (prop && allowsString(prop)) {
      return true;
    }
  }

  return false;
}

// The `$$parsedJsonAttributes` of a class, see `getParsedJsonAttributes()`.
interface JsonAttributeCaches {
  $$parsedJsonAttributes?: string[];
}

// The JSON attributes to parse in the rows of a driver that returns JSON
// columns parsed: those whose schema doesn't allow strings. A string from such
// a driver is the string the column holds, so `'123'` stays a string. A column
// whose schema doesn't allow strings, like a `text` column that holds objects,
// is parsed with every driver. When no schema allows strings, the usual case,
// this is the list of `getJsonAttributes()` itself; otherwise a list cached in
// a hidden property of the class, which a bound class copies with its schema
// (see `staticHiddenProps`).
function getParsedJsonAttributes(modelClass: ModelClass): string[] {
  const jsonAttributes = modelClass.getJsonAttributes();

  if (!hasJsonStringAttributes(modelClass)) {
    return jsonAttributes;
  }

  const caches = modelClass as ModelClass & JsonAttributeCaches;

  if (Object.hasOwn(modelClass, '$$parsedJsonAttributes')) {
    return caches.$$parsedJsonAttributes!;
  }

  const props: Record<string, JsonSchema> = modelClass.getJsonSchema()!.properties!;
  const attrs = jsonAttributes.filter((attr) => !(props[attr] && allowsString(props[attr])));

  defineNonEnumerableProperty(modelClass, '$$parsedJsonAttributes', attrs);
  return attrs;
}

// Whether a property of a JSON schema allows strings: whether the types that
// `schemaTypes()` gives it include `'string'`, without creating their arrays.
function allowsString(prop: JsonSchema): boolean {
  const type = prop.type;

  if (Array.isArray(type) ? type.some((it) => !!it) : !!type) {
    return typeIncludesString(type);
  }

  // `schemaTypes()` takes the types of `anyOf` when they flatten to a list
  // that isn't empty, even of `undefined` types, and those of `oneOf` if not.
  if (Array.isArray(prop.anyOf) && prop.anyOf.some(givesTypeEntries)) {
    return prop.anyOf.some((it: JsonSchema) => typeIncludesString(it.type));
  }

  if (Array.isArray(prop.oneOf)) {
    return prop.oneOf.some((it: JsonSchema) => typeIncludesString(it.type));
  }

  return false;
}

// Whether a variant of `anyOf` adds an entry to the flattened types.
function givesTypeEntries(variant: JsonSchema): boolean {
  return !Array.isArray(variant.type) || variant.type.length !== 0;
}

function typeIncludesString(type: unknown): boolean {
  return Array.isArray(type) ? type.includes('string') : type === 'string';
}

// The types of a property of a JSON schema, with those of its `anyOf` or
// `oneOf`.
function schemaTypes(prop: JsonSchema): unknown[] {
  let types: unknown[] = asArray(prop.type).filter((it: unknown) => !!it);

  if (types.length === 0 && Array.isArray(prop.anyOf)) {
    types = flatten(prop.anyOf.map((it: JsonSchema) => it.type));
  }

  if (types.length === 0 && Array.isArray(prop.oneOf)) {
    types = flatten(prop.oneOf.map((it: JsonSchema) => it.type));
  }

  return types;
}

function tryParseJson(maybeJsonStr: string): unknown {
  try {
    return JSON.parse(maybeJsonStr);
  } catch (err) {
    return undefined;
  }
}

export {
  parseJsonAttributes,
  formatJsonAttributes,
  getJsonAttributes,
  getParsedJsonAttributes,
  readDatabaseRows,
  readsParsedJson,
  readsJsonStrings,
  tryParseJson,
};
