import { isObject } from '../utils/objectUtils';
import { warnOnce } from '../utils/warning';
import type { QueryBuilder } from '../queryBuilder/QueryBuilder';
import type { Model, ModelClass } from './Model';

// `static warnAboutUnloadedProperties`: a warning for code that reads a column or a relation
// that the query of the model didn't load, which is `undefined` without an error.
//
// The models that a find returns get a prototype between them and their class, a `Proxy`. A
// property that the query loaded is the model's own, so reading it doesn't get there. The
// models have nothing else: their keys, their JSON, `'name' in model` and copies like
// `{ ...model }` are the same.
interface WatchedClass {
  prototype: object;
  // The warning for each column and relation that objection knows.
  warnings: Map<string | symbol, Warning>;
  hasRelations: boolean;
  hasColumns: boolean;
}

interface Warning {
  problem: string;
  advice: string;
}

const watchedClasses = new WeakMap<ModelClass, WatchedClass>();

// The warnings of the virtual attribute that is being read, see `readVirtualAttribute()`.
let heldWarnings: string[] | null = null;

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
    const warnings: WatchedClass['warnings'] = new Map();

    addColumns(warnings, modelClass, [
      ...(unlessItThrows(() => modelClass.getIdPropertyArray()) ?? []),
      ...Object.keys(modelClass.getJsonSchema()?.properties ?? {}),
    ]);

    watched = {
      prototype: createPrototype(modelClass, warnings),
      warnings,
      hasRelations: false,
      hasColumns: false,
    };
    watchedClasses.set(modelClass, watched);
  }

  if (!watched.hasRelations) {
    const names = unlessItThrows(() => modelClass.getRelationNames());

    if (names) {
      watched.hasRelations = true;
      addRelations(watched.warnings, modelClass, names);
    }
  }

  if (!watched.hasColumns) {
    // Known once something has looked them up, like `fetchTableMetadata()`.
    const metadata = unlessItThrows(() => modelClass.tableMetadata());

    if (metadata) {
      watched.hasColumns = true;
      addColumns(
        watched.warnings,
        modelClass,
        metadata.columns.map((column) => modelClass.columnNameToPropertyName(column)),
      );
    }
  }

  return watched.prototype;
}

// The query has worked without these, so the warning must not fail it: the relations of a
// class whose related classes are still loading, and the table of a `castTo()` class that has
// none. The next query asks for the relations and the columns again.
function unlessItThrows<T>(get: () => T): T | null {
  try {
    return get();
  } catch {
    return null;
  }
}

// Also for the relations that the JSON schema has.
function addRelations(
  warnings: WatchedClass['warnings'],
  modelClass: ModelClass,
  names: string[],
): void {
  for (const name of names) {
    warnings.set(name, {
      problem: `The query didn't fetch the relation "${name}" of this ${describeClass(modelClass)}`,
      advice: `Add it to the query, like withGraphFetched('${name}')`,
    });
  }
}

function addColumns(
  warnings: WatchedClass['warnings'],
  modelClass: ModelClass,
  names: string[],
): void {
  for (const name of names) {
    if (!warnings.has(name)) {
      warnings.set(name, {
        problem: `The query didn't load "${name}" of this ${describeClass(modelClass)}`,
        advice: 'Add it to the select() of the query',
      });
    }
  }
}

// Calls `read`, which reads a virtual attribute for the JSON of a model. An attribute that
// is `undefined` without the columns it needs is left out of the JSON, so its getter
// handles them, and there is no warning. One like `${this.firstName} ${this.lastName}`
// would be wrong in the JSON.
function readVirtualAttribute(read: () => unknown): unknown {
  const outerWarnings = heldWarnings;
  const warnings: string[] = [];
  heldWarnings = warnings;
  let value: unknown;
  let isHandled = false;

  try {
    value = read();
    isHandled = value === undefined;
  } finally {
    heldWarnings = outerWarnings;

    if (!isHandled) {
      warnings.forEach(warn);
    }
  }

  return value;
}

function warn(message: string): void {
  if (heldWarnings === null) {
    warnOnce(message, 'OBJECTION_UNLOADED_PROPERTY');
  } else {
    heldWarnings.push(message);
  }
}

// The class of a model for a warning. A build tool can make classes without a name.
function describeClass(modelClass: ModelClass): string {
  if (modelClass.name) {
    return modelClass.name;
  }

  const table = unlessItThrows(() => modelClass.getTableName());
  return table ? `row of "${table}"` : 'model';
}

function createPrototype(modelClass: ModelClass, warnings: WatchedClass['warnings']): object {
  // Inherits from the prototype of the class instead of being a proxy of it, which
  // `model instanceof modelClass` would skip.
  return new Proxy(Object.create(modelClass.prototype) as object, {
    get(target: object, name: string | symbol, model: unknown): unknown {
      const warning = warnings.get(name);

      // The class can have a getter or a method with the name.
      if (warning !== undefined && !(name in target)) {
        const reader = findReader();

        if (reader !== null) {
          warn(`${warning.problem}, and ${reader} reads it. ${warning.advice}.`);
        }
      }

      return Reflect.get(target, name, model);
    },
  });
}

// The place in the app that reads the property of the proxy that calls this, like
// `/app/movies.js:12:20`. Null when objection, another package or Node.js reads it, like a
// logger or a serializer, which reads what's there.
function findReader(): string | null {
  const { stackTraceLimit } = Error;
  // This function, the `get()` of the proxy and the reader.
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

export { readVirtualAttribute, watchUnloadedProperties };
