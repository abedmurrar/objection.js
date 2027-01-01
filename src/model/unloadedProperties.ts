import { isObject } from '../utils/objectUtils';
import { warnOnce } from '../utils/warning';
import type { QueryBuilder } from '../queryBuilder/QueryBuilder';
import type { Model, ModelClass } from './Model';

// `static warnAboutUnloadedProperties`: a warning for code that reads a column or a relation
// that the query of the model didn't load, which is `undefined` without an error.
//
// The models that a find returns get a prototype between them and their class, with a getter
// for each column and relation that objection knows. What the query loaded are properties of
// the model itself, which hide the getters, so only a missing one is called. Nothing is
// added to the models: their keys, their JSON and copies like `{ ...model }` are the same.
interface WatchedClass {
  prototype: object;
  hasColumns: boolean;
}

const watchedClasses = new WeakMap<ModelClass, WatchedClass>();

// Watches the models of `result`, the result of `builder`. The queries that another query
// starts are left to that one: it can still add relations to their models.
function watchUnloadedProperties(builder: QueryBuilder, result: unknown): void {
  const { parentQuery, explicitResolveValue } = builder.$$fields;

  // Models that the app made itself aren't watched: those of an insert, and those that
  // `fetchGraph()` adds relations to.
  if (parentQuery === null && explicitResolveValue === null && builder.isFind()) {
    const isPage = isObject(result) && !isModel(result) && !Array.isArray(result);

    watchModels(isPage ? (result as { results?: unknown }).results : result, new Set());
  }
}

function watchModels(value: unknown, seen: Set<Model>): void {
  const models: unknown[] = Array.isArray(value) ? value : [value];

  // Not each item of a large JSON column.
  if (!isModel(models[0])) {
    return;
  }

  for (const model of models) {
    if (isModel(model) && !seen.has(model)) {
      seen.add(model);

      for (const key of Object.keys(model)) {
        watchModels(model[key], seen);
      }

      watchModel(model);
    }
  }
}

function watchModel(model: Model): void {
  const modelClass = model.constructor as ModelClass;

  // A hook of the app can have frozen the model.
  if (modelClass.warnAboutUnloadedProperties && Object.isExtensible(model)) {
    Object.setPrototypeOf(model, watchedPrototypeOf(modelClass));
  }
}

function watchedPrototypeOf(modelClass: ModelClass): object {
  let watched = watchedClasses.get(modelClass);

  if (watched === undefined) {
    watched = { prototype: Object.create(modelClass.prototype) as object, hasColumns: false };
    watchedClasses.set(modelClass, watched);

    // First, as the JSON schema can have the relations too.
    for (const name of modelClass.getRelationNames()) {
      addGetter(
        watched.prototype,
        name,
        `The query didn't fetch the relation "${name}" of this ${modelClass.name}`,
        `Add it to the query, like withGraphFetched('${name}')`,
      );
    }

    addColumnGetters(watched.prototype, modelClass, [
      ...modelClass.getIdPropertyArray(),
      ...Object.keys(modelClass.getJsonSchema()?.properties ?? {}),
    ]);
  }

  // The columns are known once something has looked them up, like `fetchTableMetadata()`.
  const columns = watched.hasColumns ? undefined : modelClass.tableMetadata()?.columns;

  if (columns !== undefined) {
    watched.hasColumns = true;
    addColumnGetters(
      watched.prototype,
      modelClass,
      columns.map((column) => modelClass.columnNameToPropertyName(column)),
    );
  }

  return watched.prototype;
}

function addColumnGetters(prototype: object, modelClass: ModelClass, names: string[]): void {
  for (const name of names) {
    addGetter(
      prototype,
      name,
      `The query didn't load "${name}" of this ${modelClass.name}`,
      'Add it to the select() of the query',
    );
  }
}

function addGetter(prototype: object, name: string, problem: string, advice: string): void {
  // The class has a getter or a method with the name, or it has been added already.
  if (name in prototype) {
    return;
  }

  Object.defineProperty(prototype, name, {
    configurable: true,
    get(): undefined {
      const reader = findReader();

      if (reader !== null) {
        warnOnce(`${problem}, and ${reader} reads it. ${advice}.`, 'OBJECTION_UNLOADED_PROPERTY');
      }
    },
    // As without the getter, `model.name = value` makes it a property of the model.
    set(this: object, value: unknown) {
      Object.defineProperty(this, name, {
        configurable: true,
        enumerable: true,
        writable: true,
        value,
      });
    },
  });
}

// The place in the app that reads the property whose getter calls this, like
// `/app/movies.js:12:20`. Null when objection, another package or Node.js reads it, like a
// logger or a serializer, which reads what's there.
function findReader(): string | null {
  const { stackTraceLimit } = Error;
  // This function, the getter and its reader.
  Error.stackTraceLimit = 3;
  const { stack } = new Error();
  Error.stackTraceLimit = stackTraceLimit;

  const places = String(stack).split('\n    at ').slice(1).map(placeOf);
  const [own, , reader] = places;
  // The folder of objection's code. A bundle has the code of the app and of objection in one
  // file, and doesn't tell which of them reads.
  const folder = /^(.*[\\/])model[\\/]unloadedProperties\.[jt]s:/.exec(own ?? '')?.[1];

  return folder === undefined ||
    reader === undefined ||
    !/^[^<].*:\d+:\d+$/.test(reader) ||
    reader.startsWith(folder) ||
    reader.startsWith('node:') ||
    /[\\/]node_modules[\\/]/.test(reader)
    ? null
    : reader;
}

// The `file:line:column` of a line of a stack: `name (file:line:column)`, or without a name.
function placeOf(frame: string): string {
  const start = frame.indexOf(' (');
  return start === -1 ? frame.replace(/^async /, '') : frame.slice(start + 2, -1);
}

function isModel(value: unknown): value is Model {
  return isObject(value) && !!(value as Model).$isObjectionModel;
}

export { watchUnloadedProperties };
