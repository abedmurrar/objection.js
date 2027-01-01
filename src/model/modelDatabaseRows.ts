import { getKeyMapper } from '../utils/identifierMapping';
import { driverParsesJson } from '../utils/knexUtils';
import { getParsedJsonAttributes, readsParsedJson, tryParseJson } from './modelJsonAttributes';
import type { QueryBuilder } from '../queryBuilder/QueryBuilder';
import type { Model, ModelClass } from './Model';

// How the rows of a query become models of a class that keeps the default
// `fromDatabaseJson()`, `$setDatabaseJson()` and `$parseDatabaseJson()`, and
// whose column name mappers, if any, come from `snakeCaseMappers()`: the
// columns are written to the model directly, with the same key mapping and
// JSON parsing, instead of through a mapped copy of the row and three method
// calls for each row.
interface DatabaseRowWriter {
  mapKey: ((key: string) => string) | null;
  jsonAttributes: Set<string> | null;
  jsonAttributeList: string[];
  // The JSON attributes to parse in the rows of a driver that returns JSON
  // columns parsed: those whose schema doesn't allow strings, see
  // `getParsedJsonAttributes()`.
  parsedJsonAttributes: Set<string> | null;
  parsedJsonAttributeList: string[];
}

const jsonAttributeSets = new WeakMap<string[], Set<string>>();

// The writer of each model class, with the methods it was found for. A class
// is checked once, and a change of its methods, e.g. in tests, is noticed.
interface CachedRowWriter {
  fromDatabaseJson: unknown;
  setDatabaseJson: unknown;
  parseDatabaseJson: unknown;
  writer: DatabaseRowWriter | null;
}

const rowWriters = new WeakMap<ModelClass, CachedRowWriter>();

// The writer of `modelClass`, or undefined if it hasn't been found yet.
function cachedDatabaseRowWriter(modelClass: ModelClass): DatabaseRowWriter | null | undefined {
  const cached = rowWriters.get(modelClass);

  if (
    cached !== undefined &&
    cached.fromDatabaseJson === modelClass.fromDatabaseJson &&
    cached.setDatabaseJson === modelClass.prototype.$setDatabaseJson &&
    cached.parseDatabaseJson === modelClass.prototype.$parseDatabaseJson
  ) {
    return cached.writer;
  }

  return undefined;
}

// Whether `modelClass` keeps the default `fromDatabaseJson()`. Checked before a
// model is created, since an override may create it differently.
function hasDefaultFromDatabaseJson(modelClass: ModelClass): boolean {
  return modelClass.fromDatabaseJson === modelClass.objectionModelClass.fromDatabaseJson;
}

// Finds and caches the writer of `modelClass`. `model` is a new model of it,
// or null if the class overrides `fromDatabaseJson()`. The model shows whether
// an instance overrides one of the other methods, e.g. with a class field.
function findDatabaseRowWriter(
  modelClass: ModelClass,
  model: Model | null,
): DatabaseRowWriter | null {
  const writer = model === null ? null : createDatabaseRowWriter(modelClass, model);

  rowWriters.set(modelClass, {
    fromDatabaseJson: modelClass.fromDatabaseJson,
    setDatabaseJson: modelClass.prototype.$setDatabaseJson,
    parseDatabaseJson: modelClass.prototype.$parseDatabaseJson,
    writer,
  });

  return writer;
}

function createDatabaseRowWriter(modelClass: ModelClass, model: Model): DatabaseRowWriter | null {
  const base = model.$objectionModelClass;

  if (
    !hasDefaultFromDatabaseJson(modelClass) ||
    model.$setDatabaseJson !== base.prototype.$setDatabaseJson ||
    model.$parseDatabaseJson !== base.prototype.$parseDatabaseJson
  ) {
    return null;
  }

  const columnNameMappers = modelClass.getColumnNameMappers();
  let mapKey: ((key: string) => string) | null = null;

  if (columnNameMappers) {
    const keyMapper = getKeyMapper(columnNameMappers.parse);

    if (keyMapper === undefined) {
      return null;
    }

    mapKey = keyMapper;
  }

  const jsonAttributes = getJsonAttributeSet(modelClass);
  const jsonAttributeList = modelClass.getJsonAttributes();
  const parsedJsonAttributeList = getParsedJsonAttributes(modelClass);
  const parsedJsonAttributes =
    parsedJsonAttributeList === jsonAttributeList
      ? jsonAttributes
      : parsedJsonAttributeList.length === 0
        ? null
        : new Set(parsedJsonAttributeList);

  return {
    mapKey,
    jsonAttributes,
    jsonAttributeList,
    parsedJsonAttributes,
    parsedJsonAttributeList,
  };
}

function getJsonAttributeSet(modelClass: ModelClass): Set<string> | null {
  const jsonAttributes = modelClass.getJsonAttributes();

  if (jsonAttributes.length === 0) {
    return null;
  }

  let set = jsonAttributeSets.get(jsonAttributes);

  if (set === undefined) {
    set = new Set(jsonAttributes);
    jsonAttributeSets.set(jsonAttributes, set);
  }

  return set;
}

// The property of a column.
function columnProperty(writer: DatabaseRowWriter, column: string): string {
  return writer.mapKey === null ? column : writer.mapKey(column);
}

// Whether the value of a property is parsed as JSON, in the rows being read.
function isJsonProperty(writer: DatabaseRowWriter, prop: string): boolean {
  const jsonAttributes = readsParsedJson() ? writer.parsedJsonAttributes : writer.jsonAttributes;
  return jsonAttributes !== null && jsonAttributes.has(prop);
}

// JSON attributes may be returned as strings depending on the database and the
// database client.
function parseJsonValue(value: unknown): unknown {
  if (typeof value === 'string') {
    const parsed = tryParseJson(value);

    if (parsed !== undefined) {
      return parsed;
    }
  }

  return value;
}

// Whether the keys of the rows of a query can be read with `for...in`, which
// reads the keys that V8 caches for the shape of a row, where `Object.keys()`
// makes an array for each row: 12% of the memory that an eager load of 10,000
// people allocated. `for...in` also reads the enumerable properties of the
// prototype, so it's used only for plain objects, while `Object.prototype` has
// none: properties added to it, e.g. by a prototype pollution, must not become
// properties of the models, which a later `patch()` could write. The rows of
// the `mysql` driver are `RowDataPacket`s, whose prototype has enumerable
// methods. The rows of a query come from one driver, so the first one tells.
function readsOwnKeysOnly(rows: unknown[]): boolean {
  const row = rows[0];

  return (
    isRow(row) &&
    Object.getPrototypeOf(row) === Object.prototype &&
    Object.keys(Object.prototype).length === 0
  );
}

// `ownKeysOnly` is `readsOwnKeysOnly()` of the rows of the query. The rows of
// a driver that returns JSON columns parsed are written by the writer that
// `rowWriterOf()` gives, which parses the JSON attributes of that driver.
function writeDatabaseRow(
  writer: DatabaseRowWriter,
  model: Model,
  row: object,
  ownKeysOnly: boolean,
): Model {
  if (writer.mapKey === null) {
    return copyDatabaseRow(
      writer.jsonAttributeList,
      model,
      row as Record<string, unknown>,
      ownKeysOnly,
    );
  } else {
    return mapDatabaseRow(
      writer,
      writer.mapKey,
      model,
      row as Record<string, unknown>,
      ownKeysOnly,
    );
  }
}

// Without key mapping, the JSON attributes are parsed in the row, as
// `$parseDatabaseJson()` does, and the row is copied as it is.
function copyDatabaseRow(
  jsonAttributes: string[],
  model: Model,
  row: Record<string, unknown>,
  ownKeysOnly: boolean,
): Model {
  for (let i = 0, l = jsonAttributes.length; i < l; ++i) {
    const attr = jsonAttributes[i];
    const value = row[attr];

    if (typeof value === 'string') {
      row[attr] = parseJsonValue(value);
    }
  }

  if (ownKeysOnly) {
    for (const key in row) {
      model[key] = row[key];
    }

    return model;
  }

  const keys = Object.keys(row);

  for (let i = 0, l = keys.length; i < l; ++i) {
    const key = keys[i];
    model[key] = row[key];
  }

  return model;
}

function mapDatabaseRow(
  writer: DatabaseRowWriter,
  mapKey: (key: string) => string,
  model: Model,
  row: Record<string, unknown>,
  ownKeysOnly: boolean,
): Model {
  const jsonAttributes = writer.jsonAttributes;

  if (ownKeysOnly) {
    for (const key in row) {
      mapColumn(jsonAttributes, mapKey, model, key, row[key]);
    }

    return model;
  }

  const keys = Object.keys(row);

  for (let i = 0, l = keys.length; i < l; ++i) {
    const key = keys[i];
    mapColumn(jsonAttributes, mapKey, model, key, row[key]);
  }

  return model;
}

function mapColumn(
  jsonAttributes: Set<string> | null,
  mapKey: (key: string) => string,
  model: Model,
  key: string,
  value: unknown,
): void {
  const prop = mapKey(key);

  if (jsonAttributes !== null && jsonAttributes.has(prop)) {
    model[prop] = parseJsonValue(value);
  } else {
    model[prop] = value;
  }
}

// `writeDatabaseRow()` without the columns in `skip`.
function writeDatabaseRowWithout(
  writer: DatabaseRowWriter,
  model: Model,
  row: Record<string, unknown>,
  ownKeysOnly: boolean,
  skip: Set<string>,
): Model {
  if (ownKeysOnly) {
    for (const key in row) {
      if (!skip.has(key)) {
        writeColumn(writer, model, key, row[key]);
      }
    }

    return model;
  }

  const keys = Object.keys(row);

  for (let i = 0, l = keys.length; i < l; ++i) {
    const key = keys[i];

    if (!skip.has(key)) {
      writeColumn(writer, model, key, row[key]);
    }
  }

  return model;
}

function writeColumn(writer: DatabaseRowWriter, model: Model, key: string, value: unknown): void {
  if (writer.mapKey !== null) {
    mapColumn(writer.jsonAttributes, writer.mapKey, model, key, value);
  } else if (writer.jsonAttributes !== null && writer.jsonAttributes.has(key)) {
    model[key] = parseJsonValue(value);
  } else {
    model[key] = value;
  }
}

// `writer` with the JSON attributes of a driver that returns JSON columns
// parsed as its JSON attributes, so that the rows of such a driver are copied
// by the same code: see `getParsedJsonAttributes()`.
const parsedJsonWriters = new WeakMap<DatabaseRowWriter, DatabaseRowWriter>();

// The writer of the rows of a query: `writer` itself, unless the rows come
// from a driver that returns JSON columns parsed (`parsedJson`) and a JSON
// attribute of the class allows strings, which the two lists differ by.
// Chosen once for the rows of a query: a choice for each row made reading
// them about a third slower.
function rowWriterOf(writer: DatabaseRowWriter, parsedJson: boolean): DatabaseRowWriter {
  return parsedJson && writer.parsedJsonAttributeList !== writer.jsonAttributeList
    ? parsedJsonWriterOf(writer)
    : writer;
}

// The writer of the rows of the query `builder`, see `rowWriterOf()`. In a
// function of its own, out of the readers that call it: V8 optimizes a function
// after running an amount of its bytecode, and the choice written out in
// `createModelsFromDatabaseRowsWithout()` made it optimize that function after
// 150 eager queries instead of before (`bench/count-functions.js`).
function queryRowWriterOf(
  writer: DatabaseRowWriter,
  builder: Pick<QueryBuilder, '$$fields'>,
): DatabaseRowWriter {
  return writer.parsedJsonAttributeList === writer.jsonAttributeList
    ? writer
    : rowWriterOf(writer, driverParsesJson(builder.$$fields.knex()));
}

function parsedJsonWriterOf(writer: DatabaseRowWriter): DatabaseRowWriter {
  let parsedJsonWriter = parsedJsonWriters.get(writer);

  if (parsedJsonWriter === undefined) {
    parsedJsonWriter = {
      mapKey: writer.mapKey,
      jsonAttributes: writer.parsedJsonAttributes,
      jsonAttributeList: writer.parsedJsonAttributeList,
      parsedJsonAttributes: writer.parsedJsonAttributes,
      parsedJsonAttributeList: writer.parsedJsonAttributeList,
    };
    parsedJsonWriters.set(writer, parsedJsonWriter);
  }

  return parsedJsonWriter;
}

// The rows of a query as models of `modelClass`, in place, without the
// columns in `skip`, like the join columns that a query of a
// ManyToManyRelation selects only to find the owners of its rows: deleting
// them from the models afterwards turned the models into slow dictionaries.
// Returns false, and changes nothing, if `modelClass` has no writer because it
// overrides the methods that read rows. The driver of the knex of `builder`,
// the query, tells which JSON attributes to parse, see `readsParsedJson()`:
// this runs in `onRawResult()`, before the query reads its rows. It's asked
// only for a class with a JSON attribute that allows strings.
function createModelsFromDatabaseRowsWithout(
  modelClass: ModelClass,
  rows: unknown[],
  skip: Set<string>,
  builder: Pick<QueryBuilder, '$$fields'>,
): boolean {
  let writer = cachedDatabaseRowWriter(modelClass);

  if (writer === undefined) {
    // `castTo(Object)` keeps the rows.
    if (!modelClass.isObjectionModelClass) {
      return false;
    }

    // The first query of the class. A new model shows whether an instance
    // overrides one of the methods, e.g. with a class field.
    writer = findDatabaseRowWriter(
      modelClass,
      hasDefaultFromDatabaseJson(modelClass) ? new modelClass() : null,
    );
  }

  if (writer === null) {
    return false;
  }

  const ownKeysOnly = readsOwnKeysOnly(rows);
  const rowWriter = queryRowWriterOf(writer, builder);

  for (let i = 0, l = rows.length; i < l; ++i) {
    const row = rows[i];

    rows[i] = isRow(row)
      ? writeDatabaseRowWithout(
          rowWriter,
          new modelClass(),
          row as Record<string, unknown>,
          ownKeysOnly,
          skip,
        )
      : modelClass.fromDatabaseJson(row as object);
  }

  return true;
}

// The rows of a query as models of `modelClass`, in place.
function createModelsFromDatabaseRows(modelClass: ModelClass, rows: unknown[]): unknown[] {
  const writer = cachedDatabaseRowWriter(modelClass);

  if (writer === undefined || writer === null) {
    return createModelsWithoutWriter(modelClass, rows, writer);
  }

  const rowWriter = rowWriterOf(writer, readsParsedJson());
  const ownKeysOnly = readsOwnKeysOnly(rows);

  for (let i = 0, l = rows.length; i < l; ++i) {
    const row = rows[i];

    rows[i] = isRow(row)
      ? writeDatabaseRow(rowWriter, new modelClass(), row, ownKeysOnly)
      : modelClass.fromDatabaseJson(row as object);
  }

  return rows;
}

// The first query of a class, which finds its writer, and the classes that
// have none.
function createModelsWithoutWriter(
  modelClass: ModelClass,
  rows: unknown[],
  writer: DatabaseRowWriter | null | undefined,
): unknown[] {
  const parsedJson = readsParsedJson();
  const ownKeysOnly = readsOwnKeysOnly(rows);

  if (writer === undefined && !hasDefaultFromDatabaseJson(modelClass)) {
    writer = findDatabaseRowWriter(modelClass, null);
  }

  for (let i = 0, l = rows.length; i < l; ++i) {
    const row = rows[i];

    if (writer === null || !isRow(row)) {
      rows[i] = modelClass.fromDatabaseJson(row as object);
      continue;
    }

    const model = new modelClass();

    if (writer === undefined) {
      writer = findDatabaseRowWriter(modelClass, model);

      if (writer === null) {
        // What `fromDatabaseJson()` does with the model it creates.
        model.$setDatabaseJson(row);
        rows[i] = model;
        continue;
      }
    }

    rows[i] = writeDatabaseRow(rowWriterOf(writer, parsedJson), model, row, ownKeysOnly);
  }

  return rows;
}

function isRow(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export {
  hasDefaultFromDatabaseJson,
  cachedDatabaseRowWriter,
  findDatabaseRowWriter,
  createModelsFromDatabaseRows,
  createModelsFromDatabaseRowsWithout,
  columnProperty,
  isJsonProperty,
  parseJsonValue,
};
export type { DatabaseRowWriter };
